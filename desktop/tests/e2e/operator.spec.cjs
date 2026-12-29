"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawn} = require("node:child_process");
const {once} = require("node:events");
const {createInterface} = require("node:readline");
const {setTimeout: wait} = require("node:timers/promises");
const {_electron} = require("playwright-core");
const {parse} = require("../../src/demo-parse");
const root = path.resolve(__dirname, "../../..");
const desktop = path.join(root, "desktop");
const python = path.join(root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const file = path.join(root, "run/connection.txt");
function pid() {
  // The Windows launcher locks byte zero of the JSON file.
  const fd = fs.openSync(path.join(root, "run/console.lock"), "r");
  try {
    const bytes = Buffer.alloc(2048);
    const size = fs.readSync(fd, bytes, 0, bytes.length, 1);
    return JSON.parse("{" + bytes.toString("utf8", 0, size)).pid;
  } finally { fs.closeSync(fd); }
}
const alive = id => { try { process.kill(id, 0); return true; } catch { return false; } };
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "operator-test-"));
async function until(fn, ms = 7000) {
  const end = performance.now() + ms;
  while (!(await fn())) {
    if (performance.now() >= end) throw Error("Expected state did not arrive");
    await wait(40);
  }
}
async function launch(t, data = dir(), extraArgs = []) {
  const app = await _electron.launch({args: [desktop, "--user-data-dir=" + data, ...extraArgs],
    env: {...process.env, WON_OPERATOR_TEST: "1"}, timeout: 15000});
  const processHandle = app.process();
  const shell = await app.firstWindow({timeout: 8000});
  shell.setDefaultTimeout(7000);
  t.after(async () => {
    if (processHandle.exitCode === null && !processHandle.signalCode) await app.close();
    if (!app.reusing) fs.rmSync(data, {force: true, recursive: true, maxRetries: 5, retryDelay: 200});
  });
  const view = async () => {
    const other = () => app.context().pages().find(p => p !== shell && !p.isClosed() && p.url().startsWith("http"));
    await until(other, 15000);
    const page = other();
    page.setDefaultTimeout(7000);
    return page;
  };
  const demo = async () => {
    await shell.click("#demo");
    const page = await view();
    await page.waitForSelector("#arm:enabled");
    await shell.waitForSelector('#role:text-is("Controller")');
    return page;
  };
  return {app, shell, view, demo, data};
}
async function inspectDemo() {
  const {url, code} = parse(fs.readFileSync(file, "utf8"));
  const response = await fetch(url + "/api/pair", {method: "POST", headers: {Origin: url,
    "Content-Type": "application/json"}, body: JSON.stringify({code})});
  assert.equal(response.status, 200);
  const Cookie = response.headers.get("set-cookie").split(";")[0];
  return async () => (await fetch(url + "/api/state", {headers: {Cookie}})).json();
}
async function session(page) {
  await page.click("#session-start");
  await page.waitForSelector('#session-state[data-state="running"]');
}
async function quit(app) {
  const exit = once(app.process(), "exit");
  await app.evaluate(({app}) => app.quit());
  await exit;
}

test("T-E1/2/3/10/11 demo, screen lock, confirmed STOP, 60 s supervision and normal exit", {timeout: 100000}, async t => {
  const {app, shell, demo} = await launch(t);
  const page = await demo(), child = pid();
  assert.equal(await page.evaluate(() => typeof require === "undefined" && typeof process === "undefined"), true);
  assert.ok(await page.isVisible("#screen"));
  const inspect = await inspectDemo();
  await session(page);
  await shell.waitForSelector("#actions", {state: "hidden"});
  await app.evaluate(({powerMonitor}) => powerMonitor.emit("lock-screen"));
  await page.waitForSelector('#session-state[data-state="paused"]');
  await shell.click("#stop");
  await shell.waitForSelector('#report:has-text("Host release sent"):has-text("Engine stopped")');
  const end = performance.now() + 60000;
  while (performance.now() < end) {
    await shell.click("#stop");
    await page.waitForSelector('#session-note:has-text("Emergency release accepted")');
    await wait(500);
  }
  const state = await inspect();
  assert.equal(state.controller.active, true);
  assert.deepEqual(state.held, {keys: 0, mouse_buttons: 0});
  assert.equal(state.session.state, "stopped");
  const start = performance.now();
  await quit(app);
  await until(() => !alive(child) && !fs.existsSync(file), 5000);
  assert.ok(performance.now() - start < 5000);
});

test("T-E4 suppressed reply closes the console after the STOP deadline", async t => {
  const {app, shell, demo} = await launch(t);
  const page = await demo(), inspect = await inspectDemo();
  await session(page);
  await app.evaluate(({ipcMain}) => ipcMain.removeAllListeners("console:reply"));
  const start = performance.now();
  await shell.click("#stop");
  await shell.waitForSelector('#report:has-text("NOT confirmed")');
  assert.ok(performance.now() - start >= 990 && performance.now() - start < 2500);
  await until(() => page.isClosed());
  await until(async () => !(await inspect()).controller.active);
  assert.deepEqual((await inspect()).held, {keys: 0, mouse_buttons: 0});
  assert.ok(await shell.isVisible("#retry"));
});

test("A1 a page closing itself during STOP reports an unconfirmed release", async t => {
  const {app, shell, demo} = await launch(t);
  const page = await demo(), inspect = await inspectDemo();
  await session(page);
  await app.evaluate(({ipcMain, dialog}) => {
    ipcMain.removeAllListeners("console:reply");
    globalThis.mainErrors = 0;
    process.on("uncaughtExceptionMonitor", () => globalThis.mainErrors++);
    dialog.showErrorBox = () => { globalThis.mainErrors++; };
  });
  await shell.click("#stop");
  await shell.waitForSelector('#stop:text-is("Stopping…")');
  await page.evaluate(() => { setTimeout(() => window.close(), 0); });
  await until(() => page.isClosed(), 900);
  await shell.waitForSelector('#report:has-text("Host release NOT confirmed")');
  assert.equal(await app.evaluate(() => globalThis.mainErrors), 0);
  await until(async () => !(await inspect()).controller.active);
  assert.deepEqual((await inspect()).held, {keys: 0, mouse_buttons: 0});
  assert.ok(await shell.isVisible("#retry"));
});

test("T-E5 a second window is read-only and cannot send STOP", async t => {
  const first = await launch(t);
  await first.demo();
  const {url, code} = parse(fs.readFileSync(file, "utf8"));
  const other = await launch(t);
  await other.shell.fill("#url", url);
  await other.shell.click("#once");
  const page = await other.view();
  await page.fill("#code", code);
  await page.click("#pair button");
  await other.shell.waitForSelector('#role:text-is("Read-only")');
  assert.ok(await other.shell.isDisabled("#stop"));
  assert.equal(await other.shell.innerText("#stop"), "This app is not in control");
  await other.app.evaluate(({app}) => app.emit("test-shortcut"));
  await other.shell.waitForSelector('#report:has-text("This app is not in control")');
  assert.ok(!page.isClosed());
  assert.equal(await page.innerText("#session-note"), "");
});

test("T-E6 frozen heartbeat expires and leaves fullscreen", async t => {
  const {app, shell, demo} = await launch(t);
  const page = await demo();
  await shell.click("#full");
  await until(() => app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].isFullScreen()));
  await app.evaluate(({ipcMain}) => ipcMain.removeAllListeners("console:status"));
  await shell.waitForSelector('#role:text-is("Status unknown")');
  await until(async () => !(await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].isFullScreen())));
  assert.equal(await shell.innerText("#stop"), "Close console view");
  await shell.click("#stop");
  await until(() => page.isClosed());
});

test("T-E7/13 navigation, popups, permissions, requests and development tools", async t => {
  const {app, shell, demo} = await launch(t);
  const page = await demo();
  const blocked = await page.evaluate(async () => {
    const denied = fn => fn().then(() => false, () => true);
    const other = "http://127.0.0.1:1/";
    return [window.open(other) === null, await denied(() => navigator.mediaDevices.getUserMedia({video: true})),
      await denied(() => navigator.clipboard.readText()), await denied(() => fetch(other))];
  });
  assert.deepEqual(blocked, [true, true, true, true]);
  const origin = page.url();
  await page.evaluate(() => { location.href = "https://example.invalid/"; });
  await wait(300);
  assert.ok(page.url() === origin);
  await app.evaluate(({webContents}) => webContents.getAllWebContents().find(w =>
    w.getURL().startsWith("http")).openDevTools({mode: "detach"}));
  await until(() => app.evaluate(({webContents}) => webContents.getAllWebContents().some(w =>
    w.getURL().startsWith("http") && w.isDevToolsOpened())), 5000);
  await shell.click("#compact");
  await until(async () => page.isClosed() || app.evaluate(({webContents}) =>
    webContents.getAllWebContents().some(w => w.getURL().startsWith("http") && w.debugger.isAttached())));
  if (page.isClosed()) {
    await shell.waitForSelector('#report:has-text("Host release NOT confirmed")');
  } else {
    await shell.waitForSelector('#compact:text-is("Restore")');
    await shell.click("#compact");
    await shell.waitForSelector('#compact:text-is("Compact")');
  }
});

test("T-E9 window focus loss pauses manual input and keeps a running session", async t => {
  const {app, demo} = await launch(t);
  const page = await demo();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setFocusEmulationEnabled", {enabled: false});
  await app.evaluate(({BrowserWindow, webContents}) => {
    BrowserWindow.getAllWindows()[0].focus();
    webContents.getAllWebContents().find(w => w.getURL().startsWith("http")).focus();
  });
  await page.click("#arm");
  await page.waitForSelector("#surface.active");
  await page.evaluate(() => {
    window.addEventListener("blur", () => {
      window.pausedAtBlur = window.ConsoleCore.state().input !== "live";
    }, {once: true});
  });
  const elapsed = await app.evaluate(({BrowserWindow, ipcMain}) => new Promise(resolve => {
    const win = BrowserWindow.getAllWindows()[0];
    let start;
    const record = () => { start ??= performance.now(); };
    win.prependOnceListener("blur", record);
    win.prependOnceListener("minimize", record);
    function check(_event, status) {
      if (start === undefined || status.input === "live") return;
      ipcMain.removeListener("console:status", check);
      resolve(performance.now() - start);
    }
    ipcMain.on("console:status", check);
    win.minimize();
    setTimeout(() => resolve(Infinity), 1500);
  }));
  assert.ok(await page.evaluate(() => window.pausedAtBlur));
  assert.ok(elapsed <= 300, "Status after blur took " + elapsed + " ms");
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].restore());
  await session(page);
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].minimize());
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#session-state').getAttribute('data-state'), 'running');
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].restore());
});

test("B1 compact blocks touch and wheel before and after reload, preserves STOP and restores input", async t => {
  const {app, shell, demo} = await launch(t);
  const page = await demo(), inspect = await inspectDemo();
  const cdp = await page.context().newCDPSession(page);
  const position = selector => page.locator(selector).evaluate(el => {
    el.scrollIntoView({block: "center"});
    const r = el.getBoundingClientRect();
    const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
    if (!el.contains(document.elementFromPoint(x, y))) throw Error("Tap target obscured");
    return {x, y};
  });
  // Chromium need not acknowledge ignored input. Bound each dispatch separately.
  const dispatch = (method, params) => Promise.race([cdp.send(method, params), wait(150)]);
  async function tap(selector) {
    const point = await position(selector);
    await dispatch("Input.dispatchTouchEvent", {type: "touchStart", touchPoints: [point]});
    await dispatch("Input.dispatchTouchEvent", {type: "touchEnd", touchPoints: []});
  }
  const wheel = async () => dispatch("Input.dispatchMouseEvent", {type: "mouseWheel",
    ...await position("#surface"), deltaX: 0, deltaY: 120});
  await app.evaluate(({webContents}) => {
    const d = webContents.getAllWebContents().find(w => w.getURL().startsWith("http")).debugger;
    const send = d.sendCommand.bind(d);
    globalThis.watchCalls = [];
    d.sendCommand = async (name, params) => {
      const result = await send(name, params);
      if (name === "Input.setIgnoreInputEvents") globalThis.watchCalls.push(params.ignore);
      return result;
    };
  });
  await shell.click("#compact");
  await shell.waitForSelector('#compact:text-is("Restore")');
  for (const load of [1, 2]) {
    if (load === 2) await page.reload({waitUntil: "domcontentloaded"});
    await until(async () => (await app.evaluate(() => globalThis.watchCalls.length)) >= load);
    await page.waitForSelector("#arm:enabled");
    await page.waitForSelector("#session-start:enabled");
    await page.evaluate(() => {
      window.sent = [];
      window.inputEvents = [];
      for (const type of ["touchstart", "wheel"]) {
        document.addEventListener(type, () => window.inputEvents.push(type), true);
      }
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (raw) {
        window.sent.push(JSON.parse(raw).type);
        return send.call(this, raw);
      };
    });
    await tap("#arm");
    await tap("#surface");
    await wheel();
    await tap("#session-start");
    await page.waitForFunction(() => window.sent.includes("heartbeat"));
    assert.deepEqual(await page.evaluate(() => window.inputEvents), []);
    assert.deepEqual(await page.evaluate(() => window.sent.filter(v => !["heartbeat", "ping"].includes(v))), []);
    assert.equal(await page.innerText("#input-state"), "Input paused");
    const state = await inspect();
    assert.ok(state.controller.active && state.manual.ready && !state.manual.armed);
    assert.equal(state.session.state, "idle");
    assert.deepEqual(state.held, {keys: 0, mouse_buttons: 0});
  }
  await shell.click("#stop");
  await shell.waitForSelector('#report:has-text("Host release sent"):has-text("Engine stopped")');
  await shell.click("#compact");
  await shell.waitForSelector('#compact:text-is("Compact")');
  await until(() => app.evaluate(() => globalThis.watchCalls.at(-1) === false));
  await page.waitForSelector("#arm:enabled");
  await tap("#arm");
  await page.waitForSelector("#surface.active");
  assert.ok((await inspect()).manual.armed);
  assert.ok(await page.evaluate(() => window.sent.includes("enable_input") && window.inputEvents.includes("touchstart")));
  await wheel();
  await page.waitForFunction(() => window.sent.includes("wheel") && window.inputEvents.includes("wheel"));
});

test("B1 compact fails closed if debugger attachment fails", async t => {
  const {app, shell, demo} = await launch(t);
  const page = await demo(), inspect = await inspectDemo();
  await app.evaluate(({webContents}) => {
    const wc = webContents.getAllWebContents().find(w => w.getURL().startsWith("http"));
    wc.debugger.attach = () => { throw Error("Debugger unavailable"); };
  });
  await shell.click("#compact");
  await shell.waitForSelector('#report:has-text("Host release NOT confirmed")');
  await until(() => page.isClosed());
  await until(async () => !(await inspect()).controller.active);
  assert.ok(await shell.isVisible("#retry"));
});

test("Compact watch mode blocks input, and a renderer crash reloads paused", async t => {
  const {app, shell, demo} = await launch(t);
  const page = await demo();
  await shell.click("#compact");
  await shell.waitForSelector('#compact:text-is("Restore")');
  await until(() => app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop()), 2000);
  await page.click("#arm");
  assert.ok(!(await page.isVisible("#surface.active")));
  // Even if a controller reports live input while guarded, main must send STOP.
  await page.evaluate(() => window.operatorShell.publish({...ConsoleBridge.status(ConsoleCore.state(), 1), input: "live"}));
  await shell.waitForSelector('#report:has-text("Host release sent"):has-text("Engine stopped")');
  await shell.click("#compact");
  await shell.waitForSelector('#compact:text-is("Compact")');
  await page.click("#arm");
  await page.waitForSelector("#surface.active");
  await app.evaluate(({webContents}) => webContents.getAllWebContents().find(w =>
    w.getURL().startsWith("http")).forcefullyCrashRenderer());
  await shell.waitForSelector('#role:text-is("Status unknown")');
  await shell.waitForSelector('#role:text-is("Controller")');
  const input = await app.evaluate(({ipcMain}) => new Promise(resolve => {
    function restored(_event, data) {
      if (data.video === "ready") {
        ipcMain.removeListener("console:status", restored);
        resolve(data.input);
      }
    }
    ipcMain.on("console:status", restored);
    setTimeout(() => resolve(null), 4000);
  }));
  assert.equal(input, "paused");
});

test("Second press immediately closes an unconfirmed view", async t => {
  const {app, shell, demo} = await launch(t);
  const page = await demo();
  await app.evaluate(({ipcMain}) => ipcMain.removeAllListeners("console:reply"));
  await shell.evaluate(() => { window.operator.stop(); window.operator.stop(); });
  await until(() => page.isClosed(), 900);
  await shell.waitForSelector('#report:has-text("NOT confirmed")');
});

test("T-E11 abrupt app loss closes the demo lifeline", async t => {
  const {app, demo} = await launch(t);
  await demo();
  const child = pid();
  const processHandle = app.process();
  const exited = once(processHandle, "exit");
  process.kill(await app.evaluate(() => process.pid), "SIGKILL");
  await until(() => !alive(child) && !fs.existsSync(file), 5000);
  await exited;
});

test("T-E14 concurrent exports have one dialog and an allowlisted file", async t => {
  const {app, shell, demo, data} = await launch(t);
  const page = await demo();
  const target = path.join(data, "test-export.json");
  await app.evaluate(({dialog}, filePath) => {
    globalThis.dialogCount = 0;
    dialog.showSaveDialog = async () => {
      globalThis.dialogCount++;
      await new Promise(resolve => setTimeout(resolve, 250));
      return {filePath, canceled: false};
    };
  }, target);
  await shell.evaluate(() => Promise.all([window.operator.export(), window.operator.export()]));
  assert.equal(await app.evaluate(() => globalThis.dialogCount), 1);
  const raw = fs.readFileSync(target, "utf8");
  assert.ok(JSON.parse(raw).app);
  const {url, code} = parse(fs.readFileSync(file, "utf8"));
  assert.ok(!raw.includes(url) && !raw.includes(code) && !raw.includes("oradjs") && !raw.includes(page.url()));
});

// Read only tracked host and web files from the compatibility commit into
// a disposable test directory. No checkout or worktree is altered.
async function legacy(t) {
  const script = [
    "import io, os, subprocess, tarfile, tempfile, threading, asyncio, sys",
    "tmp = tempfile.TemporaryDirectory()",
    "archive = subprocess.check_output(['git','archive','0d1121b','server','web'])",
    "tarfile.open(fileobj=io.BytesIO(archive)).extractall(tmp.name, filter='data')",
    "os.chdir(tmp.name)",
    "sys.path.insert(0, tmp.name)",
    "from aiohttp import web",
    "from server.app import Console",
    "from server.devices import FakeHID",
    "async def main():",
    "    host = Console(FakeHID())",
    "    runner = web.AppRunner(host.app, access_log=None, handler_cancellation=True, shutdown_timeout=1)",
    "    await runner.setup()",
    "    await web.TCPSite(runner, '127.0.0.1', 0).start()",
    "    print(runner.addresses[0][1], host.auth.code, flush=True)",
    "    await asyncio.to_thread(os.read, 0, 1)",
    "    await runner.cleanup()",
    "asyncio.run(main())",
    "tmp.cleanup()"
  ].join("\n");
  const child = spawn(python, ["-B", "-c", script], {cwd: root, windowsHide: true, stdio: ["pipe", "pipe", "ignore"]});
  const exited = once(child, "exit");
  t.after(async () => { child.stdin.end(); await exited; });
  const line = await Promise.race([once(createInterface({input: child.stdout}), "line"), exited.then(() => null)]);
  if (!line) throw Error("Compatibility fixture failed to start");
  const [port, code] = line[0].split(" ");
  return {url: "http://127.0.0.1:" + port, code};
}

test("T-E8 save a temporary HTTPS host, verify warnings, reconnect, edit and delete offline", async t => {
  // Block external DNS and proxy routing for the probes and failed connections.
  const offline = ["--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"];
  const data = dir(), file = path.join(data, "profiles.json");
  const {app, shell} = await launch(t, data, offline);
  const url = "https://offline-fixture.trycloudflare.com";
  await shell.fill("#url", url);
  await shell.waitForSelector('#tunnel-warning:has-text("if the tunnel restarts")');
  assert.equal(await shell.inputValue("#transport"), "other");
  await shell.selectOption("#transport", "lan_https");
  await shell.fill("#url", url + "/");
  assert.equal(await shell.inputValue("#transport"), "lan_https");
  await shell.click("#once");
  await shell.waitForSelector('#report:has-text("Open the address again")');
  assert.ok(!fs.existsSync(file));
  assert.ok(await shell.isHidden("#retry"));

  await shell.fill("#nickname", "Bench");
  await shell.fill("#url", "http://offline-fixture.trycloudflare.com");
  await shell.click("#save");
  await shell.waitForSelector("#error:not(:empty)");
  assert.ok(!fs.existsSync(file));
  await shell.fill("#url", url + "/");
  assert.equal(await shell.inputValue("#transport"), "other");
  await shell.selectOption("#quality", "sharp");
  await shell.selectOption("#view", "actual");
  await shell.selectOption("#pointer", "rel");
  await shell.check("#hud");
  await shell.check("#sound");
  await shell.click("#save");
  await shell.waitForSelector('#hosts .saved:has-text("Choose Connect")');
  await shell.waitForSelector('#hosts button:focus:text-is("Connect")');
  assert.equal(await shell.innerText("#hosts .card-origin"), url);
  assert.equal(await shell.innerText("#error"), "");
  assert.ok(await shell.isHidden("#tunnel-warning"));
  assert.match(await shell.innerText("#hosts .tunnel-warning"), /if the tunnel restarts/);
  const profile = JSON.parse(fs.readFileSync(file, "utf8")).profiles[0];
  assert.deepEqual(profile, {id: profile.id, nickname: "Bench", url, transport: "other", quality: "sharp",
    view: "actual", pointer: "rel", hud: true, sound: true, lock_action: "pause"});
  await shell.click("#lang");
  await shell.waitForSelector('#hosts .saved:has-text("연결")');
  await shell.waitForSelector('#hosts .tunnel-warning:has-text("터널을 다시 시작")');
  await shell.click('#hosts button:text-is("수정")');
  await shell.waitForSelector('#tunnel-warning:has-text("터널을 다시 시작")');
  await quit(app);
  app.reusing = true;

  const {shell: reopened} = await launch(t, data, offline);
  await reopened.waitForSelector('#hosts .tunnel-warning:has-text("before pairing")');
  await reopened.click('#hosts button:text-is("Connect")');
  await reopened.waitForSelector('#report:has-text("Confirm the address")');
  await reopened.waitForSelector("#retry");
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).last, profile.id);
  await reopened.evaluate(() => {
    window.retryOpens = 0;
    window.operator.subscribe((name, data) => {
      if (name === "connect:state" && data.open) window.retryOpens++;
    });
  });
  await reopened.click("#retry");
  await reopened.waitForFunction(() => window.retryOpens === 1 && !document.getElementById("retry").hidden);
  await reopened.click('#hosts button:text-is("Edit")');
  assert.equal(await reopened.inputValue("#url"), url);
  await reopened.fill("#url", "https://console.example.net");
  assert.ok(await reopened.isHidden("#tunnel-warning"));
  await reopened.click("#save");
  await reopened.waitForSelector('#hosts .card-origin:text-is("https://console.example.net")');
  assert.ok(await reopened.isHidden("#hosts .tunnel-warning"));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).profiles, [{...profile, url: "https://console.example.net"}]);
  await reopened.click('#hosts button:text-is("Delete")');
  await reopened.click('#hosts button:text-is("Confirm delete")');
  await reopened.waitForSelector("#empty");
  assert.ok(await reopened.isHidden("#retry"));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), {schema: 1, last: null, profiles: []});
});

test("T-E8/12 profile privacy, fresh pairing and 0d1121b observed STOP", async t => {
  const {url, code} = await legacy(t);
  const {app, shell, view, data} = await launch(t);
  await shell.fill("#nickname", "Bench");
  await shell.fill("#url", url);
  await shell.click("#save");
  await shell.click("#hosts button:first-of-type");
  const page = await view();
  await shell.waitForSelector('#role:text-is("Pairing required")');
  await page.fill("#code", code);
  await page.click("#pair button");
  await shell.waitForSelector('#role:text-is("Controller")');
  await shell.waitForSelector('#state:has-text("Page adapter")');
  await page.click("#arm");
  await page.waitForSelector("#surface.active");
  assert.equal(await page.evaluate(() => typeof window.ConsoleCore), "undefined");
  assert.match(await page.getAttribute("#screen", "src"), /[?&]view=\d+/);
  await page.click("#stop");
  await page.waitForSelector('#input-state:text-is("Input paused")');
  await session(page);
  await shell.click("#stop");
  await shell.waitForSelector('#report:has-text("observed, not acknowledged"):has-text("Engine stopped")');
  const raw = fs.readFileSync(path.join(data, "profiles.json"), "utf8");
  assert.ok(!raw.includes(code) && !raw.includes("oradjs"));
  await quit(app);
  app.reusing = true;
  const second = await launch(t, data);
  await second.shell.click("#hosts button:first-of-type");
  await (await second.view()).waitForSelector("#pair");
});
