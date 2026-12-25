"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const {table} = require("../src/channels");
function files(dir) {
  return fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    if (["node_modules", "tests", ".runtime", "test-results", "playwright-report"].includes(entry.name)) return [];
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? files(file) : [file];
  });
}
const sources = files(root).map(file => [path.relative(root, file), fs.readFileSync(file, "utf8")]);
test("T-S1 prohibited APIs, switches, protocols and preferences", () => {
  const forbidden = /enableBlinkFeatures|openExternal|openPath|executeJavaScript|\beval\s*\(|new\s+Function\b|capturePage|desktopCapturer|setCertificateVerifyProc|certificate-error|ignore-certificate-errors|persist:|registerFileProtocol|file:\/\/|<webview\b|@electron\/remote|(?:webviewTag|nodeIntegration(?:InWorker|InSubFrames)?|experimentalFeatures|allowRunningInsecureContent)\s*:\s*true|(?:contextIsolation|sandbox|webSecurity)\s*:\s*false|appendSwitch|interceptHttpProtocol/i;
  for (const [name, source] of sources) assert.ok(!forbidden.test(source), name);
});
test("T-S2 one preferences factory and runtime check", () => {
  const main = sources.find(([name]) => name === "main.js")[1];
  for (const [name, source] of sources) {
    for (const found of source.matchAll(/new\s+(BrowserWindow|WebContentsView|BrowserView|BaseWindow)\s*\(([^;]*)\);/g)) {
      assert.equal(name, "main.js");
      assert.match(found[2], /webPreferences:\s*requested/);
    }
  }
  assert.match(main, /requested = security\.preferences/);
  assert.match(main, /web-contents-created/);
  assert.match(main, /security\.verified\(wc\.getLastWebPreferences/);
});
test("T-S3 IPC registry names and checked senders", () => {
  const names = ("profiles:list profiles:save profiles:delete profiles:probe connect:open connect:close stop:press " +
    "window:set diag:export demo:start demo:stop status:update stop:state connect:state demo:state console:status " +
    "console:reply console:command demo:code").split(" ");
  assert.deepEqual(Object.keys(table).sort(), names.sort());
  for (const [name, source] of sources) {
    if (!name.endsWith(".js")) continue;
    for (const match of source.matchAll(/["']((?!node:)[a-z]+:[a-z]+)["']/g)) assert.ok(names.includes(match[1]), match[1]);
    if (/ipcMain\.(handle|on)\(/.test(source)) {
      assert.equal(path.basename(name), "channels.js");
      assert.match(source, /sender\(event, source\)/);
      assert.equal((source.match(/if \(check\(event, args\)\)/g) || []).length, 2);
    }
  }
});
test("T-S4 pinned setup without install hooks", () => {
  const pkg = require("../package.json");
  assert.deepEqual(pkg.devDependencies, {electron: "45.8.2", "playwright-core": "1.66.1"});
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.scripts.setup, "install-electron");
  assert.ok(!pkg.scripts.postinstall);
  assert.ok(!sources.some(([name]) => path.basename(name) === "ensure-electron.js"));
});
