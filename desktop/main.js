"use strict";
const {app, BrowserWindow, WebContentsView, session, protocol, Tray, Menu, nativeImage, ipcMain,
  globalShortcut, powerMonitor, dialog, screen} = require("electron");
const {randomUUID} = require("node:crypto");
const fs = require("node:fs/promises");
const security = require("./src/security");
const channels = require("./src/channels");
const scheme = require("./src/scheme");
const profiles = require("./src/profiles");
const store = require("./src/store");
const {monitor, changed, canReveal} = require("./src/status");
const stop = require("./src/stop");
const {probe, delay, settle} = require("./src/reconnect");
const demoHost = require("./src/demo");
const diagnostics = require("./src/diagnostics");

scheme.register(protocol);
let requested, lang;
const korean = {
  "Remote Console": "원격 콘솔", "Show remote console": "원격 콘솔 열기", Quit: "종료",
  "Not connected": "연결 안 됨", "Status unknown": "상태 확인 불가", "Pairing required": "페어링 필요",
  Controller: "제어 중", "Read-only": "읽기 전용", connecting: "연결 중", reconnecting: "재연결 중",
  disconnected: "연결 끊김", idle: "대기", starting: "시작 중", running: "실행 중", paused: "일시정지됨",
  stopping: "정지 중", stopped: "정지됨", fault: "오류", sent: "해제 전송 완료", failed: "해제 실패",
  pending: "해제 확인 중", unknown: "해제 상태 불명", [stop.viewer]: stop.koViewer,
  "Starting local demo…": "로컬 데모 시작 중…", "A local host is already running": "로컬 호스트가 이미 실행 중입니다.",
  "Demo unavailable": "데모를 시작할 수 없습니다.", "Could not save diagnostics.": "진단 정보를 저장하지 못했습니다.",
  "Connection unavailable. Open the address again.": "연결할 수 없습니다. 주소를 다시 열어 주세요.",
  "Tunnel unavailable. Confirm the address before reconnecting.": "터널에 연결할 수 없습니다. 주소를 확인한 뒤 다시 연결하세요."
};
const translate = text => lang === "ko" ? korean[text] ?? text : text;
app.on("web-contents-created", (_event, wc) => {
  if (!security.verified(wc.getLastWebPreferences(), app.isPackaged, requested)) app.exit(1);
});

function create(kind, ses, local = false) {
  requested = security.preferences(kind, ses, app.isPackaged);
  requested.additionalArguments = ["--lang-" + lang];
  if (local) requested.additionalArguments.push("--local-demo");
  try {
    if (kind === "shell") return new BrowserWindow({width: 1360, height: 920, minWidth: 560, minHeight: 420,
      backgroundColor: "#0d1117", show: false, webPreferences: requested});
    return new WebContentsView({webPreferences: requested});
  } finally { requested = undefined; }
}
const memory = () => session.fromPartition(randomUUID(), {cache: false});
const shortcut = "Control+Alt+Shift+Escape";
let win, shell, tray, saved, current, lastProfile, demo, busySaving, probeSession;
let compact = false, previousBounds, quitting = false, closing = false, registered = false;
let notice = "", noticeTimer, demoMessage = "", lastTray, result, pendingStop, counter = 0;
let revealUntil = 0, stripHidden = false;
const history = [], probes = new Map(), commands = new Map();
const status = () => current?.monitor.read().status;
const locked = s => !!s?.controller && ["starting", "running", "paused", "stopping"].includes(s.session?.state);
const wc = () => current?.view.webContents;
const lastIpc = new Map();
function push(name, data) {
  if (changed(lastIpc, name, data, lang)) channels.send(shell, name, data);
}

function layout() {
  if (!current || !win || win.isDestroyed()) return;
  const [width, height] = win.getContentSize();
  const y = stripHidden ? 0 : 94;
  current.view.setBounds({x: 0, y, width, height: Math.max(1, height - y)});
}
function flash(message) {
  notice = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice = ""; render(); }, 3000);
  render();
}
function show() {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function render() {
  if (!win || win.isDestroyed() || quitting) return;
  const s = status();
  const label = !current ? "Not connected" : !s ? "Status unknown" :
    s.link === "pairing_required" ? "Pairing required" : s.link !== "connected" ? s.link :
    s.controller ? "Controller" : "Read-only";
  const button = stop.button(!!current, s, !!pendingStop, lang);
  const key = [lang, label, button.label, s?.session?.state, s?.release_status].join("/");
  if (key !== lastTray) {
    lastTray = key;
    tray.setToolTip(["Remote Console", label, s?.session?.state, s?.release_status].filter(Boolean).map(translate).join(" · "));
    tray.setContextMenu(Menu.buildFromTemplate([
      {label: translate("Show remote console"), click: show},
      {label: button.label, enabled: button.enabled, click: press},
      {type: "separator"}, {label: translate("Quit"), click: () => app.quit()}
    ]));
  }
  push("status:update", {status: s ?? null, label: translate(label), locked: locked(s),
    shortcut: registered, legacy: !!current?.legacy});
  let title = result?.title || "";
  if (result?.detail) {
    const snapshot = s?.session && s.session.seq >= result.session?.seq ? s.session : result.session;
    title += " · " + stop.engine(snapshot, lang);
  }
  push("stop:state", {...button, title, detail: result?.detail ?? "", notice: translate(notice)});
  push("connect:state", {open: !!current, compact, fullscreen: win.isFullScreen(), retry: !current && !!lastProfile});
  push("demo:state", {available: demoHost.available(), running: !!demo, message: translate(demoMessage)});
}
function command(name, args, timeout = 1000) {
  const target = wc();
  if (!target || target.isDestroyed() || current.crashed) return Promise.resolve(null);
  const id = ++counter;
  return new Promise(resolve => {
    const finish = value => {
      clearTimeout(timer);
      commands.delete(id);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeout);
    commands.set(id, {finish, name});
    channels.send(target, "console:command", {v: 1, id, name, ...(args ? {args} : {})});
  });
}
function resetPage(c) {
  c.monitor = monitor();
  c.configured = c.legacy = false;
  for (const job of commands.values()) job.finish(null);
}
function dispose(retry = false) {
  const c = current;
  if (!c) return;
  current = null;
  pendingStop = null;
  clearTimeout(c.retry);
  clearInterval(c.check);
  resetPage(c);
  lastProfile = retry && !c.once ? c.profile : null;
  win.contentView.removeChildView(c.view);
  const contents = c.view.webContents;
  if (contents && !contents.isDestroyed()) contents.close({waitForBeforeUnload: false});
  c.ses.clearStorageData().catch(() => {});
  c.ses.closeAllConnections().catch(() => {});
  if (compact) setCompact(false);
  if (win.isFullScreen()) win.setFullScreen(false);
  if (c.local && !retry) activeDemoStop();
  stripHidden = false;
  render();
}
function outcome(value) {
  result = value;
  revealUntil = performance.now() + 2500;
  history.push(value.outcome);
  if (history.length > 10) history.shift();
  render();
}
function fallback() {
  dispose(true);
  outcome(stop.result(null, 0, false, lang));
}

async function press() {
  if (!current) return;
  const s = status();
  if (pendingStop || !s) return fallback();
  if (!s.controller) return flash(stop.viewer);
  const c = current, started = performance.now();
  result = null;
  const request = command("emergency_release");
  pendingStop = request;
  render();
  const answer = await request;
  if (pendingStop !== request || current !== c) return;
  pendingStop = null;
  const checked = stop.result(answer, performance.now() - started, c.legacy, lang);
  if (checked.outcome === "fallback") return fallback();
  outcome(checked);
}

// The native key and mouse hooks do not cover touch or wheel input. Keep
// the console out of hit testing until Chromium confirms the watch guard.
async function watch(c, value) {
  const token = c.watchToken = Symbol();
  const active = () => current === c && c.watchToken === token && compact === value;
  const timeout = setTimeout(() => { if (active()) fallback(); }, 1000);
  try {
    const d = c.view.webContents?.debugger;
    if (!d) return fallback();
    if (value) {
      c.view.setVisible(false);
      if (!d.isAttached()) {
        d.attach("1.3");
        c.ownsDebugger = true;
      }
    }
    if (d.isAttached()) await d.sendCommand("Input.setIgnoreInputEvents", {ignore: value});
    if (!active()) return;
    if (value && !d.isAttached()) return fallback();
    if (!value && c.ownsDebugger && d.isAttached()) d.detach();
    c.view.setVisible(true);
  } catch {
    if (active()) fallback();
  } finally {
    clearTimeout(timeout);
  }
}
function setCompact(value) {
  if (compact === value) return;
  win.setAlwaysOnTop(value);
  if (value) {
    if (win.isFullScreen()) win.setFullScreen(false);
    previousBounds = win.getBounds();
    // Leave the console's focus and input lease before entering watch mode.
    if (status()?.input === "live" && !pendingStop) press();
    shell.focus();
    win.setSize(780, 620);
  } else win.setBounds(previousBounds);
  compact = value;
  if (current) watch(current, value);
  // Some Windows resizes complete after the z-order change. Reapply it once
  // the native resize settles if the requested state did not stick.
  if (value) setTimeout(() => {
    if (compact && !win.isDestroyed() && !win.isAlwaysOnTop()) {
      win.setAlwaysOnTop(false);
      win.setAlwaysOnTop(true, "floating");
    }
  }, 250);
  layout();
  render();
}
function setWindow(args) {
  if ("lang" in args) {
    if (args.lang !== lang && !locked(status())) {
      lang = args.lang;
      if (result) result = stop.describe(result, lang);
      render();
      if (current) command("display_prefs", {lang});
    }
    return lang;
  }
  if ("compact" in args) setCompact(args.compact);
  if ("fullscreen" in args) {
    if (compact) setCompact(false);
    win.setFullScreen(args.fullscreen);
  }
}
function accelerators(contents) {
  contents.on("before-input-event", (event, input) => {
    const combo = input.control && input.shift && !input.alt;
    if (input.key === "F11" || (combo && ["KeyM", "KeyD", "KeyV", "KeyQ", "KeyH"].includes(input.code))) {
      event.preventDefault();
      if (input.type !== "keyDown" || input.isAutoRepeat) return;
      if (input.key === "F11") setWindow({fullscreen: !win.isFullScreen()});
      else if (input.code === "KeyM") setCompact(!compact);
      else if (input.code === "KeyD") saveDiagnostics();
      else if (current && !current.legacy) {
        const key = {KeyV: "view", KeyQ: "quality", KeyH: "hud"}[input.code];
        const values = profiles.choices[key] || [false, true];
        const next = values[(values.indexOf(current.profile[key]) + 1) % values.length];
        current.profile[key] = next;
        command("display_prefs", {[key]: next});
      }
    } else if (compact && contents !== shell && input.key !== "Escape") event.preventDefault();
  });
  contents.on("before-mouse-event", event => {
    if (compact && contents !== shell) event.preventDefault();
  });
}

function schedule(c, immediate = false) {
  if (current !== c || closing) return;
  if (pendingStop) return fallback();
  if (c.once) {
    dispose();
    return flash("Connection unavailable. Open the address again.");
  }
  // A temporary name may be reassigned. Retry only in a fresh view after a user action.
  if (profiles.temporary(c.profile.url)) {
    dispose(true);
    return flash("Tunnel unavailable. Confirm the address before reconnecting.");
  }
  if (c.retry && !immediate) return;
  clearTimeout(c.retry);
  c.retry = setTimeout(() => load(c), delay(c.attempt++, immediate));
}
function load(c) {
  if (current !== c) return;
  c.retry = null;
  resetPage(c);
  c.crashed = false;
  wc().loadURL(c.profile.url + "/").catch(() => schedule(c));
}
async function health(c) {
  if (current !== c || c.probing || c.once || (!c.retry && c.monitor.read().age < 10000)) return;
  c.probing = true;
  const state = await probe(probeSession, c.profile.url, 5000);
  c.probing = false;
  if (current !== c) return;
  if (state === "reachable" && c.lastProbe === "unreachable") schedule(c, true);
  if (state === "unreachable" && c.monitor.read().age >= 10000) schedule(c);
  c.lastProbe = state;
}
function open(profile, once = false, local = false) {
  if (current || closing || !profile) throw Error("Unavailable");
  result = lastProfile = null;
  const ses = memory(), view = create("console", ses, local);
  const c = current = {ses, view, profile: {...profile}, once, local, attempt: 0, monitor: monitor()};
  const contents = view.webContents;
  security.guard(contents, profile.url, app.isPackaged);
  if (local) demo.bind(contents);
  accelerators(contents);
  contents.debugger.on("detach", () => {
    c.ownsDebugger = false;
    if (current === c && compact) fallback();
  });
  contents.on("did-start-navigation", (event, _url, inPage, mainFrame) => {
    if (c === current && (event.isMainFrame ?? mainFrame) && !(event.isSameDocument ?? inPage)) {
      if (pendingStop) return fallback();
      if (compact) {
        c.watchToken = null;
        c.view.setVisible(false);
      }
      resetPage(c);
      result = null;
    }
  });
  contents.on("did-finish-load", () => {
    if (current === c && compact) watch(c, true);
    // A navigation reuses the view's original preload arguments.
    if (current === c) command("display_prefs", {lang});
  });
  contents.on("did-fail-load", (_event, code, _description, _url, mainFrame) => {
    if (mainFrame && code !== -3) schedule(c);
  });
  contents.on("render-process-gone", () => {
    if (current !== c) return;
    c.crashed = true;
    resetPage(c);
    schedule(c);
    render();
  });
  contents.on("unresponsive", () => schedule(c));
  contents.on("destroyed", () => { if (current === c) fallback(); });
  win.contentView.addChildView(view);
  layout();
  contents.focus();
  c.check = setInterval(() => health(c), 1000);
  load(c);
  render();
}
function received(s) {
  const c = current;
  if (!c?.monitor.update(s)) return;
  if (pendingStop && (s.link !== "connected" || !s.controller || s.release_status === "failed")) return fallback();
  if (compact && s.controller && s.input === "live" && !pendingStop) press();
  if (s.link === "connected") {
    clearTimeout(c.retry);
    c.retry = null;
    c.attempt = 0;
    if (!c.configured) {
      c.configured = true;
      const {quality, view, hud, sound, pointer} = c.profile;
      command("display_prefs", {quality, view, hud, sound, pointer, lang}).then(answer => {
        if (current === c && answer) {
          c.legacy = answer.reason === "unsupported";
          render();
        }
      });
    }
  }
  if (result?.detail && ["starting", "running", "paused"].includes(s.session?.state) &&
      s.session.seq > result.session.seq) result = null;
  render();
}

async function saveDiagnostics() {
  if (busySaving) { win.focus(); return; }
  if (!current || current.legacy || locked(status())) return;
  busySaving = true;
  const c = current;
  try {
    const reply = await command("export_diagnostics", null, 2500);
    if (!reply?.ok || !reply.snapshot || current !== c || locked(status())) return;
    const data = diagnostics.merge(reply.snapshot, {version: app.getVersion(), packaged: app.isPackaged,
      age: c.monitor.read().age, profile: c.profile, stops: history, logs: demo?.logs || []});
    const output = await dialog.showSaveDialog(win, {defaultPath: "remote-console.json",
      filters: [{name: "JSON", extensions: ["json"]}]});
    if (!output.canceled && output.filePath) await fs.writeFile(output.filePath, JSON.stringify(data, null, 2));
  } catch { flash("Could not save diagnostics."); }
  finally { busySaving = false; }
}

async function lock() {
  const c = current, s = status();
  if (!s?.controller) return;
  if (c.profile.lock_action === "disconnect") return dispose();
  if (c.profile.lock_action === "stop" || s.input === "live") return press();
  const answer = s.can.pause ? await command("pause") : null;
  if (current === c && !answer?.ok && ["starting", "running"].includes(status()?.session?.state)) press();
}
function blur() {
  // Focus loss releases live manual input through the page's own blur
  // handler. A host session continues while the window is minimized,
  // covered or unfocused; explicit Stop/Emergency still interrupts it.
  const s = status();
  if (current && s?.controller && s.input === "live" && !pendingStop) press();
}
async function activeDemoStop() {
  const active = demo;
  if (!active) return;
  await active.stop();
  if (active === demo) demo = null;
  render();
}
async function endDemo() {
  if (current?.local) dispose();
  await activeDemoStop();
}
async function startDemo() {
  if (current || demo || closing) throw Error("Unavailable");
  demoMessage = "Starting local demo…";
  const active = demo = demoHost.launch(() => {
    if (demo !== active) return;
    demo = null;
    if (current?.local) dispose();
    render();
  });
  render();
  try {
    const url = await active.ready;
    if (demo === active && !closing) open(profiles.normalize({nickname: "Local demo", url, transport: "local"}), false, true);
    demoMessage = "";
  } catch (error) {
    demoMessage = error.message === "A local host is already running" ? error.message : "Demo unavailable";
    await active.stop();
  }
  render();
  return !!current?.local;
}
function probeProfile(id) {
  const profile = saved.get(id);
  if (!profile || current) throw Error("Unavailable");
  let entry = probes.get(id);
  if (entry?.url !== profile.url) {
    entry = {url: profile.url};
    probes.set(id, entry);
  }
  if (entry.pending) return entry.pending;
  if (performance.now() < entry.until) return entry.state.badge;
  // Only update this address's entry, even if the profile changes in flight.
  entry.pending = probe(probeSession, profile.url).then(value => {
    entry.state = settle(entry.state, value);
    entry.until = performance.now() + (entry.state.badge === "retrying" ? 5000 : 30000);
    entry.pending = null;
    return entry.state.badge;
  });
  return entry.pending;
}
function bind() {
  channels.register(ipcMain, (event, from) => from === "shell" ? security.sender(event, shell, "app://shell") :
    security.sender(event, wc(), current?.profile.url), {
    // A reloaded shell must not label a one-time view with the last saved host.
    "profiles:list": () => current?.once || current?.local ? {...saved.list(), last: null} : saved.list(),
    "profiles:save": input => saved.save(input),
    "profiles:delete": id => {
      const data = saved.remove(id);
      probes.delete(id);
      if (lastProfile?.id === id) {
        lastProfile = null;
        render();
      }
      return data;
    },
    "profiles:probe": probeProfile,
    "connect:open": input => {
      if (typeof input === "string") {
        const profile = saved.get(input);
        if (profile) saved.select(input);
        open(profile);
      } else open(profiles.normalize({nickname: "One-time connection", url: input.url}), true);
      return true;
    },
    "connect:close": () => dispose(),
    "stop:press": press, "window:set": setWindow, "diag:export": saveDiagnostics,
    "demo:start": startDemo, "demo:stop": endDemo,
    "demo:code": (_, sender) => demo.take(sender),
    "console:status": received,
    "console:reply": reply => {
      const job = commands.get(reply.id);
      if (!job) return;
      if (job.name === "emergency_release" && reply.ok && !reply.session) return job.finish(null);
      job.finish(reply);
    }
  });
}

let idleTicks = 0;
function refresh() {
  if (quitting || win.isDestroyed()) return;
  if (!current) {
    if (++idleTicks % 4 === 0) render();
    return;
  }
  const fresh = current.monitor.read(), full = win.isFullScreen();
  if (fresh.leaveFullscreen && full) win.setFullScreen(false);
  if (canReveal(!!current, full)) {
    const atTop = screen.getCursorScreenPoint().y - win.getContentBounds().y;
    if (atTop >= 0 && atTop < 5) revealUntil = performance.now() + 2000;
  }
  const hide = full && fresh.status?.alert === "none" && !pendingStop && !notice &&
    performance.now() >= revealUntil;
  if (hide !== stripHidden) { stripHidden = hide; layout(); }
  render();
}
async function quit(event) {
  if (quitting) return;
  event.preventDefault();
  if (closing) return;
  closing = true;
  if (pendingStop) await pendingStop;
  else if (status()?.controller) await press();
  dispose();
  await endDemo();
  quitting = true;
  globalShortcut.unregisterAll();
  tray.destroy();
  app.quit();
}
function start() {
  // Node's test runner also launches the shell directly, without the shortcut test flag.
  lang = process.env.WON_OPERATOR_TEST === "1" ? (process.env.WON_TEST_LOCALE === "ko" ? "ko" : "en") :
    !process.env.NODE_TEST_CONTEXT && /^ko\b/i.test(app.getLocale() || "") ? "ko" : "en";
  saved = store(app.getPath("userData"));
  const local = memory();
  probeSession = memory();
  scheme.install(local, () => lang);
  Menu.setApplicationMenu(null);
  win = create("shell", local);
  shell = win.webContents;
  security.guard(shell, "app://shell", app.isPackaged);
  accelerators(shell);
  const pixels = Buffer.alloc(16 * 16 * 4);
  for (let y = 1; y < 15; y++) for (let x = 1; x < 15; x++) {
    if (x < 4 || x > 11 || y < 4 || y > 11 || (x >= 6 && x <= 9 && y >= 6 && y <= 9)) {
      pixels.set([194, 230, 110, 255], 4 * (y * 16 + x));
    }
  }
  tray = new Tray(nativeImage.createFromBitmap(pixels, {width: 16, height: 16}));
  tray.on("click", show);
  bind();
  shell.on("did-finish-load", () => { lastIpc.clear(); render(); });
  registered = globalShortcut.register(shortcut, press);
  if (!registered) {
    const retryShortcut = setInterval(() => {
      if (closing || !globalShortcut.register(shortcut, press)) return;
      registered = true;
      clearInterval(retryShortcut);
      render();
    }, 5000);
  }
  if (!app.isPackaged && process.env.WON_OPERATOR_TEST === "1") app.on("test-shortcut", press);
  setInterval(refresh, 250);
  for (const name of ["blur", "minimize", "hide"]) win.on(name, blur);
  win.on("resize", layout);
  win.on("enter-full-screen", () => { revealUntil = performance.now() + 2000; render(); });
  win.on("leave-full-screen", () => { refresh(); render(); });
  powerMonitor.on("lock-screen", lock);
  powerMonitor.on("suspend", () => { if (status()?.controller) press(); });
  win.on("close", quit);
  app.on("before-quit", quit);
  win.once("ready-to-show", show);
  shell.loadURL("app://shell/");
  render();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { if (win) show(); });
  app.whenReady().then(start).catch(() => app.exit(1));
}
