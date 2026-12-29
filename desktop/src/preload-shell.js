"use strict";

// A sandboxed preload cannot import local modules. Share this check with
// main so the live warning and the reload policy recognize the same hosts.
function temporary(value) {
  const url = URL.parse(value);
  return url?.protocol === "https:" && /(^|\.)trycloudflare\.com\.?$/i.test(url.hostname);
}

if (process.type === "renderer") {
  const {contextBridge, ipcRenderer} = require("electron");

  contextBridge.exposeInMainWorld("operator", {
    temporary,
    initialLang: process.argv.includes("--lang-ko") ? "ko" : "en",
    list: () => ipcRenderer.invoke("profiles:list"),
    save: data => ipcRenderer.invoke("profiles:save", data),
    remove: id => ipcRenderer.invoke("profiles:delete", id),
    probe: id => ipcRenderer.invoke("profiles:probe", id),
    open: profile => ipcRenderer.invoke("connect:open", profile),
    close: () => ipcRenderer.invoke("connect:close"),
    stop: () => ipcRenderer.send("stop:press"),
    window: prefs => ipcRenderer.invoke("window:set", prefs),
    export: () => ipcRenderer.invoke("diag:export"),
    demo: () => ipcRenderer.invoke("demo:start"),
    endDemo: () => ipcRenderer.invoke("demo:stop"),
    subscribe(fn) {
      for (const name of ["status:update", "stop:state", "connect:state", "demo:state"]) {
        ipcRenderer.on(name, (_event, data) => fn(name, data));
      }
    }
  });
} else module.exports = {temporary};
