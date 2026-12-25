"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {spawn} = require("node:child_process");
const {createInterface} = require("node:readline");
const {parse, environment, event} = require("./demo-parse");
const root = path.resolve(__dirname, "../..");
const python = path.join(root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const available = () => fs.existsSync(path.join(root, "server/__main__.py")) && fs.existsSync(python);

function launch(onExit) {
  if (!available()) throw Error("Demo unavailable");
  const child = spawn(python, ["-B", "-m", "server", "start", "--host", "127.0.0.1", "--port", "0",
    "--fake-capture", "--fake-hid", "--lifeline-stdin"], {cwd: root, env: environment(),
    // Keep the Windows launcher outside the parent's kill-on-close job.
    // The pipe must reach EOF while Python can still run its cleanup.
    detached: process.platform === "win32",
    stdio: ["pipe", "ignore", "pipe"], windowsHide: true});
  const logs = [];
  let view, code, url, closing;
  const closed = new Promise(resolve => child.once("close", resolve));
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Demo startup timed out")), 15000);
    child.on("error", () => reject(Error("Demo failed")));
    child.stdin.on("error", () => {});
    closed.then(() => {
      clearTimeout(timer);
      view = code = null;
      reject(Error("Demo stopped"));
      onExit();
    });
    createInterface({input: child.stderr, crlfDelay: Infinity}).on("line", line => {
      const name = event(line);
      if (!name) return;
      logs.push(name);
      if (logs.length > 50) logs.shift();
      if (name === "already_running") reject(Error("A local host is already running"));
      if (name !== "ready" || closing || url) return;
      clearTimeout(timer);
      try {
        ({url, code} = parse(fs.readFileSync(path.join(root, "run/connection.txt"), "utf8")));
        resolve(url);
      } catch { reject(Error("Invalid demo connection")); }
    });
  });

  async function shutdown() {
    view = code = null;
    child.stdin.end();
    const terminate = setTimeout(() => child.kill(), 3000);
    const kill = setTimeout(() => child.kill("SIGKILL"), 5000);
    await closed;
    clearTimeout(terminate);
    clearTimeout(kill);
  }
  return {ready, logs, stop: () => closing ??= shutdown(),
    bind(wc) { if (!view && !closing) view = wc; },
    take(wc) {
      if (!view || view !== wc || !code || child.exitCode !== null || child.signalCode !== null ||
          closing || new URL(wc.getURL()).origin !== url) throw Error("Unavailable");
      const result = code;
      code = null;
      return result;
    }
  };
}
module.exports = {available, launch};
