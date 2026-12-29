"use strict";

const hudCopy = {
  fault: ["FAULT", "오류"], offline: ["OFFLINE", "오프라인"], stale: ["STALE VIDEO", "화면 지연"],
  hostRelease: ["Host release", "호스트 입력 해제"],
  release_unknown: ["unknown", "미확인"], release_pending: ["pending", "확인 중"],
  release_sent: ["sent", "전송 완료"], release_failed: ["failed", "실패"],
  capture_synthetic: ["synthetic", "가상 캡처"], capture_uvc: ["uvc", "UVC 캡처"], capture_local: ["local", "로컬 캡처"],
  manual_fake: ["fake", "가상 입력"], manual_physical: ["physical", "실제 입력"],
  manual_off: ["off", "수동 입력 꺼짐"], manual_local: ["local", "로컬 입력"],
  engine_fake: ["fake", "가상 엔진"], engine_local: ["local", "로컬 엔진"],
  capture: ["Capture", "캡처"], stream: ["Stream", "스트림"],
  age: ["Frame age", "프레임 지연"], rtt: ["RTT", "왕복 지연(RTT)"],
  keys: ["Keys", "누른 키"], buttons: ["Buttons", "누른 버튼"],
  unsteady: ["Link unsteady", "연결 불안정"], latency: ["High latency", "응답 지연"], slow: ["Stream slow", "스트림 지연"]
};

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
    const i18n = window.ConsoleI18n;
    const label = key => hudCopy[key]?.[i18n?.lang === "ko" ? 1 : 0] ?? "—";
    const t = word => i18n?.t(word) ?? word;
    const commands = {start: "Start", pause: "Pause", resume: "Resume", stop: "Stop",
      takeover: "Take manual control", emergency_release: "Emergency release"};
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
    const warn = get("view-warn");
    function resize() {
      const hidden = mode.value !== "fill";
      if (warn.hidden !== hidden) warn.hidden = hidden;
      const {width, height} = core.state().frame;
      const box = viewBox(mode.value, surface.clientWidth, surface.clientHeight, width, height);
      surface.classList.toggle("scaled", !!box);
      if (box) {
        surface.style.setProperty("--view-width", box.width + "px");
        surface.style.setProperty("--view-height", box.height + "px");
      }
    }
    // Keep the text nodes themselves stable while the stream is running.
    function slot(parent = hud) {
      const node = document.createTextNode("");
      parent.append(node);
      return value => {
        if (node.data !== value) node.data = value;
      };
    }
    function badge(group) {
      const el = document.createElement("b");
      hud.append(el);
      const write = slot(el);
      return value => {
        if (group === "release" && el.dataset.release !== value) el.dataset.release = value;
        write(label(group + "_" + value));
      };
    }
    const headline = slot(), releaseTitle = slot(), release = badge("release");
    hud.append("\n");
    const capture = badge("capture");
    hud.append(" ");
    const manual = badge("manual");
    hud.append(" ");
    const engine = badge("engine"), metrics = slot(), hint = slot();
    const metric = (v, unit) => Number.isFinite(v) && v >= 0
      ? (unit === "fps" ? v.toFixed(1) : Math.round(v)) + " " + unit : "—";
    function update() {
      const s = core.state();
      const frame = s.frame.width + "/" + s.frame.height;
      if (lastFrame !== frame) {
        lastFrame = frame;
        resize();
      }
      // Match the video pill during first-frame confirmation. The underlying
      // video signal remains conservative for other consumers of the bridge.
      const waiting = get("app").dataset.video === "waiting";
      if (s.link === "connected" && waiting) waitingSince ??= performance.now();
      else waitingSince = null;
      const next = alarm(waiting ? {...s, video: "waiting"} : s, performance.now() - waitingSince);
      if (next !== alert) {
        surface.classList.remove(alert);
        alert = next;
        chip.hidden = alert === "none";
        chip.textContent = alert === "none" ? "" : label(alert);
        if (!chip.hidden) {
          surface.classList.add(alert);
          tone();
        }
      }
      if (!hud.hidden) render(s);
    }
    function render(s) {
      const {modes, stats, session, wan} = s;
      const role = s.link === "connected" ? (s.controller ? "Controller" : "Read-only") : "Offline";
      let state = session?.state ?? "—", pending = session?.pending, input = s.input;
      if (i18n?.lang === "ko") {
        if (session) state = t(state[0].toUpperCase() + state.slice(1));
        if (pending) pending = t(commands[pending] ?? "—");
        input = input === "off" ? label("manual_off") : t(input === "live" ? "Input live" : "Input paused");
      }
      headline(t(role) + " · " + state + (pending ? " → " + pending : "") + " · " + input);
      releaseTitle("\n" + label("hostRelease") + " ");
      release(s.release_status);
      capture(modes?.capture);
      manual(modes?.manual);
      engine(modes?.engine);
      metrics("\n" + label("capture") + " " + metric(stats.capture_fps, "fps") +
        " · " + label("stream") + " " + metric(stats.stream_fps, "fps") +
        "\n" + label("age") + " " + metric(stats.frame_age_ms, "ms") +
        " · " + label("rtt") + " " + metric(stats.rtt_ms, "ms") +
        "\n" + label("keys") + " " + (stats.held_keys ?? "—") +
        " · " + label("buttons") + " " + (stats.held_buttons ?? "—"));
      const warnings = [wan.link === "unsteady" && label("unsteady"), wan.rtt === "poor" && label("latency"),
        wan.transit === "slow" && label("slow")].filter(Boolean);
      hint(warnings.length ? "\n" + warnings.join(" · ") : "");
    }
    toggle.onclick = () => {
      hud.hidden = !hud.hidden;
      toggle.setAttribute("aria-pressed", String(!hud.hidden));
      update();
    };
    mode.onchange = () => { core.pauseInput(); resize(); };
    get("extras").hidden = get("display-tools").hidden = false;
    if (typeof ResizeObserver === "function") new ResizeObserver(resize).observe(surface);
    else window.addEventListener("resize", resize);
    core.subscribe(update);
    // Reword the current alert without replaying its sound or changing its token.
    i18n?.subscribe(() => {
      if (alert !== "none") chip.textContent = label(alert);
      if (!hud.hidden) render(core.state());
    });
    setInterval(update, 500);
    update();
  }
  if (typeof window !== "undefined" && window.ConsoleCore) mount(window.ConsoleCore);
  return {viewBox, alarm, get alert() { return alert; }};
})();
if (typeof module === "object") module.exports = ConsoleHud;
