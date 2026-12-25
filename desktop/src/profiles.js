"use strict";

const {randomBytes} = require("node:crypto");

const choices = {
  transport: ["other", "local", "lan_https", "tailscale"],
  quality: ["medium", "low", "high", "saver", "sharp"],
  view: ["fit", "actual", "fill"], pointer: ["abs", "rel"], lock_action: ["pause", "stop", "disconnect"]
};
const fields = ["id", "nickname", "url", ...Object.keys(choices), "hud", "sound"];
const validId = id => typeof id === "string" && /^[a-f0-9]{16}$/.test(id);
const temporary = url => /(^|\.)trycloudflare\.com\.?$/i.test(new URL(url).hostname);

function origin(value, once = false) {
  if (typeof value !== "string" || value.length > 2048 ||
      !/^https?:\/\/[^/\\@?#\s\x00-\x1f\x7f]+\/?$/i.test(value)) throw Error("Invalid origin");
  const url = new URL(value);
  if (!url.hostname || value.endsWith(":") || value.endsWith(":/")) throw Error("Invalid origin");
  if (url.protocol === "http:" && !/^http:\/\/(?:127\.0\.0\.1|\[::1\]|localhost)(?::[0-9]+)?\/?$/i.test(value)) {
    throw Error("Use HTTPS for remote hosts");
  }
  if (!once && temporary(url)) throw Error("Temporary tunnel addresses are not saved.");
  return url.origin;
}

function normalize(input, once = false) {
  const {id = randomBytes(8).toString("hex"), nickname, hud = false, sound = false} = input;
  if (!validId(id) || typeof nickname !== "string" || !nickname.trim() || [...nickname].length > 40 ||
      /[\x00-\x1f\x7f-\x9f]/.test(nickname) || typeof hud !== "boolean" || typeof sound !== "boolean") {
    throw Error("Invalid profile");
  }
  const result = {id, nickname: nickname.trim(), url: origin(input.url, once), hud, sound};
  for (const [field, values] of Object.entries(choices)) {
    const value = input[field] === undefined ? values[0] : input[field];
    if (!values.includes(value)) throw Error("Invalid preference");
    result[field] = value;
  }
  return result;
}

function document(data) {
  if (data.schema !== 1 || !Array.isArray(data.profiles) || data.profiles.length > 32) throw Error("Invalid profiles");
  const profiles = data.profiles.map(p => normalize(p));
  const ids = new Set(profiles.map(p => p.id));
  if (ids.size !== profiles.length) throw Error("Duplicate profile");
  return {schema: 1, last: ids.has(data.last) ? data.last : null, profiles};
}

module.exports = {validId, normalize, document, origin, temporary, fields, choices};
