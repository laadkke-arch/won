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
module.exports = {monitor, validStatus};
