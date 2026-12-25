"use strict";

const {filter} = require("../../web/diag");
const {events} = require("./demo-parse");
const {choices} = require("./profiles");

function merge(snapshot, info) {
  const select = key => choices[key].includes(info.profile?.[key]) ? info.profile[key] : "other";
  const version = v => typeof v === "string" && /^[0-9.]{1,32}$/.test(v) ? v : "other";
  return {...filter(snapshot), app: {
    version: version(info.version), electron: version(process.versions.electron), chromium: version(process.versions.chrome),
    platform: process.platform, arch: process.arch, packaged: info.packaged === true, transport: select("transport"),
    quality: select("quality"), view: select("view"), status_age_ms: Number.isFinite(info.age) ? Math.round(info.age) : null,
    stops: info.stops.filter(s => ["observed", "sent", "fallback"].includes(s)).slice(-10),
    demo: info.logs.filter(e => events.has(e)).slice(-50)
  }};
}
module.exports = {merge};
