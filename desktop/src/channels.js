"use strict";

const {fields, validStatus, validReply, validCommand} = require("./preload-console");
const profiles = require("./profiles");
const none = value => value === undefined;
const id = value => profiles.validId(value);
const bool = value => typeof value === "boolean";
const text = value => typeof value === "string" && value.length <= 256;
function profile(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      !Object.keys(input).every(k => profiles.fields.includes(k))) return false;
  try { profiles.normalize(input, true); return true; } catch { return false; }
}
function connection(input) {
  if (id(input)) return true;
  if (!fields(input, "url")) return false;
  try { profiles.origin(input.url, true); return true; } catch { return false; }
}
const table = {
  "profiles:list": ["shell", "request", none], "profiles:save": ["shell", "request", profile],
  "profiles:delete": ["shell", "request", id], "profiles:probe": ["shell", "request", id],
  "connect:open": ["shell", "request", connection], "connect:close": ["shell", "request", none],
  "stop:press": ["shell", "send", none],
  "window:set": ["shell", "request", v => ((fields(v, "fullscreen") || fields(v, "compact") ||
    fields(v, "fullscreen compact")) && Object.values(v).every(bool)) ||
    (fields(v, "lang") && (v.lang === "ko" || v.lang === "en"))],
  "diag:export": ["shell", "request", none], "demo:start": ["shell", "request", none],
  "demo:stop": ["shell", "request", none], "demo:code": ["console", "request", none],
  "console:status": ["console", "send", validStatus], "console:reply": ["console", "send", validReply],
  "console:command": ["main", "send", validCommand],
  "status:update": ["main", "send", v => fields(v, "status label locked shortcut legacy") &&
    (v.status === null || validStatus(v.status)) && text(v.label) && [v.locked, v.shortcut, v.legacy].every(bool)],
  "stop:state": ["main", "send", v => fields(v, "enabled label title detail notice") && bool(v.enabled) &&
    [v.label, v.title, v.detail, v.notice].every(text)],
  "connect:state": ["main", "send", v => fields(v, "open compact fullscreen retry") && Object.values(v).every(bool)],
  "demo:state": ["main", "send", v => fields(v, "available running message") &&
    bool(v.available) && bool(v.running) && text(v.message)]
};

function register(ipcMain, sender, handlers) {
  for (const [name, [source, kind, valid]] of Object.entries(table)) {
    if (source === "main") continue;
    const check = (event, args) => sender(event, source) && args.length <= 1 && valid(args[0]);
    if (kind === "request") {
      ipcMain.handle(name, async (event, ...args) => {
        try {
          if (check(event, args)) return await handlers[name](args[0], event.sender);
        } catch { /* Never expose internal errors or data to a renderer. */ }
        throw Error("Request unavailable");
      });
    } else {
      ipcMain.on(name, (event, ...args) => {
        if (check(event, args)) handlers[name](args[0]);
      });
    }
  }
}
function send(wc, name, data) {
  const channel = table[name];
  if (wc && !wc.isDestroyed() && channel?.[0] === "main" && channel[2](data)) wc.send(name, data);
}
module.exports = {table, register, send};
