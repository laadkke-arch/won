"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = file => fs.readFileSync(require.resolve("../web/" + file), "utf8");

// Exercise the same scripts the page loads without making the dictionaries
// or a test-only API part of the console bridge.
function load() {
  const context = vm.createContext({module: {}});
  for (const file of ["app", "keys", "hud", "diag", "bridge"]) {
    vm.runInContext(source(file + ".js"), context, {filename: file});
  }
  return vm.runInContext("({initialLanguage, consoleLanguage, korean, presets, reasons, sessionReasons, " +
    "sessionLabels, releaseLabel, actionReason, manualState, manualReason, controlSummary, videoState, " +
    "stageNote, guidance, keyCopy, keyReasons, hudCopy, timelineLabels, ConsoleDiag, ConsoleBridge})", context);
}
const states = "idle starting running paused stopping stopped fault".split(" ");
const codes = {
  link: "connecting connected reconnecting disconnected pairing_required",
  role: "controller viewer", session: states.join(" "), release: "unknown pending sent failed",
  alert: "none offline stale fault"
};
const tokens = Object.entries(codes).flatMap(([name, list]) => list.split(" ").map(v => name + "_" + v));
const slots = text => (text.match(/\{\d+\}/g) ?? []).sort();

test("The shell chooses first, then a Korean browser language on a non-automated page", () => {
  const {initialLanguage} = load();
  const browser = {language: "ko-KR", webdriver: false};
  assert.equal(initialLanguage(undefined, browser), "ko");
  assert.equal(initialLanguage(null, {language: "KO"}), "ko");
  assert.equal(initialLanguage(null, {...browser, webdriver: true}), "en");
  assert.equal(initialLanguage({initialLang: "ko"}, {language: "en", webdriver: true}), "ko");
  assert.equal(initialLanguage({initialLang: "en"}, browser), "en");
  for (const language of ["en-KR", "korean", "ja", undefined]) {
    assert.equal(initialLanguage({initialLang: "invalid"}, {language}), "en");
  }
  assert.equal(initialLanguage(), "en");
});

test("Pairing and console markup, accessible names, hints and all presets have Korean copy", () => {
  const {korean, presets} = load();
  for (const file of ["pair.html", "index.html"]) {
    const html = source(file).replace(/<noscript>[\s\S]*?<\/noscript>/g, "");
    const text = html.split(/<[^>]+>/).map(t => t.trim().replace(/\s+/g, " "));
    const attrs = [...html.matchAll(/(?:title|placeholder|aria-label|alt)="([^"]+)"/g)].map(m => m[1]);
    for (const label of [...text, ...attrs]) {
      if (!/[A-Za-z]/.test(label) || /^(?:[A-Z]|Esc|Tab|Enter)$/.test(label)) continue;
      assert.ok(Object.hasOwn(korean, label), label);
    }
    if (file === "index.html") {
      const select = html.match(/<select id="quality"[\s\S]*?<\/select>/)[0];
      const options = [...select.matchAll(/<option value="(\w+)"[^>]*>([^<]+)<\/option>/g)];
      assert.deepEqual(options.map(m => m[1]).sort(), Object.keys(presets).sort());
      for (const [, value, label] of options) {
        const {width, fps} = presets[value];
        assert.ok(korean[label].endsWith(width + " px · " + fps + " fps"), label);
      }
    }
  }
});

test("Every control state, reason and command can be displayed in Korean", () => {
  const ui = load(), lang = ui.consoleLanguage;
  lang.setLang("ko");
  const translated = label => {
    if (!label) return;
    const value = lang.t(label);
    assert.match(value, /[가-힣]/, String(label));
    assert.doesNotMatch(value, /undefined|null|\{\d+\}/);
  };
  for (const labels of [ui.reasons, ui.sessionReasons, ui.sessionLabels]) {
    Object.values(labels).forEach(translated);
  }
  for (const status of codes.release.split(" ")) translated(ui.releaseLabel(status));
  for (const state of states) {
    translated(state[0].toUpperCase() + state.slice(1));
    const ready = {connected: true, link: "connected", controller: true, release: "sent",
      videoReady: true, settled: true, session: {state, last_error: "engine_fault"}, engine: "fake"};
    for (const changes of [{}, {controller: false}, {controller: false, release: "failed"}, {releasing: true},
      {waiting: true}, {active: true}, {enabling: true}, {locking: true}, {hostView: false}, {stale: true},
      {videoReady: false, videoRetry: true}, {videoReady: false}, {blocked: "view_unavailable"},
      {blocked: "capture_unavailable"}, ...codes.link.split(" ").map(link => ({connected: false, link}))]) {
      const m = {...ready, ...changes}, manual = ui.manualState(m);
      for (const label of [manual.text, ui.manualReason(m, manual.code), ui.videoState(m).text,
        ui.controlSummary(m), ui.stageNote(m), ui.actionReason(m), ui.guidance(m)]) translated(label);
    }
  }
});

test("Switching twice restores the original English labels and preserves every template parameter", () => {
  const {consoleLanguage: lang, korean, keyCopy, keyReasons, hudCopy, timelineLabels} = load();
  const events = [];
  const unsubscribe = lang.subscribe(value => events.push(value));
  const originals = Object.keys(korean);
  const render = () => originals.map(label => lang.t(label));
  assert.deepEqual(render(), originals);
  assert.ok(lang.setLang("ko"));
  for (const [en, ko] of Object.entries(korean)) {
    assert.equal(lang.t(en), ko);
    if (!["HUD", "HUD ·", "UVC"].includes(ko)) assert.match(ko, /[가-힣]/, en);
    assert.deepEqual(slots(ko), slots(en), en);
  }
  for (const group of [keyCopy, keyReasons, hudCopy, timelineLabels]) {
    for (const [name, [en, ko]] of Object.entries(group)) {
      assert.ok(en && ko, name);
      assert.match(ko, /[가-힣]/, name);
      assert.deepEqual(slots(ko), slots(en), name);
    }
  }
  assert.equal(lang.t("{0} accepted.", "Start"), "시작 요청을 수락했습니다.");
  assert.ok(lang.setLang("ko"));
  assert.equal(lang.setLang("kr"), false);
  assert.equal(lang.lang, "ko");
  lang.setLang("en");
  assert.deepEqual(render(), originals);
  assert.equal(lang.t("{0} accepted.", "Start"), "Start accepted.");
  unsubscribe();
  lang.setLang("ko");
  assert.deepEqual(events, ["ko", "en"]);
});

test("All timeline labels stay local and diagnostic filters preserve only protocol tokens", () => {
  const {ConsoleDiag, timelineLabels, consoleLanguage: lang} = load();
  assert.deepEqual(Object.keys(timelineLabels).sort(), [...tokens].sort());
  const diagnostics = () => ConsoleDiag.filter({lang: lang.lang,
    session: {state: "running"}, client: {quality: "medium", view: "fill", lang: lang.lang},
    events: [...tokens, lang.t("Start")].map((event, t_ms) => ({event, t_ms, label: lang.t("Start")}))});
  const before = diagnostics();
  lang.setLang("ko");
  assert.deepEqual(diagnostics(), before);
  assert.deepEqual(Array.from(before.events, e => e.event), tokens);
  assert.doesNotMatch(JSON.stringify(diagnostics()), /[가-힣]|"lang"|"label"/);
  lang.setLang("en");
  assert.deepEqual(diagnostics(), before);
});
