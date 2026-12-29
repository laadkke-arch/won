"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const {framePoint, retryDelay, presets, browserShortcut, wheelNotches, inputPolicy, releaseLabel} = require("../web/app.js");

test("only a completed host write permits manual input or takeover on a reporting host", () => {
  for (const status of ["pending", "failed", "unknown", "invalid"]) {
    assert.equal(inputPolicy({state: "stopped"}, true, false, status).manual, false);
    assert.equal(inputPolicy({state: "paused"}, true, false, status).takeover, false);
    assert.doesNotMatch(releaseLabel(status), /sent|released/);
  }
  assert.equal(releaseLabel("sent"), "Last host release sent");
  assert.equal(inputPolicy({state: "stopped"}, true, false, "sent").manual, true);
  assert.equal(inputPolicy({state: "stopping"}, true, false, "sent").manual, false);
});

test("takeover ends a stable pause and never enables manual input in a session", () => {
  for (const state of ["idle", "starting", "running", "paused", "stopping", "stopped", "fault"]) {
    const session = {state, pending: null};
    assert.deepEqual(inputPolicy(session, true, false), {
      manual: ["idle", "stopped"].includes(state), takeover: state === "paused"
    });
    for (const policy of [inputPolicy(session, false, false), inputPolicy(session, true, true),
      inputPolicy({...session, pending: "takeover"}, true, false)]) {
      assert.deepEqual(policy, {manual: false, takeover: false});
    }
  }
  assert.deepEqual(inputPolicy(null, true, false), {manual: true, takeover: false});
});

const rect = {width: 800, height: 600, left: 12, top: 20};
const point = (x, y, width, height, drag = false) =>
  framePoint(rect, width, height, {clientX: x, clientY: y}, drag);

test("contained 16:9 frame ignores bars and handles exact edges", () => {
  assert.equal(point(412, 94.9, 1280, 720), null);
  assert.deepEqual(point(12, 95, 1280, 720), {x: 0, y: 0});
  assert.deepEqual(point(812, 545, 1280, 720), {x: 1, y: 1});
  assert.equal(point(12, 546, 1280, 720), null);
  assert.deepEqual(point(-2, 600, 1280, 720, true), {x: 0, y: 1});
});

test("portrait content uses the center and ignores side bars", () => {
  assert.equal(point(72, 20, 600, 900), null);
  assert.deepEqual(point(412, 320, 600, 900), {x: .5, y: .5});
  assert.deepEqual(point(312, 470, 600, 900), {x: .25, y: .75});
  assert.deepEqual(point(612, 620, 600, 900), {x: 1, y: 1});
});

test("no coordinates when the image or viewport is empty", () => {
  assert.equal(point(100, 100, 0, 0, true), null);
  assert.equal(point(100, 100, 0, 600, true), null);
  assert.equal(point(100, 100, 800, 0, true), null);
  assert.equal(framePoint({...rect, width: 0}, 800, 600, {}, true), null);
});

test("capped retry schedule", () => {
  assert.deepEqual([0,1,2,3,4,5,1000].map(retryDelay), [500,1000,2000,4000,8000,15000,15000]);
});

test("medium is the contract default and every preset has a bounded query", () => {
  assert.equal(String(new URLSearchParams(presets.medium)), "width=1280&fps=20&quality=75");
  for (const {width, fps, quality} of Object.values(presets)) {
    assert.ok(width > 0 && width % 2 === 0 && fps >= 1 && fps <= 25 && quality >= 40 && quality <= 90);
  }
});

test("wheel normalizes pixel, line and page steps and never exceeds ten", () => {
  assert.deepEqual([[100,0], [-300,0], [3,1], [-1,2], [0,0], [9000,0], [-999,2], [.1,0]]
    .map(args => wheelNotches(...args)), [-1,3,-1,1,0,-10,10,-1]);
});

test("browser shortcuts are local and normal modifier combinations pass through", () => {
  for (const code of ["Tab","F6","F11","F12"]) assert.ok(browserShortcut({code}));
  assert.ok(browserShortcut({code:"KeyW", ctrlKey:true}));
  assert.ok(browserShortcut({code:"KeyL", metaKey:true}));
  assert.ok(browserShortcut({code:"F4", altKey:true}));
  for (const code of ["ControlLeft","AltRight","ShiftRight","ArrowUp","KeyA"]) {
    assert.ok(!browserShortcut({code, ctrlKey:true}));
  }
});

// Exercise the actual event handlers with an in-memory DOM and socket.
async function consolePage(controller = true) {
  const elements = new Map();
  function element() {
    const handlers = {};
    return {
      dataset: {}, classList: {toggle() {}, remove() {}, add() {}},
      addEventListener(name, handler) { handlers[name] = handler; },
      fire(name, event = {}) { handlers[name]({preventDefault() {}, ...event}); },
      focus() { document.activeElement = this; }, removeAttribute() {}, setAttribute() {},
      requestPointerLock() {}, cloneNode: element,
      replaceWith(next) { elements.set("screen", next); }
    };
  }
  function el(id) {
    if (id === "pair") return null;
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  }
  const document = {...element(), hidden: false, getElementById: el};
  const window = element(), sent = [], timers = new Set();
  const session = {state: "idle", seq: 0, pending: null};
  let socket;
  class WebSocket {
    static OPEN = 1;
    constructor() { socket = this; this.readyState = 1; }
    send(raw) { sent.push(JSON.parse(raw)); }
    close() {}
  }
  el("quality").value = "medium";
  vm.runInNewContext(fs.readFileSync(require.resolve("../web/app.js"), "utf8"), {
    document, window, WebSocket, performance, AbortSignal, URLSearchParams, location: {},
    fetch: async () => ({ok: true, json: async () => ({ok: true, session})}),
    setTimeout(fn, ms) { const t = {fn, ms}; timers.add(t); return t; },
    clearTimeout(t) { timers.delete(t); }, setInterval() {}, clearInterval() {}
  });
  await new Promise(resolve => setImmediate(resolve));
  const receive = data => socket.onmessage({data: JSON.stringify(data)});
  const state = changes => receive({type: "state", controller, frame_age_ms: 10, session,
    manual: {ready: true, armed: false}, ...changes});
  socket.onopen();
  receive({type: "hello", version: 1, ok: true, controller, session, release_status: "sent",
    view_id: controller ? 7 : null, manual: {ready: false, armed: false}});
  el("screen").naturalWidth = 1280;
  el("screen").onload();
  const key = () => window.fire("keydown", {code: "KeyA", target: el("surface")});
  const ack = () => receive({type: "manual_ack", ok: true, manual: {ready: true, armed: true}});
  return {el, window, document, sent, timers, receive, state, key, ack};
}

test("manual input needs fresh timing, a controller stream and a host acknowledgement", async () => {
  const {el, sent, state, key, ack} = await consolePage();
  assert.match(el("screen").src, /&view=7$/);
  assert.ok(el("arm").disabled);
  for (const age of [undefined, null, -1, 2000]) {
    state({frame_age_ms: age});
    assert.ok(el("arm").disabled);
  }
  state({manual: {ready: false, blocked_reason: "view_unavailable"}});
  assert.ok(el("arm").disabled && !el("error").hidden);
  state();
  assert.equal(el("arm").disabled, false);
  el("arm").fire("click");
  key();
  assert.equal(sent.at(-1).type, "enable_input");
  ack();
  key();
  assert.equal(sent.at(-1).type, "key");
  state({manual: {ready: true, armed: false, last_loss: "capture_unavailable"}});
  assert.equal(el("keys").textContent, 0);
  assert.equal(el("input-state").textContent, "Input paused");
  assert.match(el("error").textContent, /enable input again/);
  key();
  assert.equal(sent.filter(m => m.type === "key").length, 1);
});

test("Esc cancels a pending enable, late acknowledgement cannot rearm and STOP works without video", async () => {
  const {el, window, sent, receive, state, ack} = await consolePage();
  state();
  el("arm").fire("click");
  window.fire("keydown", {code: "Escape"});
  assert.equal(sent.at(-1).type, "release_all");
  ack();
  receive({type: "released", reason: "manual"});
  assert.equal(el("input-state").textContent, "Input paused");
  el("rel").fire("click");
  state({frame_age_ms: null});
  assert.equal(el("arm").textContent, "Lock pointer");
  assert.ok(el("arm").disabled);
  assert.equal(el("stop").disabled, false);
  el("stop").fire("click");
  assert.equal(sent.filter(m => m.type === "release_all").length, 2);
  assert.equal(el("session-emergency").disabled, false);
  el("session-emergency").fire("click");
  assert.equal(sent.at(-1).command, "emergency_release");
});

test("missing telemetry expires live input even with pongs and quality changes preserve a session", async () => {
  const {el, timers, sent, receive, state, ack} = await consolePage();
  state();
  el("arm").fire("click");
  ack();
  receive({type: "pong", t: Date.now()});
  [...timers].find(t => t.ms === 1990).fn();
  assert.ok(el("arm").disabled);
  assert.equal(sent.at(-1).type, "release_all");
  receive({type: "released", reason: "manual"});
  state({session: {state: "running", seq: 1}, manual: {ready: false, blocked_reason: "session_active"}});
  const before = sent.length;
  el("quality").value = "low";
  el("quality").fire("change");
  assert.match(el("screen").src, /width=854.*view=7/);
  assert.equal(sent.length, before);
  assert.ok(el("arm").disabled);
  assert.equal(el("session-state").textContent, "Running");
});

test("a viewer cannot arm from the controller's healthy status", async () => {
  const {el, sent, state} = await consolePage(false);
  state({manual: {ready: true, armed: true}});
  assert.ok(el("arm").hidden && el("stop").disabled);
  assert.doesNotMatch(el("screen").src, /view=/);
  el("arm").fire("click");
  assert.deepEqual(sent.map(m => m.type), ["hello"]);
});

test("focus loss releases manual input but keeps a running host session alive", async () => {
  const {el, window, document, sent, receive, state, ack} = await consolePage();
  state();
  el("arm").fire("click");
  ack();
  window.fire("blur");
  assert.equal(sent.at(-1).type, "release_all");
  receive({type: "released", reason: "manual"});
  state({session: {state: "running", seq: 1, pending: null},
    manual: {ready: false, armed: false, blocked_reason: "session_active"}});
  const before = sent.length;
  window.fire("blur");
  document.hidden = true;
  document.fire("visibilitychange");
  assert.equal(sent.length, before);
  assert.equal(el("session-state").textContent, "Running");
  document.hidden = false;
  el("session-emergency").fire("click");
  assert.equal(sent.at(-1).type, "session");
  assert.equal(sent.at(-1).command, "emergency_release");
});

test("a rejected enable stays paused without interrupting an active session", async () => {
  const {el, sent, receive, state, key} = await consolePage();
  state();
  el("arm").fire("click");
  receive({type: "manual_ack", ok: false, reason: "session_active",
    manual: {ready: false, armed: false, blocked_reason: "session_active"}});
  key();
  assert.deepEqual(sent.map(m => m.type), ["hello", "enable_input"]);
  assert.ok(el("arm").disabled && !el("error").hidden);
});
