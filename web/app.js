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
  high:   {width: 1920, fps: 25, quality: 85}
};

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
  let videoReady = false, stale = false, frameTimer, videoFailures = 0;
  let active = false, relative = false, locking = false, releaseTimer;
  let movement = null, moveTimer, lastMove = 0;
  let lastResponse = 0, lastPing = 0, started = 0;
  const locked = () => document.pointerLockElement === surface;
  const ready = () => connected && controller && videoReady && !stale;
  const canSend = () => ready() && active && document.activeElement === surface &&
    !document.hidden && (!relative || locked());

  function notice(text) {
    byId("notice").textContent = text;
  }
  function error(text) {
    byId("error").hidden = !text;
    byId("error").textContent = text;
  }
  function connection(text) {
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
  }
  function controls() {
    surface.classList.toggle("active", active);
    byId("input-state").textContent = active ? "Input live" : "Input paused";
    byId("input-state").classList.toggle("on", active);
    arm.hidden = connected && !controller;
    arm.disabled = !ready() || locking || Boolean(releaseTimer);
    arm.textContent = active ? "Pause input" : relative ? "Lock pointer" : "Enable input";
    counts();
  }

  // Never queue input for later delivery or replay it on a new socket.
  function send(message) {
    if (socket?.readyState !== WebSocket.OPEN) return false;
    try {
      if (socket.bufferedAmount > 16384 && message.type !== "release_all") {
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
    active = locking = false;
    keys.clear();
    buttons.clear();
    clearTimeout(moveTimer);
    moveTimer = movement = null;
    if (locked()) document.exitPointerLock();
    controls();
  }

  function release(force = false) {
    const needed = active || locking || force;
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
    if (!ready() || releaseTimer || guide.open || document.hidden) return;
    surface.focus({preventScroll: true});
    if (relative && !locked()) {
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
    active = true;
    error("");
    notice("Esc releases all input. Tab returns to the controls.");
    controls();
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
      release();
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
    next.src = "/stream.mjpg?" + new URLSearchParams(presets[byId("quality").value]);
  }

  function updateStats(data) {
    const metric = (id, value, unit) => {
      byId(id).textContent = Number.isFinite(value) && value >= 0
        ? (unit === "fps" ? value.toFixed(1) : Math.round(value)) + " " + unit : "—";
    };
    metric("capture", data.capture_fps ?? data.capture?.fps, "fps");
    metric("stream", data.stream_fps ?? data.stream?.fps, "fps");
    const age = "frame_age_ms" in data ? data.frame_age_ms : data.capture?.frame_age_ms;
    metric("age", age, "ms");
    const old = age !== undefined && (!Number.isFinite(age) || age < 0 || age > 2000);
    if (old !== stale) {
      stale = old;
      if (old) {
        release();
        error("Capture timing unavailable or more than two seconds old. Input paused.");
      } else {
        error("");
      }
      controls();
    }
  }

  function ownership(value) {
    if (!value) {
      clearTimeout(releaseTimer);
      releaseTimer = null;
      clearInput();
    }
    controller = value;
    connection("Connected");
    notice(value ? "Enable input when you are ready." :
      "Another tab may have control. Reconnect when it disconnects.");
  }

  function receive(data) {
    if (data.type === "hello" && data.ok === true && typeof data.controller === "boolean") {
      if (connected || data.version !== 1) return lost();
      connected = true;
      started = performance.now();
      if (!stale) error("");
      ownership(data.controller);
      startVideo();
      return;
    }
    if (data.type === "error") {
      release();
      error("The host rejected a request. Check the connection and input settings.");
      return;
    }
    if (!connected) return;
    switch (data.type) {
      case "state":
        if (typeof data.controller === "boolean" && data.controller !== controller) {
          ownership(data.controller);
        }
        updateStats(data);
        break;
      case "pong":
        if (Number.isFinite(data.t)) {
          byId("rtt").textContent = Math.max(0, Date.now() - data.t) + " ms";
        }
        break;
      case "released":
        clearTimeout(releaseTimer);
        releaseTimer = null;
        clearInput();
        notice("All inputs released.");
        break;
    }
  }

  function drop() {
    generation++;
    clearInterval(watchdog);
    clearTimeout(reconnectTimer);
    clearTimeout(releaseTimer);
    releaseTimer = null;
    const previous = socket;
    socket = null;
    connected = controller = stale = false;
    previous?.close();
    clearInput();
    clearVideo("No video connection");
    updateStats({});
    byId("rtt").textContent = "—";
  }

  function lost() {
    if (stopped) return;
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
      updateStats(state);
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
  byId("rel").disabled = !surface.requestPointerLock;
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
  connect();
}

if (typeof document === "undefined") {
  module.exports = {presets, retryDelay, framePoint, wheelNotches, browserShortcut};
} else if (byId("pair")) pairing(byId("pair"));
else if (byId("surface")) workstation();
