"use strict";

const ConsoleKeys = (() => {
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
    if (chars.length > 1024) throw new RangeError("Maximum length is 1024 characters.");
    return chars.map((c, index) => {
      if (!layout.has(c)) throw new RangeError("Unsupported character at position " + (index + 1) + ".");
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
      if (cost > limits.duration_ms || !limits.steps) throw new RangeError("Unsupported host limits.");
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
    const reasons = {
      input_held: "Release held input.", busy: "Another sequence is running.", timeout: "Timed out.",
      input: "Interrupted.", released: "Cancelled.", offline: "Offline.", unfocused: "Window inactive.",
      capture_unavailable: "Capture lost.", view_unavailable: "Video interrupted.",
      session_active: "Session active.", rejected: "Request rejected.", invalid: "Invalid keys.",
      unsupported: "Unsupported by host.", unavailable: "Manual input unavailable."
    };
    let typing = false, tooLong = false;
    for (const [label, step, title] of combos) {
      const button = document.createElement("button");
      button.textContent = label;
      button.title = title || label;
      button.onmousedown = event => event.preventDefault();
      button.onclick = async () => {
        const result = await core.sequence([step], {hold_ms: 50});
        status.textContent = result.ok ? "Sent " + label : "Not sent: " + (reasons[result.reason] || "Stopped.");
      };
      bar.append(button);
    }

    function update() {
      const state = core.state();
      const visible = state.controller && state.features.includes("key_sequence") && !!state.sequence;
      bar.hidden = open.hidden = !visible;
      if (visible) get("extras").hidden = false;
      const {keys, buttons, sequencing} = state.local;
      open.disabled = !state.manual || sequencing || typing;
      for (const button of bar.children) {
        button.disabled = open.disabled || state.input !== "live" || !!keys || !!buttons;
      }
      cancel.hidden = !typing;
      if (dialog.open) {
        if (!visible || !["idle", "stopped"].includes(state.session?.state)) dialog.close();
        else send.disabled = open.disabled || !text.value || preview.classList.contains("invalid");
      }
    }
    function check() {
      try {
        if (tooLong) throw new RangeError("Maximum length is 1024 characters.");
        const steps = textToSteps(text.value);
        const lines = steps.length ? text.value.split("\n").length : 0;
        preview.textContent = steps.length + " characters · " + lines + " lines · about " +
          (duration(steps) / 1000).toFixed(1) + " s";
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
      status.textContent = "Waiting for the host to enable typing…";
      if (await core.enableTyping()) {
        try {
          for (const run of runs) {
            const state = core.state();
            if (!state.manual || state.input !== "live") break;
            status.textContent = "Typing " + done + " / " + steps.length;
            const result = await core.sequence(run);
            done += result.steps_done || 0;
            if (!result.ok) break;
          }
        } finally {
          core.pauseInput();
        }
      }
      typing = false;
      status.textContent = done === steps.length ? "Typed " + done + " characters" :
        "Stopped after " + done + " of " + steps.length + " characters";
      update();
    };
    core.subscribe(update);
    update();
  }
  if (typeof window !== "undefined" && window.ConsoleCore) mount(window.ConsoleCore);
  return {combos, textToSteps, duration, chunks};
})();
if (typeof module === "object") module.exports = ConsoleKeys;
