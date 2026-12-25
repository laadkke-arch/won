"use strict";

const path = require("node:path");

function required(packaged) {
  return {contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false, sandbox: true, webSecurity: true,
    allowRunningInsecureContent: false, webviewTag: false, experimentalFeatures: false,
    navigateOnDragDrop: false, spellcheck: false, devTools: !packaged};
}
function preferences(kind, session, packaged) {
  return {...required(packaged), session, backgroundThrottling: false,
    preload: path.join(__dirname, "preload-" + kind + ".js")};
}
function verified(prefs, packaged, requested) {
  if (prefs === null) return !packaged;
  // Electron 45 omits these three options from getLastWebPreferences.
  const omitted = ["navigateOnDragDrop", "spellcheck", "devTools"];
  return !!prefs && !!requested && Object.entries(required(packaged)).every(([key, value]) =>
    requested[key] === value && (prefs[key] === value || (omitted.includes(key) && !(key in prefs))));
}
function same(url, origin) {
  try {
    const u = new URL(url);
    if (u.username || u.password) return false;
    return origin === "app://shell" ? u.protocol === "app:" && u.host === "shell" :
      ["http:", "https:"].includes(u.protocol) && u.origin === origin;
  } catch { return false; }
}
function allowed(url, origin, packaged) {
  if (same(url, origin)) return true;
  if (origin === "app://shell") return false;
  if (!packaged && url.startsWith("devtools:")) return true;
  return url.startsWith("data:") || (/^wss?:/.test(url) && same(url.replace(/^ws/, "http"), origin));
}
function guard(wc, origin, packaged) {
  const ses = wc.session;
  ses.setSpellCheckerEnabled(false);
  ses.webRequest.onBeforeRequest((details, callback) => {
    callback({cancel: !allowed(details.url, origin, packaged)});
  });
  for (const name of ["will-navigate", "will-frame-navigate", "will-redirect"]) {
    wc.on(name, (event, url) => {
      if (!same(event.url ?? url, origin)) event.preventDefault();
    });
  }
  wc.on("will-attach-webview", event => event.preventDefault());
  wc.setWindowOpenHandler(() => ({action: "deny"}));
  ses.on("will-download", event => event.preventDefault());
  const grants = (sender, permission, url, details) => origin !== "app://shell" && sender === wc &&
    details?.isMainFrame === true && same(url, origin) && same(wc.getURL(), origin) &&
    ["pointerLock", "fullscreen"].includes(permission);
  ses.setPermissionCheckHandler(grants);
  ses.setPermissionRequestHandler((sender, permission, answer, details) =>
    answer(grants(sender, permission, details.requestingUrl, details)));
  ses.setDevicePermissionHandler(() => false);
  ses.setDisplayMediaRequestHandler((_request, answer) => answer({}));
}
function sender(event, wc, origin) {
  return !!wc && !wc.isDestroyed() && event.sender === wc && event.senderFrame === wc.mainFrame &&
    same(event.senderFrame.url, origin);
}
module.exports = {preferences, required, verified, same, allowed, guard, sender};
