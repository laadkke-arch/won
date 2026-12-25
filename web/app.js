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
  hid_fault: "Input unavailable. Check the HID bridge.",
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
  let releaseStatus;
  let link = "connecting", reconnects = 0, loaded = false, summary = null;
  let modes = null, features = [], limits = null, sequenceId = 0, sequencing = null;
  let stats = {}, pendingCommand = null;
  const subscribers = new Set();
  function notify() {
    for (const fn of subscribers) {
      try { fn(); } catch { /* Optional controls cannot block supervision. */ }
    }
  }
  const sessionStop = byId("session-stop");
  const sessionNote = byId("session-note");
  const locked = () => document.pointerLockElement === surface;
  const access = () => inputPolicy(session, connected && controller, Boolean(waiting || releaseTimer), releaseStatus);
  const manualBlocked = () => !access().manual;
  const fresh = () => videoReady && !stale;
  const ready = () => fresh() && !manualBlocked() && (manual === undefined || manual?.ready === true);
  const videoBlocked = () => controller && (manual === null ||
    ["capture_unavailable", "view_unavailable"].includes(manual?.blocked_reason));
  const canSend = () => ready() && !sequencing && !typingGrant && active && document.activeElement === surface &&
    !document.hidden && (!relative || locked());

  function notice(text) {
    byId("notice").textContent = text;
  }
  function error(text) {
    byId("error").hidden = !text;
    byId("error").textContent = text;
  }
  function connection(text) {
    link = text.toLowerCase().replace(" ", "_");
    byId("link").textContent = text;
    byId("link").classList.toggle("on", connected);
    byId("role").textContent = connected ? (controller ? "Controller" : "Read-only") : "Offline";
    retry.hidden = connected && controller;
    retry.textContent = expired ? "Pair again" : "Reconnect";
    byId("disconnect").disabled = stopped;
    controls();
  }
  function counts() {
    byId("keys").textContent = keys.size;
    byId("buttons").textContent = buttons.size;
    notify();
  }
  function controls() {
    surface.classList.toggle("active", active);
    byId("stop").disabled = !connected || !controller;
    byId("release-state").textContent = releaseLabel(releaseTimer ? "pending" : releaseStatus);
    byId("input-state").textContent = manualBlocked() ? "Manual input off" :
      enableTimer ? "Enabling input…" : active ? "Input live" : "Input paused";
    byId("input-state").classList.toggle("on", active);
    arm.hidden = connected && !controller;
    arm.disabled = !ready() || locking || Boolean(enableTimer);
    arm.textContent = active ? "Pause input" : relative ? "Lock pointer" : "Enable input";
    byId("abs").disabled = manualBlocked();
    byId("rel").disabled = manualBlocked() || !surface.requestPointerLock;
    const owner = connected && controller && session;
    const available = owner && !session.pending && !waiting && !releaseTimer;
    byId("session-start").disabled = !available || manualBlocked() || !fresh() || active || locking || Boolean(enableTimer);
    byId("session-pause").disabled = !available || session.state !== "running";
    byId("session-resume").disabled = !available || session.state !== "paused" || !videoReady || stale;
    byId("session-takeover").disabled = !access().takeover;
    sessionStop.disabled = !available || !["running", "paused"].includes(session.state);
    byId("session-emergency").disabled = !owner;
    counts();
  }

  function cancelStop() {
    clearTimeout(confirmTimer);
    confirmTimer = null;
    sessionStop.textContent = "Stop";
    sessionStop.classList.remove("confirm");
  }

  function sessionHint() {
    if (session?.state === "fault") return "Check the capture host before using Emergency release to reset.";
    if (session?.pending === "takeover") return "Ending the paused session. Waiting for input release…";
    if (session?.state === "stopping") return "Waiting for the session to stop and release input…";
    if (session?.state === "paused" && !session.pending) return "Take manual control ends the paused session.";
    if (session?.state === "running") return "For manual input, use Stop or Emergency release first.";
    if (session && !["idle", "stopped"].includes(session.state)) return "Stop the session to enable manual input.";
    return "Enable input when you are ready.";
  }

  function showSession(next) {
    if (next && session && next.seq <= session.seq) return;
    cancelStop();
    session = next;
    const state = byId("session-state");
    state.dataset.state = next?.state || "";
    state.textContent = next ? next.state[0].toUpperCase() + next.state.slice(1) : "Offline";
    byId("session-seq").textContent = next ? "#" + next.seq : "";
    byId("session-error").textContent = next?.last_error
      ? sessionReasons[next.last_error] || "Session fault." : "";
    if (!next) sessionNote.textContent = "";
    if (controller && next && !releaseTimer) {
      notice(sessionHint());
    }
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
      sessionStop.textContent = "Confirm stop";
      sessionStop.classList.add("confirm");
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
    sessionNote.textContent = sessionLabels[name] + " requested…";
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
    sessionNote.textContent = data.ok ? label + " accepted." :
      label + " rejected. " + (sessionReasons[data.reason] || "Check the session state.");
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

  function clearVideo(label) {
    clearTimeout(frameTimer);
    videoReady = false;
    image.onload = image.onerror = null;
    image.hidden = true;
    image.removeAttribute("src");
    byId("placeholder").hidden = false;
    byId("placeholder").textContent = label;
    controls();
  }

  function startVideo() {
    if (!connected) return;
    release();
    clearVideo("Waiting for video…");
    // An old request's late load/error must never enable a replacement.
    const next = image.cloneNode(false);
    image.replaceWith(next);
    image = next;
    const fail = () => {
      if (image !== next || !connected) return;
      release(controller && manualBlocked());
      clearVideo("Video unavailable. Retrying…");
      if (++videoFailures >= 3) {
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
      byId("placeholder").hidden = true;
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
      error("Capture timing unavailable or at least two seconds old. Input paused.");
    } else {
      error("");
    }
    controls();
  }

  function updateStats(data) {
    const metric = (id, value, unit) => {
      byId(id).textContent = Number.isFinite(value) && value >= 0
        ? (unit === "fps" ? value.toFixed(1) : Math.round(value)) + " " + unit : "—";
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
    if (manual === undefined) return;
    const wasBlocked = !manual?.ready;
    manual = next ?? null;
    if (active && (!manual || (manual.armed && !ready()))) release();
    else if ((active && !manual?.armed) || (locking && !ready())) clearInput();
    if (controller && !manualBlocked()) {
      if (videoBlocked()) {
        error("Video missing or stale. Input paused. Check the live view before enabling again.");
      } else if (manual.last_loss) {
        error("Video was interrupted. Verify motion and enable input again.");
      } else if (wasBlocked && manual.ready && !stale) {
        error("");
      }
    }
    controls();
  }

  function ownership(value) {
    if (!value) {
      clearTimeout(releaseTimer);
      releaseTimer = null;
      clearInput();
    }
    controller = value;
    connection("Connected");
    notice(value ? sessionHint() :
      "Another tab may have control. Reconnect when it disconnects.");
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
      byId("host-modes").textContent = modes
        ? "Capture " + modes.capture + " · Manual " + modes.manual + " · Engine " + modes.engine : "";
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
        clearInput();
        error("Release unconfirmed. Check the capture host and bridge.");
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
          byId("rtt").textContent = stats.rtt_ms + " ms";
        }
        break;
      case "released":
        clearTimeout(releaseTimer);
        releaseTimer = null;
        releaseStatus = "sent";
        clearInput();
        notice("Host sent release. Check the session state.");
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
    byId("host-modes").textContent = "";
    const previous = socket;
    socket = null;
    connected = controller = false;
    manual = viewId = undefined;
    stale = true;
    showSession(null);
    previous?.close();
    clearInput();
    clearVideo("No video connection");
    updateStats({});
    byId("rtt").textContent = "—";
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
      summary = {
        capture: pick(state.capture, "width height fps frame_age_ms available"),
        stream: pick(state.stream, "width height fps quality"),
        connections: pick(state.connections, "viewers controllers"),
        errors: state.errors, deadman_ms: state.deadman_ms
      };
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

  window.addEventListener("keydown", event => {
    if (event.code === "Escape" || event.key === "Escape") {
      if (!event.repeat) release(true);
      return; // Allow the browser to close the dialog or exit fullscreen/lock.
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

  function position(event) {
    return framePoint(image.getBoundingClientRect(), image.naturalWidth, image.naturalHeight,
                      event, buttons.size > 0);
  }
  function flushMove() {
    clearTimeout(moveTimer);
    moveTimer = null;
    const pending = movement;
    movement = null;
    if (!pending || !canSend()) return;
    lastMove = performance.now();
    send({type: "mouse_move", ...pending});
  }
  window.addEventListener("mousemove", event => {
    if (!canSend()) return;
    if (relative) {
      // Sum deltas between sends. Replacing them would drop part of a turn.
      const delta = (a, b) => clamp((a ?? 0) + Math.round(b), -127, 127);
      movement = {mode: "rel", dx: delta(movement?.dx, event.movementX),
        dy: delta(movement?.dy, event.movementY)};
    } else {
      if (event.target !== surface && !buttons.size) return;
      const point = position(event);
      if (!point) return;
      movement = {mode: "abs", ...point};
    }
    moveTimer ??= setTimeout(flushMove, Math.max(0, 17 - (performance.now() - lastMove)));
  });
  const buttonNames = ["left", "middle", "right"];
  surface.addEventListener("mousedown", event => {
    const button = buttonNames[event.button];
    if (!button || !canSend() || buttons.has(button)) return;
    event.preventDefault();
    const point = relative ? {} : position(event);
    if (!point) return;
    flushMove();
    if (canSend() && send({type: "mouse_button", button, down: true, ...point})) {
      buttons.add(button);
      counts();
    }
  });
  window.addEventListener("mouseup", event => {
    const button = buttonNames[event.button];
    if (!buttons.has(button)) return;
    event.preventDefault();
    const point = relative ? {} : position(event);
    flushMove();
    if (!canSend()) return release();
    buttons.delete(button);
    send({type: "mouse_button", button, down: false, ...point});
    counts();
  });
  surface.addEventListener("contextmenu", event => event.preventDefault());
  surface.addEventListener("auxclick", event => event.preventDefault());
  surface.addEventListener("pointercancel", () => release());
  document.addEventListener("mouseleave", () => {
    if (buttons.size && !relative) release();
  });
  surface.addEventListener("wheel", event => {
    if (!canSend() || event.ctrlKey || (!relative && !position(event))) return;
    event.preventDefault();
    const delta = wheelNotches(event.deltaY, event.deltaMode);
    if (!delta) return;
    flushMove();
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
      byId("abs").setAttribute("aria-pressed", String(!relative));
      byId("rel").setAttribute("aria-pressed", String(relative));
      controls();
    });
  }
  byId("full").disabled = !document.fullscreenEnabled;
  byId("full").addEventListener("click", async () => {
    release();
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      error("Fullscreen could not start. Check browser permissions.");
    }
  });
  document.addEventListener("fullscreenchange", () => {
    release();
    const full = Boolean(document.fullscreenElement);
    byId("full").setAttribute("aria-pressed", String(full));
    byId("full").querySelector("span").textContent = full ? "Exit fullscreen" : "Fullscreen";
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
      stats: {...stats}, summary: structuredClone(summary), reconnects,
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
