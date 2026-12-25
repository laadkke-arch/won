"use strict";

const viewer = "This app is not in control";
const fallback = "Console view closed. Host release NOT confirmed. Check the capture host.";
const detail = "The capture host reported sending a neutral HID report. This app cannot observe the source display.";
function button(view, status, waiting) {
  if (!view) return {enabled: false, label: "Not connected"};
  if (waiting) return {enabled: true, label: "Stopping…"};
  if (!status) return {enabled: true, label: "Close console view"};
  return status.controller ? {enabled: true, label: "STOP"} : {enabled: false, label: viewer};
}
function result(reply, elapsed, observed = false) {
  if (elapsed >= 1000 || reply?.ok !== true || reply.release_status !== "sent") {
    return {outcome: "fallback", title: fallback};
  }
  return {outcome: observed ? "observed" : "sent",
    title: observed ? "Host state after STOP: release sent (observed, not acknowledged)" : "Host release sent",
    detail, session: reply.session};
}
function engine(session) {
  if (session?.state === "stopped") return "Engine stopped";
  if (session?.state === "fault") return "Engine stop NOT confirmed · " + (session.last_error || "fault");
  return "Engine stop pending…";
}
module.exports = {button, result, engine, viewer, fallback};
