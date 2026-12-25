"use strict";

const ConsoleHud = (() => {
  let alert = "none";
  function viewBox(mode, sw, sh, fw, fh) {
    if (mode === "fit" || Math.min(sw, sh, fw, fh) <= 0) return null;
    const scale = mode === "fill" ? Math.max(sw / fw, sh / fh) : Math.min(1, sw / fw, sh / fh);
    return {width: Math.round(fw * scale), height: Math.round(fh * scale)};
  }
  function alarm(state, waitingMs) {
    if (state.session?.state === "fault" || state.release_status === "failed") return "fault";
    if (state.link !== "connected") return "offline";
    if (state.video === "stale" || (state.video === "waiting" && waitingMs > 10000)) return "stale";
    return "none";
  }

  function mount(core) {
    const get = id => document.getElementById(id);
    const surface = get("surface"), hud = get("hud"), chip = get("alert-chip");
    const mode = get("view-mode"), toggle = get("hud-toggle"), sound = get("alert-sound");
    let audio, waitingSince, lastFrame;
    function tone() {
      if (!sound.checked || !audio) return;
      for (const offset of [0, .18]) {
        const start = audio.currentTime + offset;
        const oscillator = audio.createOscillator(), gain = audio.createGain();
        gain.gain.setValueAtTime(.08, start);
        gain.gain.exponentialRampToValueAtTime(.001, start + .12);
        oscillator.frequency.value = 740;
        oscillator.connect(gain).connect(audio.destination);
        oscillator.start(start);
        oscillator.stop(start + .13);
      }
    }
    document.addEventListener("click", event => {
      if (event.isTrusted && sound.checked && audio?.state !== "running") {
        audio ??= new AudioContext();
        audio.resume().catch(() => { sound.checked = false; });
      }
    });
    function resize() {
      const {width, height} = core.state().frame;
      const box = viewBox(mode.value, surface.clientWidth, surface.clientHeight, width, height);
      surface.classList.toggle("scaled", !!box);
      if (box) {
        surface.style.setProperty("--view-width", box.width + "px");
        surface.style.setProperty("--view-height", box.height + "px");
      }
    }
    function badge(value) {
      const el = document.createElement("b");
      el.textContent = value ?? "—";
      return el;
    }
    const metric = (v, unit) => Number.isFinite(v) && v >= 0
      ? (unit === "fps" ? v.toFixed(1) : Math.round(v)) + " " + unit : "—";
    function update() {
      const s = core.state(), m = s.modes, t = s.stats, session = s.session;
      const frame = s.frame.width + "/" + s.frame.height;
      if (lastFrame !== frame) {
        lastFrame = frame;
        resize();
      }
      if (s.link === "connected" && s.video === "waiting") waitingSince ??= performance.now();
      else waitingSince = null;
      const next = alarm(s, performance.now() - waitingSince);
      if (next !== alert) {
        surface.classList.remove(alert);
        alert = next;
        chip.hidden = alert === "none";
        chip.textContent = {fault: "FAULT", offline: "OFFLINE", stale: "STALE VIDEO", none: ""}[alert];
        if (!chip.hidden) {
          surface.classList.add(alert);
          tone();
        }
      }
      if (hud.hidden) return;
      const role = s.link === "connected" ? (s.controller ? "Controller" : "Read-only") : "Offline";
      const release = badge(s.release_status);
      release.dataset.release = s.release_status;
      hud.replaceChildren(role, " · ", session?.state ?? "—", session?.pending ? " → " + session.pending : "",
        " · ", s.input, "\nHost release ", release, "\n", badge(m?.capture), " ", badge(m?.manual), " ",
        badge(m?.engine), "\nCapture ", metric(t.capture_fps, "fps"), " · Stream ", metric(t.stream_fps, "fps"),
        "\nFrame age ", metric(t.frame_age_ms, "ms"), " · RTT ", metric(t.rtt_ms, "ms"),
        "\nKeys ", String(t.held_keys ?? "—"), " · Buttons ", String(t.held_buttons ?? "—"));
    }
    toggle.onclick = () => {
      hud.hidden = !hud.hidden;
      toggle.setAttribute("aria-pressed", String(!hud.hidden));
      update();
    };
    mode.onchange = () => { core.pauseInput(); resize(); };
    get("extras").hidden = get("display-tools").hidden = false;
    new ResizeObserver(resize).observe(surface);
    core.subscribe(update);
    setInterval(update, 500);
    update();
  }
  if (typeof window !== "undefined" && window.ConsoleCore) mount(window.ConsoleCore);
  return {viewBox, alarm, get alert() { return alert; }};
})();
if (typeof module === "object") module.exports = ConsoleHud;
