"use strict";

const ConsoleDiag = (() => {
  const states = "idle starting running paused stopping stopped fault";
  const links = "connecting connected reconnecting disconnected pairing_required";
  const releases = "unknown pending sent failed";
  const alerts = "none offline stale fault";
  const groups = {link: links, role: "controller viewer", session: states, release: releases, alert: alerts};
  const events = [], previous = {};
  const tokens = new Set(Object.entries(groups).flatMap(([group, values]) =>
    values.split(" ").map(value => group + "_" + value)));
  const token = (value, options) => options.split(" ").includes(value) ? value : "other";
  const number = value => Number.isFinite(value) ? value : null;
  const optional = (value, options) => value == null ? null : token(value, options);
  const flag = value => value === true;

  // The desktop process repeats this projection on the untrusted page's output.
  function filter(data) {
    const {client: c = {}, link: l = {}, host: h = {}, session: s = {}, capture: a = {},
      stream: b = {}, held = {}} = data;
    const modes = h.modes ?? {};
    return {
      kind: "remote-console-diagnostics", schema: 1, created_ms: number(data.created_ms),
      client: {
        shell: token(c.shell, "browser desktop"), viewport: [number(c.viewport?.[0]), number(c.viewport?.[1])],
        visible: flag(c.visible), focused: flag(c.focused), fullscreen: flag(c.fullscreen),
        pointer: token(c.pointer, "abs rel"), view: token(c.view, "fit actual fill"),
        quality: token(c.quality, "low medium high saver sharp"), hud: flag(c.hud)
      },
      link: {state: token(l.state, links), controller: flag(l.controller),
        rtt_ms: number(l.rtt_ms), reconnects: number(l.reconnects)},
      host: {
        version: 1, modes: {capture: token(modes.capture, "synthetic uvc local"),
          manual: token(modes.manual, "off fake physical local"), engine: token(modes.engine, "fake local")},
        features: Array.isArray(h.features) && h.features.includes("key_sequence") ? ["key_sequence"] : [],
        deadman_ms: number(h.deadman_ms), release_status: token(h.release_status, releases),
        errors: number(h.errors), viewers: number(h.viewers), controllers: number(h.controllers)
      },
      session: {state: token(s.state, states), pending: optional(s.pending, "start pause resume stop takeover emergency_release"),
        last_error: optional(s.last_error, "capture_unavailable engine_exit engine_fault engine_timeout release_failed release_timeout hid_fault"),
        seq: number(s.seq)},
      capture: {width: number(a.width), height: number(a.height), fps: number(a.fps), frame_age_ms: number(a.frame_age_ms)},
      stream: {width: number(b.width), height: number(b.height), fps: number(b.fps), quality: number(b.quality)},
      held: {keys: number(held.keys), buttons: number(held.buttons)}, alert: token(data.alert, alerts),
      events: Array.isArray(data.events) ? data.events.slice(-50).filter(e => tokens.has(e?.event))
        .map(e => ({t_ms: number(e.t_ms), event: e.event})) : []
    };
  }
  const alert = () => typeof ConsoleHud === "object" ? ConsoleHud.alert : "none";
  function snapshot(s = window.ConsoleCore.state(), client = typeof window === "undefined" ? {} : {
    shell: window.operatorShell?.version === 1 ? "desktop" : "browser", viewport: [innerWidth, innerHeight],
    visible: !document.hidden, focused: document.hasFocus(), fullscreen: !!document.fullscreenElement,
    view: document.getElementById("view-mode").value, hud: !document.getElementById("hud").hidden
  }) {
    const info = s.summary ?? {}, t = s.stats ?? {};
    return filter({
      created_ms: Date.now(), client: {...client, pointer: s.local?.pointer, quality: s.local?.quality},
      link: {state: s.link, controller: s.controller, rtt_ms: t.rtt_ms, reconnects: s.reconnects},
      host: {modes: s.modes, features: s.features, deadman_ms: info.deadman_ms, release_status: s.release_status,
        errors: info.errors, viewers: info.connections?.viewers, controllers: info.connections?.controllers},
      session: s.session ?? {}, capture: {width: info.capture?.width, height: info.capture?.height,
        fps: t.capture_fps, frame_age_ms: t.frame_age_ms},
      stream: {width: s.frame?.width, height: s.frame?.height, fps: t.stream_fps,
        quality: ({low: 60, medium: 75, high: 85, saver: 50, sharp: 90})[s.local?.quality] ?? info.stream?.quality},
      held: {keys: t.held_keys, buttons: t.held_buttons}, alert: alert(), events
    });
  }
  function mount(core) {
    const labels = {
      link_connecting: "Connecting", link_connected: "Connected", link_reconnecting: "Connection lost, reconnecting",
      link_disconnected: "Disconnected", link_pairing_required: "Pairing ended",
      role_controller: "This tab has control", role_viewer: "This tab is read-only",
      session_idle: "Session idle", session_starting: "Session starting", session_running: "Session running",
      session_paused: "Session paused", session_stopping: "Session stopping", session_stopped: "Session stopped",
      session_fault: "Session fault", release_unknown: "Host release unknown", release_pending: "Host release pending",
      release_sent: "Host release sent", release_failed: "Host release failed",
      alert_none: "Alert cleared", alert_offline: "Alert: offline", alert_stale: "Alert: stale video", alert_fault: "Alert: fault"
    };
    const details = document.getElementById("details"), rows = document.getElementById("timeline").children;
    document.getElementById("d-recent").hidden = false;
    let painted;
    function timeline() {
      if (details.hidden || painted === events.at(-1)) return;
      painted = events.at(-1);
      const origin = Date.now() - performance.now();
      for (let i = 0; i < rows.length; i++) {
        const entry = events.at(-1 - i);
        const time = entry && new Date(origin + entry.t_ms).toTimeString().slice(0, 8);
        const label = entry ? time + " " + labels[entry.event] : "";
        if (rows[i].textContent !== label) rows[i].textContent = label;
      }
    }
    function record() {
      const s = core.state();
      const current = {link: s.link, role: s.controller ? "controller" : "viewer", session: s.session?.state,
        release: s.release_status, alert: alert()};
      for (const [key, value] of Object.entries(current)) {
        const event = key + "_" + value;
        if (value !== previous[key] && tokens.has(event)) {
          events.push({t_ms: Math.round(performance.now()), event});
          if (events.length > 50) events.shift();
        }
        previous[key] = value;
      }
      timeline();
    }
    core.subscribe(record);
    record();
    if (window.operatorShell?.version === 1) return;
    const button = document.getElementById("diag-export");
    document.getElementById("extras").hidden = button.hidden = false;
    button.onclick = () => {
      const link = document.createElement("a");
      link.download = "remote-console.json";
      link.href = "data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(snapshot(), null, 2));
      link.click();
    };
  }
  if (typeof window !== "undefined" && window.ConsoleCore) mount(window.ConsoleCore);
  return {snapshot, filter};
})();
if (typeof module === "object") module.exports = ConsoleDiag;
