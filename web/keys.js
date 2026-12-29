"use strict";

const keyCopy = {
  limit: ["Maximum length is 1024 characters.", "최대 1024자까지 입력할 수 있습니다."],
  character: ["Unsupported character at position {0}.", "{0}번째 문자는 미국식 키보드로 입력할 수 없습니다."],
  host: ["Unsupported host limits.", "호스트의 입력 제한을 지원하지 않습니다."],
  combo: ["{0}", "{0} 보내기"],
  sent: ["Sent {0}", "{0} 전송 완료"],
  failed: ["Not sent: {0}", "전송 실패 · {0}"],
  preview: ["{0} characters · {1} lines · about {2} s", "{0}자 · {1}줄 · 약 {2}초"],
  waiting: ["Waiting for the host to enable typing…", "호스트에서 입력을 허용할 때까지 기다리는 중…"],
  typing: ["Typing {0} / {1}", "입력 중 · {0} / {1}자"],
  typed: ["Typed {0} characters", "{0}자 입력 완료"],
  stopped: ["Stopped after {0} of {1} characters", "총 {1}자 중 {0}자 입력 후 중지"]
};
const keyReasons = {
  input_held: ["Release held input.", "누르고 있는 키와 버튼을 놓으세요."],
  busy: ["Another sequence is running.", "다른 키 입력이 진행 중입니다."],
  timeout: ["Timed out.", "응답 시간이 초과되었습니다."],
  input: ["Interrupted.", "다른 입력으로 중단되었습니다."],
  released: ["Cancelled.", "취소되었습니다."],
  offline: ["Offline.", "연결이 끊겼습니다."],
  unfocused: ["Window inactive.", "창이 비활성 상태입니다."],
  capture_unavailable: ["Capture lost.", "화면 캡처가 중단되었습니다."],
  view_unavailable: ["Video interrupted.", "영상이 끊겼습니다."],
  session_active: ["Session active.", "세션이 진행 중입니다."],
  rejected: ["Request rejected.", "호스트에서 요청을 거부했습니다."],
  invalid: ["Invalid keys.", "잘못된 키 조합입니다."],
  unsupported: ["Unsupported by host.", "호스트에서 지원하지 않습니다."],
  unavailable: ["Manual input unavailable.", "수동 입력을 사용할 수 없습니다."],
  stopped: ["Stopped.", "중지되었습니다."]
};

const ConsoleKeys = (() => {
  function format(copy, ...args) {
    const lang = typeof window !== "undefined" && window.ConsoleI18n?.lang === "ko" ? 1 : 0;
    return copy[lang].replace(/\{(\d+)\}/g, (_, i) => Array.isArray(args[i]) ? args[i][lang] : args[i]);
  }
  const combos = [
    ["Ctrl+Alt+Del", ["ControlLeft", "AltLeft", "Delete"]],
    ["Alt+Tab", ["AltLeft", "Tab"]], ["Win", ["MetaLeft"], "Win / Meta"],
    ["Ctrl+Shift+Esc", ["ControlLeft", "ShiftLeft", "Escape"]],
    ["PrtSc", ["PrintScreen"], "PrintScreen"], ["Esc", ["Escape"]]
  ];
  const layout = new Map([[" ", ["Space"]], ["\n", ["Enter"]], ["\t", ["Tab"]]]);
  function pair(plain, shifted, code) {
    layout.set(plain, [code]);
    layout.set(shifted, ["ShiftLeft", code]);
  }
  for (const c of "abcdefghijklmnopqrstuvwxyz") pair(c, c.toUpperCase(), "Key" + c.toUpperCase());
  for (const c of "0123456789") pair(c, ")!@#$%^&*("[c], "Digit" + c);
  for (const [symbols, code] of [
    ["\x60~", "Backquote"], ["-_", "Minus"], ["=+", "Equal"], ["[{", "BracketLeft"],
    ["]}", "BracketRight"], ["\\|", "Backslash"], [";:", "Semicolon"], ["'\"", "Quote"],
    [",<", "Comma"], [".>", "Period"], ["/?", "Slash"]
  ]) pair(symbols[0], symbols[1], code);

  function textToSteps(text) {
    const chars = Array.from(text.replace(/\r\n?/g, "\n"));
    if (chars.length > 1024) throw new RangeError(format(keyCopy.limit));
    return chars.map((c, index) => {
      if (!layout.has(c)) throw new RangeError(format(keyCopy.character, index + 1));
      return layout.get(c).slice();
    });
  }

  function duration(steps, hold = 30, gap = 16, stagger = 8) {
    return steps.reduce((sum, step) => sum + hold + gap + 2 * stagger * (step.length - 1), 0);
  }

  function chunks(steps, limits) {
    const result = [];
    let run = [], ms = 0;
    for (const step of steps) {
      const cost = duration([step], limits.hold_default_ms, limits.gap_default_ms, limits.stagger_ms);
      if (cost > limits.duration_ms || !limits.steps) throw new RangeError(format(keyCopy.host));
      if (run.length >= limits.steps || ms + cost > limits.duration_ms) {
        result.push(run);
        run = [];
        ms = 0;
      }
      run.push(step);
      ms += cost;
    }
    if (run.length) result.push(run);
    return result;
  }

  function mount(core) {
    const get = id => document.getElementById(id);
    const bar = get("combo-bar"), status = get("extras-status"), open = get("paste-open");
    const dialog = get("paste"), text = get("paste-text"), preview = get("paste-preview");
    const send = get("paste-send"), cancel = get("paste-cancel");
    // Retain only a label and counts or key names, never the text to type.
    let message, typing = false, tooLong = false;
    function report(...args) {
      message = args;
      status.textContent = format(...message);
    }
    for (const [label, step] of combos) {
      const button = document.createElement("button");
      button.textContent = label;
      button.onmousedown = event => event.preventDefault();
      button.onclick = async () => {
        const result = await core.sequence([step], {hold_ms: 50});
        if (result.ok) report(keyCopy.sent, label);
        else report(keyCopy.failed, Object.hasOwn(keyReasons, result.reason) ? keyReasons[result.reason] : keyReasons.stopped);
      };
      bar.append(button);
    }

    function update() {
      const state = core.state();
      const visible = state.controller && state.features.includes("key_sequence") && !!state.sequence;
      if (bar.hidden !== !visible) bar.hidden = !visible;
      if (open.hidden !== !visible) open.hidden = !visible;
      if (visible && get("extras").hidden) get("extras").hidden = false;
      const {keys, buttons, sequencing} = state.local;
      const disabled = !state.manual || sequencing || typing;
      if (open.disabled !== disabled) open.disabled = disabled;
      const disableCombos = disabled || state.input !== "live" || !!keys || !!buttons;
      for (const button of bar.children) {
        if (button.disabled !== disableCombos) button.disabled = disableCombos;
      }
      if (cancel.hidden !== !typing) cancel.hidden = !typing;
      if (dialog.open) {
        if (!visible || !["idle", "stopped"].includes(state.session?.state)) dialog.close();
        else {
          const blocked = disabled || !text.value || preview.classList.contains("invalid");
          if (send.disabled !== blocked) send.disabled = blocked;
        }
      }
    }
    function check() {
      try {
        if (tooLong) throw new RangeError(format(keyCopy.limit));
        const steps = textToSteps(text.value);
        const lines = steps.length ? text.value.split("\n").length : 0;
        preview.textContent = format(keyCopy.preview, steps.length, lines, (duration(steps) / 1000).toFixed(1));
        preview.classList.remove("invalid");
      } catch (error) {
        preview.textContent = error.message;
        preview.classList.add("invalid");
      }
      update();
    }
    text.onbeforeinput = event => {
      // Prevent the native length cap from silently truncating a long insertion.
      if (event.data && text.value.length - (text.selectionEnd - text.selectionStart) +
          event.data.replace(/\r\n?/g, "\n").length > 1024) {
        event.preventDefault();
        tooLong = true;
        check();
      }
    };
    text.oninput = () => { tooLong = false; check(); };
    function clear() {
      text.value = "";
      tooLong = false;
      preview.textContent = "";
      send.disabled = true;
    }
    open.onmousedown = event => event.preventDefault();
    open.onclick = () => {
      core.pauseInput();
      dialog.hidden = false;
      dialog.showModal();
      check();
    };
    get("paste-close").onclick = () => dialog.close();
    dialog.onclose = clear;
    window.addEventListener("pagehide", clear);
    cancel.onmousedown = event => event.preventDefault();
    cancel.onclick = core.release;
    send.onclick = async () => {
      if (send.disabled) return;
      const steps = textToSteps(text.value);
      const runs = chunks(steps, core.state().sequence);
      clear();
      dialog.close();
      typing = true;
      update();
      let done = 0;
      report(keyCopy.waiting);
      if (await core.enableTyping()) {
        try {
          for (const run of runs) {
            const state = core.state();
            if (!state.manual || state.input !== "live") break;
            report(keyCopy.typing, done, steps.length);
            const result = await core.sequence(run);
            done += result.steps_done || 0;
            if (!result.ok) break;
          }
        } finally {
          core.pauseInput();
        }
      }
      typing = false;
      if (done === steps.length) report(keyCopy.typed, done);
      else report(keyCopy.stopped, done, steps.length);
      update();
    };
    function translate() {
      combos.forEach(([label, , title], i) => {
        bar.children[i].title = format(keyCopy.combo, title || label);
      });
      if (message) status.textContent = format(...message);
      if (dialog.open) check();
    }
    window.ConsoleI18n?.subscribe(translate);
    translate();
    core.subscribe(update);
    update();
  }
  if (typeof window !== "undefined" && window.ConsoleCore) mount(window.ConsoleCore);
  return {combos, textToSteps, duration, chunks};
})();
if (typeof module === "object") module.exports = ConsoleKeys;
