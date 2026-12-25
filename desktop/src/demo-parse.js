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
const events = new Set(("connection_file_ready ready stopped already_running launcher_failed audit_overflow log_dropped " +
  "pair_200 pair_400 pair_401 pair_429 logout_complete controller_acquired controller_lost " +
  "viewer_acquired viewer_lost viewer_session_rejected manual_enabled manual_video_lost sequence_aborted " +
  "host_release_pending host_release_sent host_release_failed host_release_retry_sent " +
  "capture_unavailable capture_stop_timeout capture_close_failed relay_stop_timeout control_fault release_failed close_failed " +
  "shutdown_started shutdown_complete shutdown_failed cleanup_started cleanup_complete cleanup_failed " +
  "session_idle session_running session_paused session_stopped session_unknown session_fault " +
  "session_fault_capture_unavailable session_fault_engine_exit session_fault_engine_timeout session_fault_engine_fault " +
  "session_fault_release_timeout session_fault_release_failed session_fault_hid_fault").split(" "));
for (const name of ["start", "pause", "resume", "stop", "takeover", "emergency_release"]) {
  events.add("session_" + name + "_accepted");
  events.add("session_" + name + "_rejected");
}
function event(line) {
  try {
    const data = JSON.parse(line);
    if (Object.keys(data).length === 2 && ["INFO", "WARNING", "ERROR"].includes(data.level) &&
        events.has(data.event)) return data.event;
  } catch { /* Ignore non-console output. */ }
  return null;
}
module.exports = {parse, environment, events, event};
