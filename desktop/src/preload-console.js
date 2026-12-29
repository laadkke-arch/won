"use strict";

// Sandboxed preloads cannot import local modules. Export these same validators
// to main and Node tests when this file is loaded outside a renderer.
const fields = (o, names) => !!o && typeof o === "object" && !Array.isArray(o) &&
  Object.keys(o).length === names.split(" ").length && names.split(" ").every(k => Object.hasOwn(o, k));
const one = (value, names) => names.split(" ").includes(value);
const count = n => Number.isSafeInteger(n) && n >= 0;
const metric = n => n === null || (Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER);
const bool = v => typeof v === "boolean";
const release = v => one(v, "unknown pending sent failed");
const features = a => Array.isArray(a) && (!a.length || (a.length === 1 && a[0] === "key_sequence"));
const session = s => s === null || (fields(s, "state pending last_error seq") &&
  one(s.state, "idle starting running paused stopping stopped fault") && count(s.seq) &&
  (s.pending === null || one(s.pending, "start pause resume stop takeover emergency_release")) &&
  (s.last_error === null || one(s.last_error, "capture_unavailable engine_exit engine_fault engine_timeout hid_fault release_failed release_timeout")));
const modes = m => m === null || (fields(m, "capture manual engine") && one(m.capture, "local synthetic uvc") &&
  one(m.manual, "fake off local physical") && one(m.engine, "fake local"));
function validStatus(s) {
  return fields(s, "v n link controller session release_status modes features capture_fps stream_fps frame_age_ms rtt_ms held_keys held_buttons input video alert can") &&
    s.v === 1 && count(s.n) && s.n > 0 && one(s.link, "connecting connected reconnecting disconnected pairing_required") &&
    bool(s.controller) && session(s.session) && release(s.release_status) && modes(s.modes) && features(s.features) &&
    [s.capture_fps, s.stream_fps, s.frame_age_ms, s.rtt_ms].every(metric) &&
    [s.held_keys, s.held_buttons].every(v => v === null || count(v)) &&
    one(s.input, "off paused live") && one(s.video, "waiting ready stale") && one(s.alert, "none offline stale fault") &&
    fields(s.can, "emergency_release pause takeover") && Object.values(s.can).every(bool);
}
const prefs = {quality: v => one(v, "low medium high sharp saver"), view: v => one(v, "fit actual fill"),
  pointer: v => one(v, "abs rel"), hud: bool, sound: bool, lang: v => one(v, "en ko")};
function validCommand(c) {
  if (c?.v !== 1 || !count(c.id) || !c.id) return false;
  if (fields(c, "v id name")) return one(c.name, "emergency_release pause takeover export_diagnostics display_prefs");
  return fields(c, "v id name args") && c.name === "display_prefs" && c.args && typeof c.args === "object" &&
    !Array.isArray(c.args) && Object.entries(c.args).every(([k, v]) => Object.hasOwn(prefs, k) && prefs[k](v));
}
function validReply(r) {
  if (r?.v !== 1 || !count(r.id) || !r.id || !bool(r.ok)) return false;
  if (fields(r, "v id ok applied")) return r.ok && Array.isArray(r.applied) && r.applied.length <= 6 &&
    r.applied.every(k => typeof k === "string" && Object.hasOwn(prefs, k));
  if (fields(r, "v id ok snapshot")) {
    try {
      return r.ok && fields(r.snapshot, "kind schema created_ms client link host session capture stream held alert events") &&
        r.snapshot.kind === "remote-console-diagnostics" && r.snapshot.schema === 1 &&
        Array.isArray(r.snapshot.events) && r.snapshot.events.length <= 50 && JSON.stringify(r).length <= 16384;
    } catch { return false; }
  }
  const reason = one(r.reason, "unsupported not_controller offline unavailable timeout superseded invalid_transition read_only id_conflict out_of_order takeover_requires_pause capture_unavailable");
  if (fields(r, "v id ok reason")) return !r.ok && reason;
  return fields(r, "v id ok reason joined release_status session") && (r.ok ? r.reason === null : reason) &&
    bool(r.joined) && release(r.release_status) && session(r.session) && !!r.session;
}

function preload() {
  const {ipcRenderer, contextBridge} = require("electron");
  let enhanced = false, handler, timer, n = 0, reading = false;
  const get = id => document.getElementById(id);
  const enabled = id => !!get(id) && !get(id).disabled;
  function publish(data) {
    if (validStatus(data)) ipcRenderer.send("console:status", data);
  }
  function reply(data) {
    if (validReply(data)) ipcRenderer.send("console:reply", data);
  }
  contextBridge.exposeInMainWorld("operatorShell", {
    version: 1,
    initialLang: process.argv.includes("--lang-ko") ? "ko" : "en",
    publish(data) {
      if (!validStatus(data)) return;
      enhanced = true;
      clearInterval(timer);
      publish(data);
    },
    subscribe(fn) { if (typeof fn === "function") handler = fn; },
    reply
  });
  async function state() {
    const response = await fetch("/api/state", {cache: "no-store", mode: "same-origin",
      redirect: "error", signal: AbortSignal.timeout(900)});
    if (response.status === 401) return null;
    if (!response.ok) throw Error("Unavailable");
    return response.json();
  }
  function snapshot(s) {
    if (!s) return null;
    const {state, pending, last_error, seq} = s;
    return {state, pending, last_error, seq};
  }
  async function observe() {
    if (reading || enhanced) return;
    reading = true;
    const start = performance.now();
    try {
      const data = await state();
      if (enhanced) return;
      // Current pages expose stable tokens. Only older, English-only pages need text matching.
      const app = get("app")?.dataset;
      const role = app?.role ?? ({Controller: "controller", Offline: "offline"})[get("role")?.textContent];
      const input = app?.input ?? ({"Input live": "live", "Input paused": "paused"})[get("input-state")?.textContent];
      const link = !data ? "pairing_required" : role === "offline" ? "disconnected" : "connected";
      publish({v: 1, n: ++n, link, controller: !!data && role === "controller",
        session: snapshot(data?.session), release_status: data?.release_status ?? "unknown",
        modes: data?.modes ?? null, features: [], capture_fps: data?.capture?.fps ?? null,
        stream_fps: data?.stream?.fps ?? null, frame_age_ms: data?.capture?.frame_age_ms ?? null,
        rtt_ms: Math.round(performance.now() - start), held_keys: data?.held?.keys ?? null,
        held_buttons: data?.held?.mouse_buttons ?? null,
        input: input === "live" || input === "paused" ? input : "off",
        video: get("screen")?.naturalWidth ? "ready" : "waiting",
        alert: data?.session?.state === "fault" || data?.release_status === "failed" ? "fault" :
          link === "connected" ? "none" : "offline",
        can: {emergency_release: enabled("session-emergency"), pause: enabled("session-pause"),
          takeover: enabled("session-takeover")}});
    } catch { /* Silence expires in main. */ }
    finally { reading = false; }
  }
  async function adapter({name, id}) {
    const fail = reason => reply({v: 1, id, ok: false, reason});
    if (name === "display_prefs" || name === "export_diagnostics") return fail("unsupported");
    const stop = name === "emergency_release";
    const button = stop ? (enabled("session-emergency") ? "session-emergency" : "stop") : "session-" + name;
    if (!enabled(button)) return fail(stop ? "not_controller" : "unavailable");
    get(button).click();
    const deadline = performance.now() + 1000;
    while (!enhanced && performance.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 100));
      const data = await state();
      if (!data || enhanced) return fail("offline");
      const expected = name === "pause" ? "paused" : stop ? "idle stopping stopped fault" : "stopped";
      if (data.release_status === "sent" && data.held.keys === 0 && data.held.mouse_buttons === 0 &&
          one(data.session.state, expected)) {
        return reply({v: 1, id, ok: true, reason: null, joined: false,
          release_status: "sent", session: snapshot(data.session)});
      }
    }
    fail("timeout");
  }
  ipcRenderer.on("console:command", (_event, c) => {
    if (!validCommand(c)) return;
    if (c.name === "display_prefs" && c.args?.lang) {
      // Pairing and manual-only pages do not load the optional bridge.
      window.dispatchEvent(new CustomEvent("operator-language", {detail: c.args.lang}));
      if (!enhanced && fields(c.args, "lang")) return reply({v: 1, id: c.id, ok: true, applied: ["lang"]});
    }
    if (enhanced) handler?.(c);
    else adapter(c).catch(() => reply({v: 1, id: c.id, ok: false, reason: "unavailable"}));
  });
  window.addEventListener("DOMContentLoaded", async () => {
    setTimeout(() => {
      if (enhanced) return;
      observe();
      timer = setInterval(observe, 750);
    }, 2000);
    if (get("pair") && get("code") && process.argv.includes("--local-demo")) {
      try {
        get("code").value = await ipcRenderer.invoke("demo:code");
        get("pair").requestSubmit();
      } catch { /* Manual pairing remains available. */ }
    }
  }, {once: true});
}

if (process.type === "renderer") {
  if (process.isMainFrame) preload();
} else module.exports = {validStatus, validReply, validCommand, fields, count};
