"use strict";

function parse(text) {
  const match = /^URL (http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4}))\r?\nPairing code ([A-HJ-NP-Z2-9]{12})(?:\r?\n)?$/.exec(text);
  if (!match || Number(match[2]) > 65535) throw Error("Invalid demo connection");
  return {url: match[1], code: match[3]};
}
function environment(platform = process.platform, env = process.env) {
  const windows = platform === "win32" ? {SystemRoot: env.SystemRoot, TEMP: env.TEMP, TMP: env.TMP} : {};
  return {...windows, PYTHONDONTWRITEBYTECODE: "1", OPENCV_LOG_LEVEL: "SILENT", OPENBLAS_NUM_THREADS: "1"};
}
const events = new Set(("connection_file_ready ready stopped already_running pair_200 pair_400 pair_401 pair_429 " +
  "sequence_aborted released_request released_deadman released_disconnect released_shutdown released_fault " +
  "capture_unavailable capture_stop_timeout capture_close_failed relay_stop_timeout control_fault release_failed close_failed").split(" "));
function event(line) {
  try {
    const data = JSON.parse(line);
    if (Object.keys(data).length === 2 && ["INFO", "WARNING", "ERROR"].includes(data.level) &&
        events.has(data.event)) return data.event;
  } catch { /* Ignore non-console output. */ }
  return null;
}
module.exports = {parse, environment, events, event};
