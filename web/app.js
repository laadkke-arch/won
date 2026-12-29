"use strict";

const byId = id => document.getElementById(id);

function post(path, body) {
  return fetch(path, {
    method: "POST", cache: "no-store", mode: "same-origin", redirect: "error",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(body), signal: AbortSignal.timeout(8000)
  });
}

function pairing(form) {
  const code = byId("code");
  const submit = form.querySelector("button");
  const message = byId("pair-error");
  window.addEventListener("pagehide", () => { code.value = ""; });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled || !code.value.trim()) return;
    submit.disabled = true;
    byId("pair-status").textContent = "Contacting the capture host…";
    message.textContent = "";
    try {
      const request = post("/api/pair", {code: code.value.trim()});
      code.value = "";
      const response = await request;
      if (response.ok && (await response.json()).ok === true) {
        location.replace("/");
        return;
      }
      message.textContent = response.status === 429
        ? "Too many attempts. Wait a minute before trying again."
        : "Pairing failed. Check the code and try again.";
    } catch {
      message.textContent = "Could not reach the capture host. Check the connection.";
    }
    byId("pair-status").textContent = "";
    submit.disabled = false;
    code.focus();
  });
}

const presets = {
  low:    {width: 854, fps: 12, quality: 60},
  medium: {width: 1280, fps: 20, quality: 75},
  high:   {width: 1920, fps: 25, quality: 85},
  saver:  {width: 640, fps: 8, quality: 50},
  sharp:  {width: 1920, fps: 12, quality: 90}
};

const sessionLabels = {
  start: "Start", pause: "Pause", resume: "Resume", stop: "Stop",
  takeover: "Manual takeover", emergency_release: "Emergency release"
};
const sessionReasons = {
  read_only: "Only the controller can send commands.",
  invalid_transition: "This command is unavailable in the current state.",
  takeover_requires_pause: "While running, use Stop or Emergency release first.",
  out_of_order: "Command arrived out of order.",
  id_conflict: "Command ID already used.",
  capture_unavailable: "Capture unavailable or stale.",
  engine_exit: "Session engine stopped unexpectedly.",
  engine_timeout: "Session engine timed out.",
  engine_fault: "Session engine failed.",
  hid_fault: "Input unavailable. Check the input device.",
  release_timeout: "Release timed out. Check the capture host.",
  release_failed: "Release unconfirmed. Check the capture host."
};

function releaseLabel(status) {
  if (status === "sent") return "Last host release sent";
  if (status === "pending") return "Host release pending…";
  if (status === "failed") return "Host release failed. Check the bridge.";
  return "Host release unknown";
}

function inputPolicy(session, controller, busy, releaseStatus) {
  const available = controller && !busy && !session?.pending &&
    (releaseStatus === undefined || releaseStatus === "sent");
  return {
    // A version 1 manual-only host can omit the session snapshot.
    manual: available && (!session || ["idle", "stopped"].includes(session.state)),
    takeover: available && session?.state === "paused"
  };
}

function freshAge(age) {
  return Number.isFinite(age) && age >= 0 && age < 2000;
}

function retryDelay(attempt) {
  return Math.min(15000, 500 * 2 ** Math.min(attempt, 5));
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// Match the centered object-fit: contain image. Only an existing drag may
// continue into the black bars, where it stops at the nearest frame edge.
function framePoint(rect, width, height, event, dragging = false) {
  if (!(width > 0 && height > 0)) return null;
  const scale = Math.min(rect.width / width, rect.height / height);
  if (!(scale > 0 && Number.isFinite(scale))) return null;
  const w = width * scale, h = height * scale;
  const x = (event.clientX - rect.left - (rect.width - w) / 2) / w;
  const y = (event.clientY - rect.top - (rect.height - h) / 2) / h;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (!dragging && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
  return {x: clamp(x, 0, 1), y: clamp(y, 0, 1)};
}

// Keep browser navigation, exit and zoom available. Never intercept typing
// in a form, keyboard navigation in the help dialog, or unrelated pages.
function browserShortcut(event) {
  return ["Tab", "F6", "F11", "F12"].includes(event.code) ||
    (event.altKey && ["F4", "ArrowLeft", "ArrowRight"].includes(event.code)) ||
    ((event.ctrlKey || event.metaKey) &&
      /^(Key[WLRTNQ]|Digit[0-9]|Equal|Minus|PageUp|PageDown)$/.test(event.code));
}

function wheelNotches(deltaY, mode) {
  if (!deltaY || !Number.isFinite(deltaY)) return 0;
  const scale = [100, 3, 1][mode] || 100;
  return -Math.sign(deltaY) * clamp(Math.round(Math.abs(deltaY) / scale), 1, 10);
}

const reasons = {
  offline: "Not connected to the capture host.",
  viewer: "Read-only. Another tab may have control.",
  no_session: "This host has not reported a session.",
  pending: "Waiting for the host to confirm the last command…",
  release_pending: "Waiting for the host to confirm input release…",
  release_blocked: "Input stays blocked until the host confirms release.",
  release_failed: "The host could not confirm releasing input. Check the source display. Control returns after the capture host restarts.",
  release_unknown: "Host release is not confirmed yet.",
  no_video: "Waiting for live video.",
  stale_video: "Video is stale. Waiting for fresh frames.",
  stream_stalled: "The host sees no progress on this video stream yet.",
  input_live: "Pause manual input before starting a session.",
  session_idle: "Start a session first.",
  session_starting: "Starting the host session…",
  session_running: "Manual input is blocked while the session runs.",
  session_paused: "Resume continues the session. Take manual control ends it.",
  session_stopping: "Stopping. Waiting for the host to release input…",
  session_stopped: "The session has stopped.",
  session_fault: "Session fault. Use Emergency release to reset."
};
function reasonText(code) {
  return Object.hasOwn(reasons, code) ? reasons[code] : "Not available right now.";
}

function gateReason(m, states) {
  if (!m.connected) return "offline";
  if (m.release === "failed") return "release_failed";
  if (!m.controller) return "viewer";
  if (!m.session) return "no_session";
  if (m.waiting || m.session.pending) return "pending";
  if (m.releasing) return "release_pending";
  if (!states.includes(m.session.state)) return "session_" + m.session.state;
  if (m.release !== undefined && m.release !== "sent") return "release_" + m.release;
  if (!m.videoReady) return "no_video";
  if (m.stale) return "stale_video";
  if (m.hostView === false) return "stream_stalled";
  return null;
}
function startReason(m) {
  return gateReason(m, ["idle", "stopped"]) ||
    (m.active || m.locking || m.enabling ? "input_live" : null);
}
function resumeReason(m) {
  return gateReason(m, ["paused"]);
}
function faultCause(m) {
  return sessionReasons[m.session?.last_error] || "The host reported a fault.";
}
function actionReason(m) {
  if (!m.connected) return reasons.offline + " Nothing is replayed after reconnecting.";
  if (m.release === "failed") return reasons.release_failed;
  if (!m.controller) return reasons.viewer;
  const state = m.session?.state;
  if (!state) return reasons.no_session;
  if (state === "fault") return "Check the capture host, then use Emergency release to reset.";
  if (state === "paused") return reasonText(resumeReason(m) || "session_paused");
  if (!["idle", "stopped"].includes(state)) return reasonText("session_" + state);
  const reason = startReason(m);
  if (reason) return reasonText(reason);
  return "Ready. Start runs the host's configured session" + (m.engine ? " (engine: " + m.engine + ")." : ".");
}

function manualState(m) {
  if (!m.connected) return {code: "offline", text: "Not connected"};
  if (m.release === "failed") return {code: "release", text: "Blocked: release unconfirmed"};
  if (!m.controller) return {code: "viewer", text: "Watching only"};
  const s = m.session?.state;
  if (s === "fault") return {code: "blocked", text: "Blocked: session fault"};
  if (s && !["idle", "stopped"].includes(s)) return {code: "session", text: "Unavailable during session"};
  if (m.releasing || (m.release !== undefined && m.release !== "sent")) {
    return {code: "release", text: "Blocked: release unconfirmed"};
  }
  if (m.waiting || m.session?.pending) return {code: "pending", text: "Waiting for the host…"};
  if (m.enabling) return {code: "enabling", text: "Enabling input…"};
  if (m.active) return {code: "live", text: "Input live"};
  return {code: "paused", text: "Input paused"};
}

function manualReason(m, code) {
  if (!m.connected) return reasons.offline;
  if (code === "release") return reasons.release_blocked;
  if (!m.controller) return reasons.viewer;
  if (code === "blocked") return reasons.session_fault;
  if (code === "session") return "Stop the session first, or pause it and take manual control.";
  if (code === "pending") return reasons.pending;
  if (m.enabling) return "Waiting for the host to enable input…";
  if (m.locking) return "Waiting for pointer lock…";
  if (!m.videoReady) return reasons.no_video;
  if (m.stale) return "Video is stale.";
  if (m.blocked === "view_unavailable") return "The host sees no progress on this video stream.";
  if (m.blocked === "capture_unavailable") return "Capture is unavailable on the host.";
  return "Waiting for the host to allow manual input.";
}

function videoState(m) {
  if (!m.connected) return {code: "off", text: "No video"};
  if (!m.videoReady || !m.settled) return {code: "waiting", text: "Waiting"};
  if (m.stale) return {code: "stale", text: "Stale"};
  if (m.hostView === false || m.videoBlocked) return {code: "stalled", text: "Stalled"};
  return {code: "live", text: "Live"};
}
function controlSummary(m) {
  if (!m.connected) return "";
  if (m.release === "failed") return "Release failed";
  if (!m.controller) return "watching";
  const s = m.session?.state;
  if (s === "fault") return "Session fault";
  if (s === "starting") return "Session starting…";
  if (s === "running") return "Session running";
  if (s === "paused") return "Session paused";
  if (s === "stopping") return "Session stopping…";
  if (m.active) return "Input live";
  if (m.enabling) return "Enabling input…";
  if (m.release !== undefined && m.release !== "sent") return "Release unconfirmed";
  return "Input paused";
}
function stageNote(m) {
  if (m.link === "pairing_required") return "Pairing ended. Pair this device again.";
  if (m.link === "disconnected") return "Disconnected. Select Reconnect to continue.";
  if (m.link === "reconnecting") return "Connection lost. Reconnecting…";
  if (!m.connected) return "Connecting to the capture host…";
  if (!m.videoReady) return m.videoRetry ? "Video unavailable. Retrying…" : "Waiting for video…";
  if (!m.settled) return "";
  if (m.stale) return "Video is not updating. Input is paused.";
  if (m.hostView === false || m.videoBlocked) return "The video stream has stalled.";
  return "";
}

function guidance(m) {
  if (m.link === "pairing_required") return "Pair this device again with the code from the host operator.";
  if (!m.connected) return (m.link === "disconnected" ? "Select Reconnect." : "The app retries on its own.") +
    " Nothing is replayed after reconnecting and input stays paused.";
  if (m.release === "failed") return reasons.release_failed;
  if (m.session?.state === "fault") return faultCause(m) +
    " Check the capture host. When it is safe, use Emergency release to reset.";
  if (!m.controller) return "Another tab may have control. Reconnect when it disconnects.";
  if (m.release && m.release !== "sent") return "Waiting for the host to confirm release. Start and manual input stay blocked until it does.";
  if (["stale", "stalled"].includes(videoState(m).code)) {
    return "Video is not updating. Check the capture host and the link. Enable input again once the picture moves.";
  }
  return "No action needed.";
}

function rttLevel(ms) {
  return !Number.isFinite(ms) ? "none" : ms < 150 ? "good" : ms < 400 ? "slow" : "poor";
}
function linkHealth(samples, deadmanMs = 800) {
  if (samples.length < 3) return "unknown";
  return Math.max(...samples) - Math.min(...samples) + 100 >= .75 * deadmanMs ? "unsteady" : "steady";
}
function transitSlow(streamFps, captureFps, presetFps) {
  const expected = Math.min(presetFps, captureFps > 0 ? captureFps : presetFps);
  return streamFps > 0 && streamFps < .7 * expected;
}

function displayShortcut(event, live) {
  if (live || event.repeat || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.isComposing ||
      event.target?.closest?.("input, textarea, select, dialog, [contenteditable]")) return null;
  if (typeof event.key !== "string" || event.key.length !== 1) return null;
  return {f: "fullscreen", d: "details", h: "hud", v: "view", q: "quality", c: "chrome"}[event.key.toLowerCase()] ?? null;
}

function freezeSummary(value) {
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) freezeSummary(item);
    Object.freeze(value);
  }
  return value;
}

function workstation() {
  const surface = byId("surface");
  const guide = byId("guide");
  const sessions = "BroadcastChannel" in window ? new BroadcastChannel("adjust-session") : null;
  const arm = byId("arm");
  const retry = byId("retry");
  const keys = new Set(), buttons = new Set();
  let image = byId("screen");
  let socket = null, generation = 0, failures = 0, reconnectTimer, watchdog;
  let connected = false, controller = false, stopped = false, expired = false;
  let videoReady = false, stale = true, frameTimer, timingTimer, videoFailures = 0;
  let manual, viewId, enableTimer, typingGrant;
  let active = false, relative = false, locking = false, releaseTimer;
  let movement = null, moveTimer, lastMove = 0;
  let lastResponse = 0, lastPing = 0, started = 0;
  let session = null, commandId = 0, waiting = null, ackTimer, confirmTimer;
  let releaseStatus, hostView, streamSeen = false, decodedAt = 0, sessionSeen = false;
  let focused = false, detailsOpen = false, hasError = false, deadman = false;
  let showingHint = false;
  let quietUntil = 0, nextQuality = 0;
  let level = "none", slow = 0;
  const samples = [];
  let hostPoint = null, frameRect = null, rectAt = 0;
  const staleRect = () => { frameRect = null; };
  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(staleRect) : null;
  let link = "connecting", reconnects = 0, loaded = false, summary = null;
  let modes = null, features = [], limits = null, sequenceId = 0, sequencing = null;
  let stats = {}, pendingCommand = null;
  const subscribers = new Set();
  function notify() {
    for (const fn of subscribers) {
      try { fn(); } catch { /* Optional controls cannot block supervision. */ }
    }
  }
  const locked = () => document.pointerLockElement === surface;
  const access = () => inputPolicy(session, connected && controller, Boolean(waiting || releaseTimer), releaseStatus);
  const manualBlocked = () => !access().manual;
  const fresh = () => videoReady && !stale;
  const ready = () => fresh() && !manualBlocked() && (manual === undefined || manual?.ready === true);
  const videoBlocked = () => controller && (manual === null ||
    ["capture_unavailable", "view_unavailable"].includes(manual?.blocked_reason));
  const canSend = () => ready() && !sequencing && !typingGrant && active && document.activeElement === surface &&
    !document.hidden && (!relative || locked());

  // These nodes survive stream replacements. All writers use the same gate,
  // including transient notices, resets on disconnect and Stop confirmation.
  const shown = new Map();
  function changed(id, property, value) {
    const key = id + "\n" + property;
    if (shown.has(key) && shown.get(key) === value) return false;
    shown.set(key, value);
    return true;
  }
  function put(id, prop, value) {
    if (changed(id, prop, value)) byId(id)[prop] = value;
  }
  function mark(id, name, value) {
    if (changed(id, "data-" + name, value)) byId(id).dataset[name] = value;
  }
  function flag(id, name, on) {
    if (changed(id, "." + name, on)) byId(id).classList.toggle(name, on);
  }
  function aria(id, name, value) {
    if (changed(id, name, value)) byId(id).setAttribute(name, String(value));
  }
  function text(id, value) {
    put(id, "textContent", value);
  }
  function line(id, value) {
    text(id, value);
    put(id, "title", value);
  }
  if (window.operatorShell?.version === 1) mark("app", "shell", "desktop");

  const settled = () => streamSeen || (videoReady && performance.now() - decodedAt > 2000);
  const model = () => ({
    link, connected, controller, relative, session, waiting: waiting !== null, releasing: Boolean(releaseTimer),
    release: releaseTimer && releaseStatus !== "failed" ? "pending" : releaseStatus,
    videoReady, stale, hostView, videoBlocked: videoBlocked(), videoRetry: videoFailures > 0, settled: settled(),
    blocked: manual?.blocked_reason, active, locking, enabling: Boolean(enableTimer), engine: modes?.engine
  });

  function notice(message) {
    showingHint = false;
    line("notice", message);
  }
  function chrome(min) {
    focused = min;
    mark("app", "chrome", min ? "min" : "full");
    aria("chrome-toggle", "aria-pressed", min);
    if (min) details(false);
    staleRect();
  }
  function details(open) {
    detailsOpen = open;
    put("details", "hidden", !open);
    aria("details-toggle", "aria-expanded", open);
    staleRect();
  }
  function error(message) {
    hasError = !!message;
    if (hasError && focused) chrome(false);
    put("error", "hidden", !message);
    text("error", message);
  }
  function connection(label) {
    link = label.toLowerCase().replace(" ", "_");
    text("link", label);
    text("role", connected ? (controller ? "Controller" : "Read-only") : "Offline");
    put("retry", "hidden", connected && controller);
    text("retry", expired ? "Pair again" : connected ? "Reconnect for control" : "Reconnect");
    put("disconnect", "disabled", stopped);
    controls();
  }
  function counts() {
    text("keys", keys.size);
    text("buttons", buttons.size);
    notify();
  }

  function wan() {
    return {rtt: level, link: linkHealth(samples, summary?.deadman_ms), transit: slow >= 3 ? "slow" : "normal"};
  }
  function showDetails(m) {
    if (!detailsOpen) return;
    const {link: health, transit} = wan();
    const source = summary?.capture;
    text("d-rtt", samples.length ? stats.rtt_ms + " ms · worst " + Math.max(...samples) + " ms" : "—");
    text("d-link", health === "unsteady" ? "Unsteady. If no heartbeat reaches the host for " +
      (summary?.deadman_ms ?? 800) / 1000 + " s, the host releases input and stops a running session." :
      health === "steady" ? "Steady" : "—");
    text("d-reconnects", reconnects);
    text("d-res", videoReady ? image.naturalWidth + " × " + image.naturalHeight + " shown" +
      (source?.width ? " · source " + source.width + " × " + source.height : "") : "—");
    text("d-view", hostView === undefined ? "Not reported" : hostView ? "Yes" : "No");
    text("d-held", stats.held_keys == null ? "—" : stats.held_keys + " keys · " + stats.held_buttons + " buttons");
    const fps = presets[byId("quality").value].fps;
    text("d-hint", transit === "slow" ? "The stream delivers " + stats.stream_fps + " of " +
      Math.min(fps, stats.capture_fps || fps) + " frames per second. The link or the host encoder is the limit. Try Low or Saver." :
      level === "poor" ? "Round trip is high. Pointer and video will lag. Try Low or Saver." : "");
    text("d-guide", guidance(m));
  }
  function rtt(ms) {
    if (ms != null) {
      samples.push(ms);
      if (samples.length > 10) samples.shift();
      if (rttLevel(ms) === rttLevel(samples.at(-2))) level = rttLevel(ms);
    } else {
      samples.length = 0;
      level = "none";
    }
    text("rtt", ms == null ? "—" : ms + " ms");
    mark("rtt", "level", level);
    put("pill-link", "title", level === "poor" ? "High latency. The pointer will feel delayed. Try Low or Saver." :
      "Connection between this app and the capture host");
    showDetails(model());
  }
  function check(id, ok, yes, no) {
    mark(id, "ok", ok === null ? "na" : String(ok));
    text(id, ok ? yes : no);
  }
  function sessionControls(m, liveVideo) {
    const owner = connected && controller && session;
    const available = owner && !session.pending && !waiting && !releaseTimer;
    const start = !available || manualBlocked() || !fresh() || active || locking || Boolean(enableTimer) || hostView === false;
    const resume = !available || session.state !== "paused" || !videoReady || stale || hostView === false ||
      (releaseStatus !== undefined && releaseStatus !== "sent");
    put("session-start", "disabled", start);
    put("session-pause", "disabled", !available || session.state !== "running");
    put("session-resume", "disabled", resume);
    put("session-takeover", "disabled", !access().takeover);
    put("session-stop", "disabled", !available || !["running", "paused"].includes(session.state));
    put("session-emergency", "disabled", !owner);
    line("action-reason", actionReason(m));
    put("session-start", "title", start ? reasonText(startReason(m)) : "Start the host session");
    put("session-resume", "title", resume ? reasonText(resumeReason(m)) : reasons.session_paused);
    const busy = m.releasing ? reasons.release_pending : reasons.pending;
    put("session-pause", "title", available ? "Pause the session" : busy);
    put("session-stop", "title", available ? "Select twice within five seconds to stop" : busy);
    put("session-takeover", "title", access().takeover ? "End the paused session and release input" :
      m.release && m.release !== "sent" ? reasonText("release_" + m.release) : busy);
    check("ready-control", controller, "Controller", "Not controller");
    check("ready-video", liveVideo, "Live video", "No live video");
    check("ready-release", m.release === "sent", "Release confirmed", "Release unconfirmed");
    check("ready-engine", m.engine ? true : null, "Engine: " + m.engine, "Engine: not reported");
  }
  function controls() {
    if (videoReady && !stale && hostView !== false && !videoBlocked()) streamSeen = true;
    const m = model(), video = videoState(m), input = manualState(m), note = stageNote(m);
    const frozen = video.code === "stale" || video.code === "stalled";
    const state = session?.state || "offline";
    if (focused && (!connected || hasError || frozen || state === "fault" || m.release === "failed")) chrome(false);
    mark("app", "link", link);
    mark("app", "role", !connected ? "offline" : controller ? "controller" : "viewer");
    mark("app", "video", video.code);
    mark("app", "session", state);
    mark("app", "input", input.code);
    mark("app", "chrome", focused ? "min" : "full");
    text("video-state", video.text);
    text("control-state", controlSummary(m));
    flag("surface", "active", active);
    flag("surface", "frozen", frozen);
    text("placeholder", note);
    put("placeholder", "hidden", !note);
    put("stop", "disabled", !connected || !controller);
    mark("release-state", "release", m.release ?? "unknown");
    text("release-state", releaseLabel(m.release));
    text("input-state", input.text);
    const blocked = !ready() || locking || Boolean(enableTimer);
    const why = blocked ? manualReason(m, input.code) : "";
    put("arm", "hidden", connected && !controller);
    put("arm", "disabled", blocked);
    text("arm", active ? "Pause input" : relative ? "Lock pointer" : "Enable input");
    put("arm", "title", why || (active ? "Pause input" : "Enable keyboard and pointer control"));
    line("manual-reason", why);
    // A stream can stall or recover without a new session sequence. Keep
    // explicit notices (especially release acknowledgements) until replaced.
    if (showingHint) line("notice", sessionHint(video.code === "live"));
    put("abs", "disabled", manualBlocked());
    put("rel", "disabled", manualBlocked() || !surface.requestPointerLock);
    sessionControls(m, video.code === "live");
    showDetails(m);
    counts();
  }

  function cancelStop() {
    clearTimeout(confirmTimer);
    confirmTimer = null;
    text("session-stop", "Stop");
    flag("session-stop", "confirm", false);
  }

  function sessionHint(liveVideo) {
    if (releaseStatus === "failed") {
      // Legacy hosts have no action bar. Viewers have no manual-reason line.
      if (!session) return reasons.release_failed;
      return controller ? "" : reasons.release_blocked;
    }
    if (session?.state === "fault") return "Check the capture host before using Emergency release to reset.";
    if (session?.pending === "takeover") return "Ending the paused session. Waiting for input release…";
    if (session?.state === "stopping") return "Waiting for the session to stop and release input…";
    if (session?.state === "paused" && !session.pending) return "Take manual control ends the paused session.";
    if (session?.state === "running") return "For manual input, use Stop or Emergency release first.";
    if (session && !["idle", "stopped"].includes(session.state)) return "Stop the session to enable manual input.";
    if (deadman) return "The host released input after a gap in the control link and stopped any running session. Enable input again when the link is steady.";
    if (!liveVideo) return "Wait for live video before enabling input.";
    return "Enable input when you are ready.";
  }

  function showSession(next) {
    if (next && session && next.seq <= session.seq) return;
    cancelStop();
    session = next;
    if (next) sessionSeen = true;
    const state = next?.state || "offline";
    put("session-panel", "hidden", !sessionSeen);
    mark("session-panel", "state", state);
    mark("session-state", "state", state);
    text("session-state", state[0].toUpperCase() + state.slice(1));
    text("session-seq", next ? "#" + next.seq : "");
    line("session-error", next?.last_error ? sessionReasons[next.last_error] || "Session fault." : "");
    if (!next) line("session-note", "");
    if (controller && next && !releaseTimer) showingHint = true;
    if (manualBlocked()) clearInput();
    else controls();
  }

  function settleCommand(result) {
    pendingCommand?.(result);
    pendingCommand = null;
  }

  function command(name, resolve) {
    if (!controller || !connected || !session) return;
    if (name === "stop" && !confirmTimer) {
      text("session-stop", "Confirm stop");
      flag("session-stop", "confirm", true);
      confirmTimer = setTimeout(cancelStop, 5000);
      return;
    }
    cancelStop();
    const id = ++commandId;
    if (!send({type: "session", command: name, id})) {
      resolve?.({ok: false, reason: "offline"});
      return;
    }
    settleCommand({ok: false, reason: "superseded"});
    pendingCommand = resolve;
    clearTimeout(ackTimer);
    waiting = id;
    clearInput();
    line("session-note", sessionLabels[name] + " requested…");
    ackTimer = setTimeout(() => {
      settleCommand({ok: false, reason: "timeout"});
      lost();
      error("Session command unconfirmed. Check the capture host.");
    }, 2500);
  }

  function acknowledge(data) {
    if (data.id !== waiting) return;
    settleCommand({ok: data.ok, reason: data.reason, joined: data.joined ?? false,
      release_status: data.release_status, session: {...data.session}});
    clearTimeout(ackTimer);
    waiting = null;
    showSession(data.session);
    const label = sessionLabels[data.command];
    if (!data.ok) chrome(false);
    line("session-note", data.ok ? label + " accepted." :
      label + " rejected. " + (sessionReasons[data.reason] || "Check the session state."));
    controls();
  }

  // Never queue input for later delivery or replay it on a new socket.
  function send(message) {
    if (socket?.readyState !== WebSocket.OPEN) return false;
    try {
      if (socket.bufferedAmount > 16384 && message.type !== "release_all" &&
          message.command !== "emergency_release") {
        lost();
        return false;
      }
      socket.send(JSON.stringify(message));
      return true;
    } catch {
      lost();
      return false;
    }
  }

  function clearInput() {
    if (active || locking || enableTimer) quietUntil = performance.now() + 1000;
    hostPoint = null;
    clearTimeout(enableTimer);
    enableTimer = null;
    typingGrant?.resolve(false);
    typingGrant = null;
    if (sequencing) sequencing.cancelled = true;
    active = locking = false;
    keys.clear();
    buttons.clear();
    clearTimeout(moveTimer);
    moveTimer = movement = null;
    if (locked()) document.exitPointerLock();
    controls();
  }

  function release(force = false) {
    if (force) cancelStop();
    const needed = active || locking || enableTimer || force;
    clearInput();
    if (!needed) return;
    if (!controller || !connected) {
      notice("Input paused. This tab has no control.");
      return;
    }
    if (releaseTimer) return;
    if (!send({type: "release_all"})) {
      notice("Input paused. Host confirmation unavailable.");
      return;
    }
    notice("Release requested. Waiting for the host…");
    releaseTimer = setTimeout(() => {
      lost();
      error("Release unconfirmed. Check the connection before resuming.");
    }, 2500);
    controls();
  }

  function enable() {
    if (!ready() || enableTimer || guide.open || document.hidden) return;
    surface.focus({preventScroll: true});
    if (relative && !locked() && !typingGrant) {
      if (locking) return;
      locking = true;
      controls();
      try {
        surface.requestPointerLock()?.catch(lockFailed);
      } catch {
        lockFailed();
      }
      return;
    }
    // Retain compatibility with a manual-only host without a gate.
    if (manual === undefined) return activate();
    if (!send({type: "enable_input"})) return;
    enableTimer = setTimeout(() => {
      lost();
      error("Input enable unconfirmed. Check the connection.");
    }, 2500);
    controls();
  }

  function activate() {
    staleRect();
    deadman = false;
    active = true;
    typingGrant?.resolve(true);
    error("");
    notice("Esc releases all input. Tab returns to the controls.");
    controls();
  }

  // A deliberate "Enable and type" uses the same host grant as Enable input.
  // Suppress ordinary forwarding for its entire lifetime, including chunk gaps.
  function enableTyping() {
    if (!features.includes("key_sequence") || !ready() || manual?.ready !== true ||
        active || locking || enableTimer || sequencing || guide.open || document.hidden ||
        !document.hasFocus()) return Promise.resolve(false);
    return new Promise(resolve => {
      typingGrant = {resolve};
      enable();
      if (!enableTimer) clearInput();
    });
  }

  function lockFailed() {
    if (!locking) return;
    clearInput();
    error("Pointer lock was declined. Try again or select Absolute.");
  }
  document.addEventListener("pointerlockerror", lockFailed);
  document.addEventListener("pointerlockchange", () => {
    if (locked()) {
      if (!locking || !ready() || document.hidden || document.activeElement !== surface) {
        clearInput();
        return;
      }
      locking = false;
      enable();
    } else if (relative) {
      release();
    }
  });

  function clearVideo() {
    clearTimeout(frameTimer);
    videoReady = false;
    image.onload = image.onerror = null;
    image.hidden = true;
    image.src = "";
    image.removeAttribute("src");
    controls();
  }

  function startVideo() {
    if (!connected) return;
    release();
    streamSeen = false;
    slow = 0;
    if (hostView !== undefined) hostView = false;
    staleRect();
    clearVideo();
    // An old request's late load/error must never enable a replacement.
    const next = image.cloneNode(false);
    image.replaceWith(next);
    image = next;
    if (observer) {
      observer.disconnect();
      for (const node of [surface, image, byId("header"), byId("session-panel"), byId("error")]) observer.observe(node);
    }
    const fail = () => {
      if (image !== next || !connected) return;
      release(controller && manualBlocked());
      videoFailures++;
      clearVideo();
      if (videoFailures >= 3) {
        videoFailures = 0;
        lost();
      } else {
        frameTimer = setTimeout(startVideo, retryDelay(videoFailures));
      }
    };
    next.onerror = fail;
    next.onload = () => {
      if (image !== next || !connected || !next.naturalWidth || videoReady) return;
      clearTimeout(frameTimer);
      videoFailures = 0;
      videoReady = true;
      next.hidden = false;
      decodedAt = performance.now();
      staleRect();
      controls();
    };
    frameTimer = setTimeout(fail, 10000);
    const query = new URLSearchParams(presets[byId("quality").value]);
    if (viewId != null) query.set("view", viewId);
    next.src = "/stream.mjpg?" + query;
  }

  function setStale(old) {
    if (old === stale) return;
    stale = old;
    if (old) {
      release();
      if (settled()) error("Capture timing unavailable or at least two seconds old. Input paused.");
    } else {
      error("");
    }
    controls();
  }

  function updateStats(data) {
    const metric = (id, value, unit) => {
      text(id, Number.isFinite(value) && value >= 0
        ? (unit === "fps" ? value.toFixed(1) : Math.round(value)) + " " + unit : "—");
    };
    metric("capture", data.capture_fps ?? data.capture?.fps, "fps");
    metric("stream", data.stream_fps ?? data.stream?.fps, "fps");
    const age = "frame_age_ms" in data ? data.frame_age_ms : data.capture?.frame_age_ms;
    stats = {
      capture_fps: data.capture_fps ?? data.capture?.fps ?? null,
      stream_fps: data.stream_fps ?? data.stream?.fps ?? null,
      held_keys: data.held_keys ?? data.held?.keys ?? null,
      held_buttons: data.held_buttons ?? data.held?.mouse_buttons ?? null,
      frame_age_ms: age ?? null, rtt_ms: stats.rtt_ms ?? null
    };
    metric("age", age, "ms");
    clearTimeout(timingTimer);
    setStale(!freshAge(age));
    if (!stale) timingTimer = setTimeout(() => setStale(true), 2000 - age);
  }

  function updateManual(next) {
    if (manual === undefined) return controls();
    const wasBlocked = !manual?.ready;
    manual = next ?? null;
    if (active && (!manual || (manual.armed && !ready()))) release();
    else if ((active && !manual?.armed) || (locking && !ready())) clearInput();
    if (controller && !manualBlocked()) {
      if (videoBlocked()) {
        if (settled()) error("Video missing or stale. Input paused. Check the live view before enabling again.");
      } else if (manual.last_loss) {
        error("Video was interrupted. Verify motion and enable input again.");
      } else if (wasBlocked && manual.ready && !stale) {
        error("");
      }
    }
    controls();
  }

  function ownership(value) {
    if (focused && value !== controller) chrome(false);
    if (!value) {
      hostView = undefined;
      clearTimeout(releaseTimer);
      releaseTimer = null;
      clearInput();
    }
    controller = value;
    showingHint = value || deadman || releaseStatus === "failed";
    connection("Connected");
    if (!showingHint) notice("Another tab may have control. Reconnect when it disconnects.");
  }

  function receive(data) {
    if (data.type === "hello" && data.ok === true && typeof data.controller === "boolean") {
      if (connected || data.version !== 1) return lost();
      connected = true;
      started = performance.now();
      releaseStatus = data.release_status;
      modes = data.modes ?? null;
      features = Array.isArray(data.features) ? data.features.slice() : [];
      limits = features.includes("key_sequence") ? data.sequence ?? null : null;
      manual = data.manual;
      viewId = data.view_id;
      text("host-modes", modes
        ? "Capture " + modes.capture + " · Manual " + modes.manual + " · Engine " + modes.engine : "");
      if (!stale) error("");
      ownership(data.controller);
      if (data.session) showSession(data.session);
      startVideo();
      return;
    }
    if (data.type === "error") {
      finishSequence({ok: false, reason: data.code === "session_active" ? data.code : "rejected"});
      settleCommand({ok: false, reason: "unavailable"});
      if (data.code === "release_failed" || data.code === "unavailable") {
        releaseStatus = data.code === "release_failed" ? "failed" : "unknown";
        if (releaseStatus === "failed") showingHint = true;
        clearInput();
        error("Release unconfirmed. Check the capture host and input device.");
        return;
      }
      if (["capture_unavailable", "view_unavailable", "input_disabled"].includes(data.code)) {
        clearInput();
        error("Manual input paused. Check live video and enable input again.");
        return;
      }
      if (data.code === "session_active") {
        clearInput();
        notice("Manual input unavailable during a session.");
        return;
      }
      release();
      error("The host rejected a request. Check the connection and input settings.");
      return;
    }
    if (!connected) return;
    if (data.release_status !== undefined && releaseStatus !== data.release_status) {
      releaseStatus = data.release_status;
      if (releaseStatus === "failed") showingHint = true;
      if (releaseStatus !== "sent") clearInput();
      else controls();
    }
    switch (data.type) {
      case "sequence_ack":
      case "sequence_done":
        if (sequencing && sequencing.id === data.id && (data.type === "sequence_done" || !data.ok)) {
          finishSequence({ok: data.ok, reason: data.reason, steps_done: data.steps_done});
          if (data.type === "sequence_done" && !data.ok) {
            clearInput();
            if (["capture_unavailable", "view_unavailable"].includes(data.reason)) {
              updateManual({ready: false, armed: false, blocked_reason: data.reason, last_loss: data.reason});
            }
          }
        }
        break;
      case "state":
        if (typeof data.controller === "boolean" && data.controller !== controller) {
          ownership(data.controller);
        }
        hostView = controller && typeof data.view_ready === "boolean" ? data.view_ready : undefined;
        slow = transitSlow(data.stream_fps, data.capture_fps, presets[byId("quality").value].fps) ? slow + 1 : 0;
        updateStats(data);
        if (data.session) showSession(data.session);
        updateManual(data.manual);
        break;
      case "manual_ack":
        if (!enableTimer) break;
        updateManual(data.manual);
        if (data.ok !== true || manual?.armed !== true || !ready() || document.hidden ||
            document.activeElement !== surface || (relative && !locked() && !typingGrant)) {
          if (data.ok === false) clearInput();
          else release();
          error("Input paused. Check live video and enable input again.");
          break;
        }
        clearTimeout(enableTimer);
        enableTimer = null;
        activate();
        break;
      case "session_ack":
        acknowledge(data);
        break;
      case "pong":
        if (Number.isFinite(data.t)) {
          stats.rtt_ms = Math.max(0, Date.now() - data.t);
          rtt(stats.rtt_ms);
        }
        break;
      case "released":
        clearTimeout(releaseTimer);
        releaseTimer = null;
        releaseStatus = "sent";
        if (data.reason === "deadman") deadman = true;
        showingHint = deadman;
        clearInput();
        if (!deadman) notice("Host sent release. Check the session state.");
        break;
    }
  }

  function drop() {
    generation++;
    settleCommand({ok: false, reason: "offline"});
    finishSequence({ok: false, reason: "offline"});
    features = [];
    limits = modes = summary = null;
    stats = {};
    sequenceId = 0;
    clearInterval(watchdog);
    clearTimeout(reconnectTimer);
    clearTimeout(releaseTimer);
    clearTimeout(ackTimer);
    waiting = null;
    commandId = 0;
    releaseTimer = null;
    releaseStatus = "unknown";
    text("host-modes", "");
    hostView = undefined;
    streamSeen = false;
    slow = 0;
    const previous = socket;
    socket = null;
    connected = controller = false;
    manual = viewId = undefined;
    stale = true;
    showSession(null);
    previous?.close();
    clearInput();
    clearVideo();
    updateStats({});
    rtt(null);
  }

  function lost() {
    if (stopped) return;
    reconnects++;
    if (connected && performance.now() - started > 5000) failures = 0;
    drop();
    const delay = retryDelay(failures++);
    connection("Reconnecting");
    notice("Connection lost. Retrying in " + delay / 1000 + " s.");
    reconnectTimer = setTimeout(connect, delay);
  }

  function disconnect() {
    release(true);
    stopped = true;
    drop();
    connection("Disconnected");
    notice("Input paused. Reconnect to start a new session.");
  }

  function expire() {
    expired = true;
    disconnect();
    guide.close();
    connection("Pairing required");
    notice("The session ended.");
    error("Please pair this browser again.");
  }
  sessions?.addEventListener("message", event => {
    if (event.data === "logout") expire();
  });

  async function connect() {
    if (expired) return location.replace("/");
    release();
    drop();
    stopped = false;
    const current = generation;
    connection(failures ? "Reconnecting" : "Connecting");
    notice("Checking the connection…");
    try {
      const response = await fetch("/api/state", {
        cache: "no-store", mode: "same-origin", redirect: "error", signal: AbortSignal.timeout(6000)
      });
      if (generation !== current) return;
      if ([401, 403].includes(response.status)) return expire();
      if (!response.ok) throw Error();
      const state = await response.json();
      if (generation !== current) return;
      if (!state.ok) throw Error();
      summary = freezeSummary({
        capture: pick(state.capture, "width height fps frame_age_ms available"),
        stream: pick(state.stream, "width height fps quality"),
        connections: pick(state.connections, "viewers controllers"),
        errors: state.errors, deadman_ms: state.deadman_ms
      });
      if (!loaded && Array.isArray(state.features)) {
        loaded = true;
        for (const file of ["keys", "hud", "diag", "bridge"]) {
          const script = document.createElement("script");
          script.async = false;
          script.src = "/assets/" + file + ".js";
          document.head.append(script);
        }
      }
      updateStats(state);
      if (state.session) showSession(state.session);
      socket = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws");
      lastResponse = performance.now();
      lastPing = 0;
      socket.onopen = () => {
        if (generation === current) send({type: "hello", client: "adjust", version: 1});
      };
      socket.onmessage = event => {
        if (generation !== current) return;
        lastResponse = performance.now();
        try {
          receive(JSON.parse(event.data));
          notify();
        } catch {
          lost();
        }
      };
      socket.onclose = () => {
        if (generation === current) lost();
      };
      watchdog = setInterval(() => {
        const now = performance.now();
        if (now - lastResponse > 5000) return lost();
        if (!connected) return;
        if (!send({type: "heartbeat", t: Date.now()})) return;
        if (now - lastPing >= 1000) {
          lastPing = now;
          send({type: "ping", t: Date.now()});
        }
      }, 100);
    } catch {
      if (generation === current) lost();
    }
  }

  function toggleFocus() {
    release();
    chrome(!focused);
    controls();
  }
  function toggleDetails() {
    release();
    if (focused) chrome(false);
    details(!detailsOpen);
    controls();
  }
  function shortcut(action) {
    const mode = byId("view-mode"), hud = byId("hud-toggle");
    switch (action) {
      case "fullscreen":
        if (!document.fullscreenEnabled) return false;
        fullscreen();
        break;
      case "details": toggleDetails(); break;
      case "chrome": toggleFocus(); break;
      case "hud":
        if (!hud.onclick) return false;
        hud.click();
        break;
      case "view":
        if (!mode.onchange) return false;
        mode.value = {fit: "actual", actual: "fill", fill: "fit"}[mode.value];
        staleRect();
        mode.onchange();
        break;
      case "quality": {
        const now = performance.now();
        if (now < nextQuality || ["starting", "running", "stopping"].includes(session?.state)) return false;
        nextQuality = now + 300;
        const quality = byId("quality");
        quality.value = {saver: "low", low: "medium", medium: "sharp", sharp: "high", high: "saver"}[quality.value];
        startVideo();
        break;
      }
      default: return false;
    }
    return true;
  }

  window.addEventListener("keydown", event => {
    const now = performance.now(), quiet = now < quietUntil;
    if (quiet) quietUntil = now + 1000;
    if (event.code === "Escape" || event.key === "Escape") {
      if (!event.repeat) release(true);
      return; // Allow the browser to close the dialog or exit fullscreen/lock.
    }
    const busy = active || locking || enableTimer || typingGrant || sequencing || releaseTimer || quiet;
    if (!guide.open && !byId("paste")?.open && shortcut(displayShortcut(event, busy))) {
      event.preventDefault();
      return;
    }
    if (event.target !== surface) return;
    if (!active && event.code === "Enter" && !event.repeat) {
      event.preventDefault();
      enable();
      return;
    }
    if (!canSend() || !event.code || event.code === "Unidentified") return;
    if (browserShortcut(event)) return release();
    event.preventDefault();
    if (event.repeat || keys.has(event.code)) return;
    if (send({type: "key", action: "down", code: event.code})) {
      keys.add(event.code);
      counts();
    }
  });
  window.addEventListener("keyup", event => {
    if (!keys.delete(event.code)) return;
    event.preventDefault();
    send({type: "key", action: "up", code: event.code});
    counts();
  });

  window.addEventListener("resize", staleRect, {passive: true});
  window.addEventListener("scroll", staleRect, {passive: true});
  byId("view-mode").addEventListener("change", staleRect);

  function position(event, fresh = false) {
    const now = performance.now();
    if (fresh || !frameRect || now - rectAt > 250) {
      frameRect = image.getBoundingClientRect();
      rectAt = now;
    }
    return framePoint(frameRect, image.naturalWidth, image.naturalHeight, event, buttons.size > 0);
  }
  function flushMove(force = false) {
    clearTimeout(moveTimer);
    moveTimer = null;
    // Keep only the newest absolute point on a busy uplink. Edges and
    // relative movement never wait for the buffer to drain.
    if (!force && movement?.mode === "abs" && socket?.bufferedAmount > 2048 && canSend()) {
      moveTimer = setTimeout(flushMove, 17);
      return;
    }
    const pending = movement;
    movement = null;
    if (!pending || !canSend()) return;
    if (pending.mode === "rel" && !pending.dx && !pending.dy) return;
    lastMove = performance.now();
    if (send({type: "mouse_move", ...pending}) && pending.mode === "abs") hostPoint = pending;
  }
  window.addEventListener("mousemove", event => {
    if (!canSend()) return;
    if (relative) {
      if (!movement && !Math.round(event.movementX) && !Math.round(event.movementY)) return;
      // Sum deltas between sends. Replacing them would drop part of a turn.
      const delta = (a, b) => clamp((a ?? 0) + Math.round(b), -127, 127);
      movement = {mode: "rel", dx: delta(movement?.dx, event.movementX),
        dy: delta(movement?.dy, event.movementY)};
    } else {
      if (event.target !== surface && !buttons.size) return;
      const point = position(event);
      if (!point) return;
      if (!movement && hostPoint && point.x === hostPoint.x && point.y === hostPoint.y) return;
      movement = {mode: "abs", ...point};
    }
    moveTimer ??= setTimeout(flushMove, Math.max(0, 17 - (performance.now() - lastMove)));
  });
  const buttonNames = ["left", "middle", "right"];
  surface.addEventListener("mousedown", event => {
    const button = buttonNames[event.button];
    if (!button || !canSend() || buttons.has(button)) return;
    event.preventDefault();
    const point = relative ? {} : position(event, true);
    if (!point) return;
    flushMove(true);
    if (canSend() && send({type: "mouse_button", button, down: true, ...point})) {
      if (!relative) hostPoint = point;
      buttons.add(button);
      counts();
    }
  });
  window.addEventListener("mouseup", event => {
    const button = buttonNames[event.button];
    if (!buttons.has(button)) return;
    event.preventDefault();
    const point = relative ? {} : position(event, true);
    flushMove(true);
    if (!canSend()) return release();
    buttons.delete(button);
    if (send({type: "mouse_button", button, down: false, ...point}) && !relative) hostPoint = point;
    counts();
  });
  surface.addEventListener("contextmenu", event => event.preventDefault());
  surface.addEventListener("auxclick", event => event.preventDefault());
  surface.addEventListener("pointercancel", () => release());
  document.addEventListener("mouseleave", () => {
    if (buttons.size && !relative) release();
  });
  surface.addEventListener("wheel", event => {
    if (!canSend() || event.ctrlKey || (!relative && !position(event, true))) return;
    event.preventDefault();
    const delta = wheelNotches(event.deltaY, event.deltaMode);
    if (!delta) return;
    flushMove(true);
    if (canSend()) send({type: "wheel", delta});
  }, {passive: false});

  // A controller can stay connected while paused, but only a deliberate
  // gesture may re-enable input after any loss of focus or connectivity.
  window.addEventListener("blur", () => release(true));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) release(true);
  });
  window.addEventListener("pagehide", disconnect);
  window.addEventListener("pageshow", event => {
    if (event.persisted) location.replace("/");
  });
  surface.addEventListener("blur", () => release());
  arm.addEventListener("mousedown", event => event.preventDefault());
  arm.addEventListener("click", () => active ? release() : enable());
  byId("stop").addEventListener("mousedown", event => event.preventDefault());
  byId("stop").addEventListener("click", () => release(true));
  for (const name of Object.keys(sessionLabels)) {
    const button = byId(name === "emergency_release" ? "session-emergency" : "session-" + name);
    button.addEventListener("click", () => command(name));
  }
  byId("quality").addEventListener("change", startVideo);
  for (const mode of ["abs", "rel"]) {
    byId(mode).addEventListener("click", () => {
      release();
      relative = mode === "rel";
      aria("abs", "aria-pressed", !relative);
      aria("rel", "aria-pressed", relative);
      if (!releaseTimer) notice(byId(mode).title);
      controls();
    });
  }
  byId("chrome-toggle").addEventListener("click", toggleFocus);
  byId("details-toggle").addEventListener("click", toggleDetails);
  put("full", "disabled", !document.fullscreenEnabled);
  async function fullscreen() {
    release();
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      error("Fullscreen could not start. Check browser permissions.");
    }
  }
  byId("full").addEventListener("click", fullscreen);
  document.addEventListener("fullscreenchange", () => {
    staleRect();
    release();
    const full = Boolean(document.fullscreenElement);
    aria("full", "aria-pressed", full);
    text("full-label", full ? "Exit fullscreen" : "Fullscreen");
  });
  byId("help").addEventListener("click", () => {
    release();
    guide.showModal();
  });
  byId("close").addEventListener("click", () => guide.close());
  byId("disconnect").addEventListener("click", () => {
    disconnect();
    guide.close();
  });
  byId("reconnect").addEventListener("click", () => {
    guide.close();
    connect();
  });
  retry.addEventListener("click", connect);
  byId("logout").addEventListener("click", async () => {
    disconnect();
    const logout = byId("logout");
    logout.disabled = true;
    try {
      const response = await post("/api/logout", {});
      if (response.ok || response.status === 401) {
        sessions?.postMessage("logout");
        location.replace("/");
        return;
      }
    } catch { /* Keep the view blank even if the request fails. */ }
    byId("logout-error").textContent =
      "Disconnected. Sign-out could not be confirmed. Clear site data before leaving this browser.";
    logout.disabled = false;
  });
  const pick = (source, fields) => source
    ? Object.fromEntries(fields.split(" ").map(key => [key, source[key]])) : null;
  const permitted = () => ({
    emergency_release: !byId("session-emergency").disabled,
    pause: !byId("session-pause").disabled, takeover: !byId("session-takeover").disabled
  });

  function finishSequence(result) {
    if (!sequencing) return;
    clearTimeout(sequencing.timer);
    if (sequencing.cancelled && result.ok) result = {...result, ok: false, reason: "released"};
    sequencing.resolve(result);
    sequencing = null;
  }

  // Mirror the host's physical key table, including distinct keypad positions.
  const validCode = /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2])|(Control|Shift|Alt|Meta)(Left|Right)|Arrow(Up|Down|Left|Right)|Numpad([0-9]|Divide|Multiply|Subtract|Add|Enter|Decimal|Equal)|Enter|Escape|Backspace|Tab|Space|Minus|Equal|Backslash|Semicolon|Comma|Period|Slash|CapsLock|PrintScreen|ScrollLock|Pause|Insert|Home|PageUp|Delete|End|PageDown|NumLock|Quote|Backquote|BracketLeft|BracketRight)$/;
  function sequence(steps, options = {}) {
    const reject = reason => Promise.resolve({ok: false, reason});
    if (!features.includes("key_sequence")) return reject("unsupported");
    if (!ready() || !session || releaseStatus !== "sent" || !active || manual?.armed !== true) {
      return reject("unavailable");
    }
    if (document.hidden || !document.hasFocus() || document.activeElement !== surface) return reject("unfocused");
    if (keys.size || buttons.size) return reject("input_held");
    if (sequencing) return reject("busy");
    if (!limits || !options || typeof options !== "object" || Array.isArray(options) ||
        Object.keys(options).some(k => !["hold_ms", "gap_ms"].includes(k)) ||
        !Array.isArray(steps) || !steps.length || steps.length > limits.steps) return reject("invalid");
    const {hold_ms = limits.hold_default_ms, gap_ms = limits.gap_default_ms} = options;
    if (!(Number.isInteger(hold_ms) && hold_ms >= limits.hold_min_ms && hold_ms <= limits.hold_max_ms &&
          Number.isInteger(gap_ms) && gap_ms >= limits.gap_min_ms && gap_ms <= limits.gap_max_ms)) {
      return reject("invalid");
    }
    let duration = 0;
    for (const step of steps) {
      if (!Array.isArray(step) || !step.length || step.length > limits.keys ||
          new Set(step).size !== step.length ||
          !Array.from(step).every(k => typeof k === "string" && validCode.test(k))) return reject("invalid");
      duration += hold_ms + gap_ms + 2 * limits.stagger_ms * (step.length - 1);
    }
    if (!(duration <= limits.duration_ms)) return reject("invalid");
    const id = ++sequenceId;
    if (!send({type: "key_sequence", id, steps, hold_ms, gap_ms})) return reject("offline");
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        finishSequence({ok: false, reason: "timeout"});
        lost();
      }, 2 * duration + 2000);
      sequencing = {id, resolve, timer};
      notify();
    });
  }

  window.ConsoleCore = Object.freeze({
    version: 1,
    state: () => ({
      link, controller, session: pick(session, "state pending last_error seq updated_ms"),
      release_status: releaseStatus ?? "unknown", modes: pick(modes, "capture manual engine"),
      features: features.slice(), sequence: limits && {...limits}, manual: ready() && !enableTimer && !locking,
      input: manualBlocked() ? "off" : active ? "live" : "paused",
      video: stale || (videoReady && videoBlocked()) ? "stale" : videoReady ? "ready" : "waiting",
      frame: {width: image.naturalWidth, height: image.naturalHeight},
      stats: {...stats}, summary, reconnects, wan: wan(),
      local: {keys: keys.size, buttons: buttons.size, pointer: relative ? "rel" : "abs",
        quality: byId("quality").value, sequencing: Boolean(sequencing)}, can: permitted()
    }),
    subscribe(fn) {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
    command(name) {
      if (!connected) return Promise.resolve({ok: false, reason: "offline"});
      if (!controller) return Promise.resolve({ok: false, reason: "not_controller"});
      if (typeof name !== "string" || permitted()[name] !== true) {
        return Promise.resolve({ok: false, reason: "unavailable"});
      }
      return new Promise(resolve => command(name, resolve));
    },
    release: () => release(true), pauseInput: () => release(), enableTyping, sequence,
    setQuality(name) {
      if (!Object.hasOwn(presets, name)) return false;
      if (byId("quality").value !== name) {
        byId("quality").value = name;
        startVideo();
      }
      return true;
    },
    setPointer(mode) {
      if (!["abs", "rel"].includes(mode)) return false;
      if ((mode === "rel") !== relative) byId(mode).click();
      return true;
    }
  });
  connect();
}

if (typeof document === "undefined") {
  module.exports = {presets, retryDelay, framePoint, wheelNotches, browserShortcut, inputPolicy, releaseLabel};
} else if (byId("pair")) pairing(byId("pair"));
else if (byId("surface")) workstation();
