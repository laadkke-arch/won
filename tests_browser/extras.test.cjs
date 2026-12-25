"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const app = require("../web/app");
const keys = require("../web/keys");
const hud = require("../web/hud");
const diag = require("../web/diag");
const bridge = require("../web/bridge");

test("US layout covers printable ASCII, normalized newlines and tabs only", () => {
  const plain = "\x601234567890-=qwertyuiop[]\\asdfghjkl;'zxcvbnm,./";
  const shifted = '~!@#$%^&*()_+QWERTYUIOP{}|ASDFGHJKL:"ZXCVBNM<>?';
  const codes = ("Backquote Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal " +
    "KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Backslash " +
    "KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash").split(" ");
  assert.deepEqual(keys.textToSteps(plain), codes.map(c => [c]));
  assert.deepEqual(keys.textToSteps(shifted), codes.map(c => ["ShiftLeft", c]));
  assert.deepEqual(keys.textToSteps(" \r\n\r\t\n"), [["Space"], ["Enter"], ["Enter"], ["Tab"], ["Enter"]]);
  assert.throws(() => keys.textToSteps("ab\u007f\u0000"), /position 3/);
  assert.throws(() => keys.textToSteps("a".repeat(1025)), /1024/);
  assert.equal(keys.textToSteps("\r\n".repeat(1024)).length, 1024);
});

test("greedy chunks respect both bounds and match host duration vectors", () => {
  const limits = {steps: 32, duration_ms: 4000};
  const steps = keys.textToSteps("Aa".repeat(512));
  assert.equal(keys.duration([["A"]]), 46);
  assert.equal(keys.duration([keys.combos[0][1]], 50), 98);
  assert.equal(keys.duration(Array(32).fill(["A"])), 1472);
  assert.equal(keys.duration(Array(32).fill([1,2,3,4])), 3008);
  for (const hold of [30, 250]) {
    const parts = keys.chunks(steps, {...limits, hold_default_ms: hold});
    assert.deepEqual(parts.flat(), steps);
    for (const [i, part] of parts.entries()) {
      assert.ok(part.length <= 32 && keys.duration(part, hold) <= 4000);
      if (parts[i + 1]) assert.ok(part.length === 32 || keys.duration([...part, parts[i+1][0]], hold) > 4000);
    }
  }
});

test("every combination and character uses a supported host code", () => {
  const allowed = new Set(("Enter Escape Tab Space Minus Equal Backslash Semicolon Comma Period Slash " +
    "PrintScreen Delete Quote Backquote BracketLeft BracketRight ControlLeft ShiftLeft AltLeft MetaLeft").split(" "));
  for (const c of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") allowed.add("Key" + c);
  for (const c of "0123456789") allowed.add("Digit" + c);
  const steps = keys.textToSteps(Array.from({length: 95}, (_, i) => String.fromCharCode(i + 32)).join("") + "\n\t");
  assert.equal(keys.combos.length, 6);
  for (const code of [...steps, ...keys.combos.map(c => c[1])].flat()) assert.ok(allowed.has(code));
});

test("viewport sizes, centers and corners retain absolute coordinates", () => {
  assert.equal(hud.viewBox("fit", 800, 600, 640, 360), null);
  assert.deepEqual(hud.viewBox("actual", 800, 600, 640, 360), {width: 640, height: 360});
  assert.deepEqual(hud.viewBox("fill", 800, 600, 640, 360), {width: 1067, height: 600});
  for (const mode of ["fit", "actual", "fill"]) {
    const box = hud.viewBox(mode, 800, 540, 640, 360) ?? {width: 800, height: 450};
    for (const v of [0, .5, 1]) assert.deepEqual(app.framePoint({...box, left: 0, top: 0}, 640, 360,
      {clientX: box.width*v, clientY: box.height*v}), {x: v, y: v});
  }
  assert.equal(hud.alarm({session: {state: "fault"}}, 0), "fault");
  assert.equal(hud.alarm({link: "connected", video: "waiting"}, 10001), "stale");
});

test("snapshot allowlist drops untrusted strings and nonfinite values", () => {
  const marker = "https://example.invalid/ ABCD2345EFGH oradjs=marker";
  const snapshot = diag.snapshot({link: marker, session: {state: marker, seq: Infinity},
    modes: {manual: marker}, features: [marker], local: {pointer: marker}, stats: {rtt_ms: NaN},
    summary: {errors: marker, capture: {width: marker}, extra: marker}}, {shell: marker, viewport: [marker]});
  assert.doesNotMatch(JSON.stringify(snapshot), /invalid|ABCD|oradjs|marker/);
  assert.equal(snapshot.session.seq, null);
  assert.equal(snapshot.host.modes.manual, "other");
  assert.deepEqual(diag.filter(snapshot), snapshot);
});

test("bridge has a fixed schema and accepts only display preferences and limited commands", async () => {
  assert.equal(bridge.active, false);
  assert.deepEqual(Object.keys(bridge.status({}, 1)).sort(), ("v n link controller session release_status modes features " +
    "capture_fps stream_fps frame_age_ms rtt_ms held_keys held_buttons input video alert can").split(" ").sort());
  const core = {setQuality: v => v === "sharp", setPointer: () => assert.fail()};
  assert.deepEqual(bridge.display(core, {quality: "sharp", pointer: "bad", sound: 1, hud: "true"}, () => null),
    {ok: true, applied: ["quality"]});
  for (const name of ["start", "resume", "enable_input", "enableTyping", "sequence", "unknown"]) {
    assert.deepEqual(await bridge.handle(core, {name}), {ok: false, reason: "unsupported"});
  }
  assert.deepEqual(Object.keys(app).sort(), "presets retryDelay framePoint wheelNotches browserShortcut inputPolicy releaseLabel".split(" ").sort());
});
