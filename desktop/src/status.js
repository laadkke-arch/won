"use strict";

const {validStatus} = require("./preload-console");

function monitor(now = () => performance.now()) {
  let status = null, arrival = now();
  return {
    update(value) {
      if (!validStatus(value)) return false;
      status = value;
      arrival = now();
      return true;
    },
    read() {
      const age = now() - arrival;
      return {age, status: age < 3000 ? status : null, leaveFullscreen: age >= 3000};
    }
  };
}

// Keep every field the strip reads, but ignore changing metrics and publish IDs.
function statusKey({label, locked, shortcut, legacy, status: s}) {
  return JSON.stringify([label, locked, shortcut, legacy, s?.link, s?.controller, s?.session?.state,
    s?.session?.pending, s?.release_status, s?.input, s?.video, s?.alert]);
}
function changed(last, name, data, lang = "en") {
  const key = lang + (name === "status:update" ? statusKey(data) : JSON.stringify(data));
  if (last.get(name) === key) return false;
  last.set(name, key);
  return true;
}
const canReveal = (open, fullscreen) => open && fullscreen;
module.exports = {monitor, validStatus, statusKey, changed, canReveal};
