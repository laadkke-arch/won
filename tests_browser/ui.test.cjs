"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = name => fs.readFileSync(require.resolve("../web/" + name + ".js"), "utf8");
const ui = {module: {}};
vm.runInNewContext(source("app"), ui);
const {inputPolicy, framePoint} = ui.module.exports;
const states = ["idle", "starting", "running", "paused", "stopping", "stopped", "fault"];
const ready = {connected: true, controller: true, videoReady: true, settled: true, release: "sent",
  session: {state: "idle", seq: 0, pending: null}};

// Cross all independent flags, including impossible combinations during transitions.
function* models() {
  const flags = ["connected", "controller", "waiting", "releasing", "videoReady", "stale",
    "active", "locking", "enabling", "pending"];
  for (let bits = 0; bits < 2 ** flags.length; bits++) {
    const m = {};
    flags.forEach((key, i) => { m[key] = Boolean(bits & (1 << i)); });
    for (const state of [null, ...states]) {
      m.session = state && {state, pending: m.pending ? "stop" : null};
      for (m.release of [undefined, "sent", "pending", "unknown", "failed"]) yield m;
    }
  }
}

test("U-1: reasons match admission, including unconfirmed release on Resume", () => {
  for (const m of models()) {
    const owner = m.connected && m.controller;
    const busy = m.waiting || m.releasing;
    const available = owner && m.session && !m.session.pending && !busy;
    const blocked = !inputPolicy(m.session, owner, busy, m.release).manual;
    for (m.hostView of [undefined, true, false]) {
      const video = m.videoReady && !m.stale && m.hostView !== false;
      assert.equal(ui.startReason(m) !== null, !available || blocked || !video || m.active || m.locking || m.enabling);
      assert.equal(ui.resumeReason(m) !== null, !available || m.session.state !== "paused" || !video ||
        (m.release !== undefined && m.release !== "sent"));
    }
  }
  assert.equal(ui.startReason({...ready, hostView: false}), "stream_stalled");
  assert.equal(ui.resumeReason({...ready, hostView: false, session: {state: "paused"}}), "stream_stalled");
});

test("U-2: reasons are sentences and failed release takes priority over read-only", () => {
  for (const code of ["offline", "viewer", "no_session", "pending", "release_pending", "release_unknown",
    "release_failed", "no_video", "stale_video", "stream_stalled", "input_live", ...states.map(s => "session_" + s)]) {
    const text = ui.reasonText(code);
    assert.match(text, /^[A-Z].+[.…]$/);
    assert.notEqual(text, "Not available right now.", code);
    assert.doesNotMatch(text, /_/);
  }
  assert.equal(ui.reasonText("unrecognized"), "Not available right now.");
  const viewer = {...ready, controller: false};
  assert.match(ui.actionReason(viewer), /Another tab may have control/);
  const failed = {...viewer, release: "failed"};
  assert.equal(ui.startReason(failed), "release_failed");
  assert.equal(ui.resumeReason(failed), "release_failed");
  assert.equal(ui.actionReason(failed), ui.reasonText("release_failed"));
  assert.match(ui.actionReason(failed), /Check the source display.*capture host restarts/);
  const fault = {...viewer, session: {state: "fault", last_error: "engine_exit"}};
  assert.match(ui.guidance(fault), /unexpectedly/);
  assert.equal(ui.guidance({...fault, release: "failed"}), ui.reasonText("release_failed"));
  for (const state of states) assert.ok(ui.actionReason({...ready, session: {state}}));
});

test("U-3: manual labels match the original gate and distinguish blocked states", () => {
  const blocked = ["Not connected", "Watching only", "Blocked: session fault", "Unavailable during session",
    "Blocked: release unconfirmed", "Waiting for the host…"];
  for (const m of models()) {
    const policy = inputPolicy(m.session, m.connected && m.controller, m.waiting || m.releasing, m.release);
    const text = ui.manualState(m).text;
    if (!policy.manual) assert.ok(blocked.includes(text), text);
    else assert.equal(text, m.enabling ? "Enabling input…" : m.active ? "Input live" : "Input paused");
  }
});

test("U-4: video, control and stage descriptions distinguish waiting, faults and WAN jitter", () => {
  for (const [change, label, note] of [
    [{}, "Live", /^$/], [{connected: false, link: "pairing_required"}, "No video", /Pairing ended/],
    [{connected: false, link: "disconnected"}, "No video", /Disconnected/],
    [{connected: false, link: "reconnecting"}, "No video", /Reconnecting/],
    [{videoReady: false, videoRetry: true}, "Waiting", /Retrying/],
    [{hostView: false, settled: false}, "Waiting", /^$/], [{stale: true, settled: false}, "Waiting", /^$/],
    [{stale: true}, "Stale", /not updating/], [{hostView: false}, "Stalled", /stalled/],
    [{videoBlocked: true}, "Stalled", /stalled/]
  ]) {
    const m = {...ready, ...change};
    assert.equal(ui.videoState(m).text, label);
    assert.match(ui.stageNote(m), note);
  }
  for (const [change, label] of [
    [{}, "Input paused"], [{active: true}, "Input live"], [{enabling: true}, "Enabling input…"],
    [{connected: false}, ""], [{controller: false}, "watching"], [{release: "unknown"}, "Release unconfirmed"],
    [{controller: false, release: "failed"}, "Release failed"], [{session: {state: "fault"}}, "Session fault"],
    [{session: {state: "paused"}}, "Session paused"], [{session: {state: "running"}}, "Session running"]
  ]) assert.equal(ui.controlSummary({...ready, ...change}), label);
  assert.deepEqual([NaN, 149, 150, 399, 400].map(ui.rttLevel), ["none", "good", "slow", "slow", "poor"]);
  assert.equal(ui.linkHealth([10, 500], 800), "unknown");
  assert.equal(ui.linkHealth([700, 700, 700], 800), "steady");
  assert.equal(ui.linkHealth([100, 599, 200], 800), "steady");
  assert.equal(ui.linkHealth([100, 600, 200], 800), "unsteady");
  assert.equal(ui.transitSlow(0, 30, 20), false);
  assert.equal(ui.transitSlow(14, 30, 20), false);
  assert.equal(ui.transitSlow(13, 30, 20), true);
  assert.equal(ui.transitSlow(13, 15, 20), false);
});

// Count attempted writes, even when a value is identical. Timers and socket replies
// advance only on demand, so a long pause or reconnect costs no wall-clock time.
function dom() {
  const nodes = new Map(), writes = [], teardown = [], observers = [];
  const rect = {left: 10, top: 20, width: 800, height: 600};
  let reads = 0, created = 0;
  function element(id) {
    created++;
    const listeners = {}, classes = new Set();
    const track = {set(obj, key, value) {
      writes.push([id, key, value]);
      if (key === "src" && value === "") teardown.push(["abort", obj.onload, obj.onerror]);
      return Reflect.set(obj, key, value);
    }};
    return new Proxy({
      id, dataset: new Proxy({}, track), children: [], classList: {
        toggle(key, on) { writes.push([id, key, on]); if (on) classes.add(key); else classes.delete(key); },
        add(key) { this.toggle(key, true); }, remove(key) { this.toggle(key, false); },
        contains: key => classes.has(key)
      },
      addEventListener(name, fn) { listeners[name] = fn; },
      fire(name, args) {
        let prevented = false;
        const e = {target: this, preventDefault() { prevented = true; }, ...args};
        listeners[name]?.(e);
        this["on" + name]?.(e);
        return prevented;
      },
      click() { if (!this.disabled) this.fire("click"); },
      focus() { document.activeElement = this; }, close() { this.open = false; },
      setAttribute(name, value) { this[name] = value; },
      removeAttribute(name) { teardown.push(["remove", name]); delete this[name]; },
      requestPointerLock() {},
      cloneNode() { teardown.push(["clone"]); return element(id); },
      replaceWith(next) { teardown.push(["replace"]); nodes.set(id, next); },
      getBoundingClientRect() { reads++; return {...rect}; },
      append(...args) { this.children.push(...args); },
      replaceChildren(...args) { this.children = args; }
    }, track);
  }
  function el(id) {
    if (id === "pair") return null;
    if (!nodes.has(id)) nodes.set(id, element(id));
    return nodes.get(id);
  }
  const document = el("document"), window = el("window");
  document.getElementById = el;
  document.createElement = element;
  document.createTextNode = data => Object.assign(element("text"), {data});
  document.fullscreenEnabled = true;
  el("quality").value = "medium";
  el("view-mode").value = "fit";
  el("details").hidden = el("d-recent").hidden = true;
  class ResizeObserver {
    targets = new Set();
    constructor(callback) { this.callback = callback; observers.push(this); }
    observe(target) { this.targets.add(target); }
    disconnect() { this.targets.clear(); }
  }
  return {document, window, el, writes, teardown, observers, rect, reads: () => reads, created: () => created,
    context: {document, window, ResizeObserver, performance, setInterval() {}, clearInterval() {}}};
}

async function page() {
  const d = dom(), {el, window} = d;
  const sent = [], timers = new Set();
  let socket, now = 1000;
  class WebSocket {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    constructor() { socket = this; }
    send(raw) { sent.push(JSON.parse(raw)); }
    close() { this.readyState = 3; }
  }
  const tick = ms => { now += ms; };
  function run(ms) {
    const timer = [...timers].find(t => t.ms === ms);
    assert.ok(timer, "expected a timer of " + ms + " ms");
    timers.delete(timer);
    tick(ms);
    timer.fn();
  }
  vm.runInNewContext(source("app"), {...d.context, WebSocket, AbortSignal, URLSearchParams, location: {},
    performance: {now: () => now}, Date: {now: () => now},
    fetch: async () => ({ok: true, json: async () => ({ok: true, session: ready.session,
      capture: {width: 1280, height: 720}, stream: {width: 1280}, connections: {viewers: 1}, deadman_ms: 800})}),
    setTimeout(fn, ms) { const t = {fn, ms}; timers.add(t); return t; },
    clearTimeout(t) { timers.delete(t); }
  });
  const receive = data => socket.onmessage({data: JSON.stringify(data)});
  const state = change => receive({type: "state", controller: true, frame_age_ms: 20,
    capture_fps: 30, stream_fps: 20, held_keys: 0, held_buttons: 0, manual: {ready: true}, ...change});
  const loaded = () => Object.assign(el("screen"), {naturalWidth: 1280, naturalHeight: 720}).onload();
  async function hello() {
    await new Promise(resolve => setImmediate(resolve));
    socket.onopen();
    receive({type: "hello", version: 1, ok: true, controller: true, view_id: 7, session: ready.session,
      release_status: "sent", manual: {ready: false}, modes: {capture: "synthetic", manual: "fake", engine: "fake"}});
    loaded();
    state();
  }
  await hello();
  function enable() {
    el("arm").click();
    assert.equal(sent.at(-1).type, "enable_input");
    receive({type: "manual_ack", ok: true, manual: {ready: true, armed: true}});
    assert.equal(el("input-state").textContent, "Input live");
  }
  const key = (key, args) => window.fire("keydown", {key, ...args});
  const move = (clientX = 410, clientY = 320) => window.fire("mousemove", {target: el("surface"), clientX, clientY});
  const pong = ms => receive({type: "pong", t: now - ms});
  return {...d, sent, timers, run, tick, state, receive, loaded, hello, enable, key, move, pong, socket};
}

test("U-5: equal states write nothing, closed counters stay current and temporary text resets", async () => {
  const {el, writes, state, run, socket, hello, pong} = await page();
  state({session: ready.session});
  assert.equal(el("keys").textContent, 0);
  assert.equal(el("age").textContent, "20 ms");
  assert.equal(el("stream").textContent, "20.0 fps");
  assert.equal(el("session-seq").textContent, "#0");
  const details = ["rtt", "link", "reconnects", "res", "view", "held", "hint", "guide"].map(k => "d-" + k);
  assert.ok(!writes.some(([id]) => details.includes(id)));
  writes.length = 0;
  state({session: ready.session});
  assert.deepEqual(writes, []);
  el("details-toggle").click();
  for (const id of details) assert.ok(writes.some(([target]) => target === id), id);
  state({session: {state: "running", seq: 1}});
  el("session-stop").click();
  assert.equal(el("session-stop").textContent, "Confirm stop");
  assert.ok(el("session-stop").classList.contains("confirm"));
  run(5000);
  assert.equal(el("session-stop").textContent, "Stop");
  assert.ok(!el("session-stop").classList.contains("confirm"));
  pong(45);
  const modes = el("host-modes").textContent;
  socket.onclose();
  assert.equal(el("rtt").textContent, "—");
  assert.equal(el("host-modes").textContent, "");
  assert.equal(el("session-panel").dataset.state, "offline");
  assert.equal(el("session-panel").hidden, false);
  assert.match(el("action-reason").textContent, /Nothing is replayed/);
  run(500);
  await hello();
  pong(45);
  assert.equal(el("rtt").textContent, "45 ms");
  assert.equal(el("host-modes").textContent, modes);
});

test("U-6: host stream progress gates only Start and Resume and is scoped to the controller", async () => {
  const {el, state, socket, run, hello} = await page();
  const ids = ["start", "pause", "resume", "takeover", "stop", "emergency"].map(k => "session-" + k);
  let seq = 0;
  for (const name of states) {
    const session = {state: name, seq: ++seq};
    for (const release of ["sent", "pending", "unknown", "failed"]) {
      for (const view of [undefined, true, false]) {
        state({session, release_status: release, view_ready: view});
        const allowed = inputPolicy(session, true, false, release);
        const expected = [!allowed.manual || view === false, name !== "running",
          name !== "paused" || view === false || release !== "sent", !allowed.takeover,
          !["running", "paused"].includes(name), false, !allowed.manual];
        assert.deepEqual([...ids, "arm"].map(id => el(id).disabled), expected, [name, release, view].join("/"));
        if (["idle", "stopped", "paused"].includes(name)) {
          const primary = el(name === "paused" ? "session-resume" : "session-start");
          if (primary.disabled) assert.equal(primary.title, el("action-reason").textContent);
        }
        if (el("arm").disabled) assert.ok(el("arm").title);
      }
    }
  }
  state({controller: false, release_status: "failed", view_ready: false});
  assert.ok(ids.every(id => el(id).disabled));
  assert.equal(el("control-state").textContent, "Release failed");
  assert.doesNotMatch(el("notice").textContent, /Another tab/);
  assert.match(el("action-reason").textContent, /capture host restarts/);
  el("details-toggle").click();
  assert.match(el("d-guide").textContent, /capture host restarts/);
  assert.match(el("d-view").textContent, /not reported/i);
  socket.onclose();
  run(500);
  await hello();
  assert.equal(el("session-start").disabled, false);
});

test("U-7: suppress duplicate moves and zero sums, coalesce only absolute moves under pressure", async () => {
  const {el, enable, sent, run, timers, receive, move, socket, window, document} = await page();
  enable();
  move();
  run(0);
  const first = sent.at(-1), count = sent.length;
  assert.equal(first.type, "mouse_move");
  move();
  assert.equal(sent.length, count);
  assert.ok(![...timers].some(t => t.ms <= 17));
  move(411);
  move();
  run(17);
  assert.equal(sent.length, count + 1);
  assert.deepEqual(sent.at(-1), first);
  el("arm").click();
  receive({type: "released", reason: "manual"});
  enable();
  move();
  run(17);
  assert.deepEqual(sent.at(-1), first);
  socket.bufferedAmount = 2049;
  move(412);
  run(17);
  assert.deepEqual(sent.at(-1), first);
  move(610);
  socket.bufferedAmount = 0;
  run(17);
  assert.equal(sent.at(-1).x, .75);
  socket.bufferedAmount = 4096;
  move(500);
  el("surface").fire("mousedown", {button: 0, clientX: 411, clientY: 320});
  assert.deepEqual(sent.slice(-2).map(m => m.type), ["mouse_move", "mouse_button"]);
  move(411);
  assert.ok(![...timers].some(t => t.ms <= 17));
  move(525);
  el("surface").fire("wheel", {clientX: 525, clientY: 320, deltaY: 100, deltaMode: 0});
  assert.deepEqual(sent.slice(-2).map(m => m.type), ["mouse_move", "wheel"]);
  el("arm").click();
  receive({type: "released", reason: "manual"});
  el("rel").click();
  document.pointerLockElement = el("surface");
  enable();
  const relative = x => window.fire("mousemove", {movementX: x, movementY: 0});
  relative(6);
  relative(-6);
  run(17);
  assert.equal(sent.at(-1).type, "enable_input");
  relative(-8);
  run(0);
  assert.deepEqual(sent.at(-1), {type: "mouse_move", mode: "rel", dx: -8, dy: 0});
});

test("U-8: cache hover geometry for 250 ms and read fresh geometry on every edge", async () => {
  const {el, enable, move, reads, rect, tick, sent, run, window, observers, document, receive} = await page();
  enable();
  for (let i = 0; i < 100; i++) move(400 + i);
  assert.equal(reads(), 1);
  tick(251);
  move();
  assert.equal(reads(), 2);
  const observer = observers.find(o => o.targets.has(el("screen")));
  for (const id of ["surface", "header", "session-panel", "error"]) assert.ok(observer.targets.has(el(id)));
  for (const invalidate of [() => window.fire("resize"), () => window.fire("scroll"),
    () => el("view-mode").fire("change"), () => observer.callback([])]) {
    const before = reads();
    invalidate();
    rect.left++;
    move();
    assert.equal(reads(), before + 1);
  }
  run(0);
  const event = {button: 0, clientX: 410, clientY: 320};
  const expected = () => framePoint(rect, 1280, 720, event);
  assert.deepEqual(sent.at(-1), {type: "mouse_move", mode: "abs", ...expected()});
  const count = reads();
  rect.left += 30;
  el("surface").fire("mousedown", event);
  assert.deepEqual(sent.at(-1), {type: "mouse_button", button: "left", down: true, ...expected()});
  rect.left -= 50;
  window.fire("mouseup", event);
  assert.deepEqual(sent.at(-1), {type: "mouse_button", button: "left", down: false, ...expected()});
  el("surface").fire("wheel", {...event, deltaMode: 0, deltaY: 100});
  assert.equal(sent.at(-1).type, "wheel");
  assert.equal(reads(), count + 3);
  // Changing presentation can itself release input. The next live period
  // must never reuse the previous period's coordinates, even before expiry.
  for (const change of [() => el("details-toggle").click(), () => el("chrome-toggle").click(),
    () => document.fire("fullscreenchange")]) {
    el("arm").click();
    receive({type: "released", reason: "manual"});
    change();
    enable();
    const before = reads();
    move();
    assert.equal(reads(), before + 1);
  }
});

test("U-9: detach the old multipart image before replacement and wait for fresh confirmation", async () => {
  const {el, teardown, state, loaded, observers, tick} = await page();
  state({view_ready: true});
  const image = el("screen");
  teardown.length = 0;
  el("chrome-toggle").click();
  el("quality").value = "low";
  el("quality").fire("change");
  assert.deepEqual(teardown, [["abort", null, null], ["remove", "src"], ["clone"], ["replace"]]);
  assert.ok(observers.some(o => o.targets.has(el("screen")) && !o.targets.has(image)));
  loaded();
  assert.equal(el("session-start").disabled, true);
  const stalled = {view_ready: false, manual: {ready: false, blocked_reason: "view_unavailable"}};
  state(stalled);
  assert.equal(el("video-state").textContent, "Waiting");
  assert.ok(!el("surface").classList.contains("frozen"));
  assert.ok(el("error").hidden);
  state({view_ready: true});
  assert.equal(el("video-state").textContent, "Live");
  assert.equal(el("app").dataset.chrome, "min");
  assert.equal(el("session-start").disabled, false);
  el("quality").value = "medium";
  el("quality").fire("change");
  loaded();
  tick(2001);
  state(stalled);
  assert.equal(el("video-state").textContent, "Stalled");
  assert.ok(el("surface").classList.contains("frozen"));
  assert.equal(el("app").dataset.chrome, "full");
  assert.match(el("error").textContent, /Video missing or stale/);
});

test("U-10: display shortcuts require a quiet pause, a supported target and an actionable key", async () => {
  const actions = {f: "fullscreen", d: "details", h: "hud", v: "view", q: "quality", c: "chrome"};
  for (const key of "abcdefghijklmnopqrstuvwxyz") {
    assert.equal(ui.displayShortcut({key}, false), actions[key] ?? null);
    assert.equal(ui.displayShortcut({key}, true), null);
  }
  const {el, key, state, tick, enable, receive} = await page();
  assert.equal(key(undefined), false);
  for (const modifier of ["repeat", "ctrlKey", "altKey", "metaKey", "shiftKey", "isComposing"]) {
    assert.equal(key("d", {[modifier]: true}), false);
  }
  for (const field of ["input", "textarea", "select", "dialog", "[contenteditable]"]) {
    assert.equal(key("d", {target: {closest: query => query.includes(field)}}), false);
  }
  for (const id of ["guide", "paste"]) {
    el(id).open = true;
    assert.equal(key("d"), false);
    el(id).open = false;
  }
  enable();
  assert.equal(key("d"), false);
  state({frame_age_ms: 2001});
  tick(800);
  assert.equal(key("h"), false);
  receive({type: "released", reason: "manual"});
  state();
  tick(800);
  assert.equal(key("d"), false);
  tick(1001);
  assert.equal(key("d"), true);
  assert.equal(el("details").hidden, false);
  el("stop").click();
  assert.equal(key("d"), false);
  receive({type: "released", reason: "manual"});
  let seq = 0;
  for (const name of ["starting", "running", "stopping"]) {
    state({session: {state: name, seq: ++seq}});
    assert.equal(key("q"), false);
  }
  state({session: {state: "stopped", seq: ++seq}});
  assert.equal(key("q"), true);
  tick(299);
  assert.equal(key("q"), false);
  tick(2);
  assert.equal(key("q"), true);
});

test("U-11: attention restores the full view until explicitly toggled again", async () => {
  for (const interrupt of [
    p => p.state({controller: false}), p => p.state({session: {state: "fault", seq: 1}}),
    p => p.state({frame_age_ms: 2500}), p => p.state({view_ready: false}), p => p.socket.onclose(),
    p => p.receive({type: "error", code: "input_disabled"}),
    p => { p.el("session-start").click(); p.run(2500); },
    p => { p.el("session-start").click(); p.receive({type: "session_ack", command: "start",
      id: 1, ok: false, reason: "capture_unavailable", session: ready.session}); }
  ]) {
    const p = await page();
    const chrome = () => p.el("app").dataset.chrome;
    assert.equal(chrome(), "full");
    p.el("chrome-toggle").click();
    assert.equal(chrome(), "min");
    interrupt(p);
    assert.equal(chrome(), "full", String(interrupt));
    p.state({session: {state: "stopped", seq: 2}, view_ready: true});
    assert.equal(chrome(), "full");
  }
  const {el, key} = await page();
  key("c");
  key("d");
  assert.equal(el("app").dataset.chrome, "full");
  assert.equal(el("details").hidden, false);
});

test("U-12: snapshots share immutable summary data and expose bounded WAN signals", async () => {
  const {window, el, pong, state} = await page();
  const snapshot = window.ConsoleCore.state;
  const {summary} = snapshot();
  assert.ok(Object.isFrozen(summary));
  for (const key of ["capture", "stream", "connections"]) assert.ok(Object.isFrozen(summary[key]));
  pong(700);
  pong(700);
  assert.equal(el("rtt").dataset.level, "poor");
  pong(30);
  assert.equal(el("rtt").dataset.level, "poor");
  pong(700);
  pong(700);
  for (let i = 0; i < 3; i++) state({stream_fps: 8});
  assert.equal(snapshot().summary, summary);
  assert.deepEqual({...snapshot().wan}, {rtt: "poor", link: "unsteady", transit: "slow"});
  pong(30);
  pong(30);
  assert.equal(el("rtt").dataset.level, "good");
});

test("U-13: deadman explanation survives reconnect until a new manual grant", async () => {
  const {el, socket, sent, receive, run, hello, enable} = await page();
  receive({type: "released", reason: "deadman"});
  socket.onclose();
  run(500);
  await hello();
  assert.match(el("notice").textContent, /gap in the control link and stopped any running session/);
  assert.equal(el("input-state").textContent, "Input paused");
  assert.ok(!sent.some(m => m.type === "enable_input"));
  enable();
  assert.doesNotMatch(el("notice").textContent, /gap in the control link/);
});

function mount(name) {
  const d = dom(), {el} = d;
  const state = {link: "connected", controller: true, video: "ready", input: "paused",
    session: {state: "idle"}, release_status: "sent", stats: {}, frame: {width: 1280, height: 720},
    wan: {link: "steady", transit: "normal", rtt: "good"}};
  let update;
  d.window.ConsoleCore = {state: () => state, subscribe(fn) { update = fn; }};
  el("timeline").children = Array.from({length: 6}, () => d.document.createElement("li"));
  el("hud").hidden = true;
  const context = {...d.context, module: {}, innerWidth: 1280, innerHeight: 800};
  vm.runInNewContext(source(name), context);
  return {...d, update, state, api: context.module.exports};
}

test("X-1: HUD allocates once, skips equal states and updates the release slot in place", () => {
  const {el, update, state, writes, created} = mount("hud");
  const count = created();
  el("hud-toggle").click();
  const text = node => typeof node === "string" ? node : node.data ?? node.children.map(text).join("");
  assert.match(text(el("hud")), /Controller[\s\S]*Capture/);
  writes.length = 0;
  update();
  update();
  assert.deepEqual(writes, []);
  state.release_status = "pending";
  update();
  assert.deepEqual(writes.filter(([, key]) => key === "release").map(w => w[2]), ["pending"]);
  assert.equal(created(), count);
});

test("X-2: Details paints the newest six redacted events once, without changing the export", () => {
  const {el, update, state, api, writes} = mount("diag");
  assert.equal(el("d-recent").hidden, false);
  writes.length = 0;
  for (const name of [...states, "unrecognized"]) {
    state.session.state = name;
    update();
  }
  assert.deepEqual(writes, []);
  const before = api.snapshot(state, {}).events;
  el("details").hidden = false;
  update();
  const rows = el("timeline").children.map(child => child.textContent);
  assert.deepEqual(rows.map(row => row.slice(9)), ["Session fault", "Session stopped", "Session stopping",
    "Session paused", "Session running", "Session starting"]);
  for (const row of rows) assert.match(row, /^\d\d:\d\d:\d\d /);
  writes.length = 0;
  update();
  assert.deepEqual(writes, []);
  assert.deepEqual(api.snapshot(state, {}).events, before);
});
