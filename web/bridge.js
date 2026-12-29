"use strict";

const ConsoleBridge = (() => {
  const active = typeof window !== "undefined" && window.operatorShell?.version === 1 && !!window.ConsoleCore;
  const session = s => s ? {state: s.state, pending: s.pending, last_error: s.last_error, seq: s.seq} : null;
  function status(s, n, alert = "none") {
    const t = s.stats ?? {};
    return {v: 1, n, link: s.link, controller: s.controller, session: session(s.session),
      release_status: s.release_status, modes: s.modes, features: s.features,
      capture_fps: t.capture_fps ?? null, stream_fps: t.stream_fps ?? null, frame_age_ms: t.frame_age_ms ?? null,
      rtt_ms: t.rtt_ms ?? null, held_keys: t.held_keys ?? null, held_buttons: t.held_buttons ?? null,
      input: s.input, video: s.video, alert, can: s.can};
  }

  function display(core, args, get = id => document.getElementById(id)) {
    const applied = [];
    if (["en", "ko"].includes(args.lang) && typeof window !== "undefined" &&
        window.ConsoleI18n?.setLang(args.lang)) applied.push("lang");
    if (["low", "medium", "high", "saver", "sharp"].includes(args.quality) &&
        core.setQuality(args.quality)) applied.push("quality");
    if (["abs", "rel"].includes(args.pointer) && core.setPointer(args.pointer)) applied.push("pointer");
    const mode = get("view-mode");
    if (["fit", "actual", "fill"].includes(args.view) && mode?.onchange) {
      if (mode.value !== args.view) {
        mode.value = args.view;
        mode.dispatchEvent(new Event("change"));
      }
      applied.push("view");
    }
    const hud = get("hud-toggle");
    if (typeof args.hud === "boolean" && hud?.onclick) {
      if (hud.getAttribute("aria-pressed") !== String(args.hud)) hud.click();
      applied.push("hud");
    }
    const sound = get("alert-sound");
    if (typeof args.sound === "boolean" && sound) {
      // The preference may arm alerts, but only a trusted gesture starts audio.
      if (args.sound !== sound.checked) sound.click();
      if (sound.checked === args.sound) applied.push("sound");
    }
    return {ok: true, applied};
  }

  async function handle(core, {name, args}) {
    if (["emergency_release", "pause", "takeover"].includes(name)) {
      const result = await core.command(name);
      return result.session ? {...result, session: session(result.session)} : result;
    }
    if (name === "display_prefs") return display(core, args ?? {});
    if (name === "export_diagnostics" && typeof ConsoleDiag === "object") {
      return {ok: true, snapshot: ConsoleDiag.snapshot()};
    }
    return {ok: false, reason: "unsupported"};
  }
  if (active) {
    const core = window.ConsoleCore, shell = window.operatorShell;
    let n = 0, last;
    function publish(force) {
      const s = core.state(), alert = typeof ConsoleHud === "object" ? ConsoleHud.alert : "none";
      const key = [s.link, s.controller, s.session?.state, s.session?.pending, s.release_status,
        s.input, s.video, alert].join("/");
      if (force || key !== last) {
        last = key;
        shell.publish(status(s, ++n, alert));
      }
    }
    shell.subscribe(async command => {
      let result;
      try { result = await handle(core, command); }
      catch { result = {ok: false, reason: "unavailable"}; }
      shell.reply({v: 1, id: command.id, ...result});
    });
    core.subscribe(publish);
    setInterval(() => publish(true), 500);
    publish(true);
  }
  return {active, status, handle, display};
})();
if (typeof module === "object") module.exports = ConsoleBridge;
