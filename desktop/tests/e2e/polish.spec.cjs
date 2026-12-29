"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const {once} = require("node:events");
const {_electron} = require("playwright-core");
const {parse} = require("../../src/demo-parse");
const desktop = path.resolve(__dirname, "../..");

async function launch(t) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "operator-polish-"));
  const app = await _electron.launch({args: [desktop, "--user-data-dir=" + data], timeout: 15000});
  t.after(async () => {
    await app.close();
    fs.rmSync(data, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  });
  const shell = await app.firstWindow({timeout: 8000});
  shell.setDefaultTimeout(10000);
  await shell.waitForSelector("#empty");
  await shell.waitForSelector('#conn:text-is("No status")');
  return {shell, app};
}
async function demo({shell, app}) {
  await shell.click("#demo");
  await shell.waitForSelector('#role:text-is("Controller")');
  await shell.waitForSelector('#video:text-is("Live")');
  const page = app.context().pages().find(p => p !== shell && p.url().startsWith("http"));
  page.setDefaultTimeout(8000);
  await page.waitForSelector("#session-start:enabled");
  return page;
}
function answer(req, res) {
  res.writeHead(200, {"Content-Type": "text/html"});
  res.end("<!doctype html><title>Test host</title>");
}
async function site(t, handler = answer) {
  const server = http.createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return "http://127.0.0.1:" + server.address().port;
}
async function save(shell, url, nickname = "Remote host") {
  await shell.fill("#url", url);
  await shell.fill("#nickname", nickname);
  await shell.click("#save");
  await shell.getByText(nickname, {exact: true}).waitFor();
}

test("E-1 first run starts with a remote route and keeps pairing in the host page", async t => {
  const {shell} = await launch(t);
  const copy = await shell.innerText("main");
  assert.match(copy, /No saved hosts yet[\s\S]*HTTPS[\s\S]*pairing code[\s\S]*loopback/i);
  assert.equal(await shell.locator('input[type="password"], #code').count(), 0);
  assert.equal(await shell.inputValue("#transport"), "tailscale");
  assert.deepEqual(await shell.locator("#transport option").allTextContents(), [
    "Private VPN (HTTPS)", "HTTPS tunnel, proxy or other", "LAN HTTPS", "Local loopback"
  ]);
  assert.equal(await shell.inputValue("#quality"), "medium");
});

test("E-2 reachable cards retain their node, focus and contents on refresh", async t => {
  const {shell} = await launch(t);
  const gate = Promise.withResolvers();
  const url = await site(t, async (req, res) => { await gate.promise; answer(req, res); });
  await save(shell, url);
  const card = shell.locator("#hosts .card");
  assert.equal(await card.locator(".card-origin").innerText(), url);
  assert.equal(await card.locator(".transport").innerText(), "Private VPN (HTTPS)");
  assert.equal(await card.locator(".card-defaults").innerText(), "Medium · Fit · Absolute · HUD off · On lock: Pause");
  assert.equal(await card.locator(".probe").innerText(), "Checking…");
  gate.resolve();
  await shell.waitForSelector('#hosts .probe:text-is("Reachable")');
  await card.getByRole("button", {name: "Edit", exact: true}).focus();
  const result = await shell.evaluate(async () => {
    const list = document.getElementById("hosts"), node = list.firstElementChild, focus = document.activeElement;
    let mutations = 0;
    const observer = new MutationObserver(records => { mutations += records.length; });
    observer.observe(list, {subtree: true, attributes: true, childList: true, characterData: true});
    await refresh();
    // Wait for the cached profile probe to make its round trip, too.
    const {profiles} = await window.operator.list();
    await window.operator.probe(profiles[0].id);
    observer.disconnect();
    return {mutations, same: node === list.firstElementChild, focused: document.activeElement === focus};
  });
  assert.deepEqual(result, {mutations: 0, same: true, focused: true});
  t.diagnostic("Card mutations on refresh: " + result.mutations);
});

test("E-3 the strip follows session and input changes and shows a read-only second window", async t => {
  const first = await launch(t);
  const page = await demo(first), {shell} = first;
  assert.equal(await shell.locator("header .pill:visible").count(), 3);
  assert.equal(await shell.innerText("#conn"), "Connected");
  assert.equal(await shell.innerText("#where"), "Local demo");
  assert.equal(await shell.innerText("#stop"), "STOP");
  assert.equal(await shell.locator("header").evaluate(el => el.offsetHeight), 94);
  await page.click("#session-start");
  await shell.waitForSelector('#state:has-text("Session running")');
  await page.click("#session-pause");
  await shell.waitForSelector('#state:has-text("Session paused")');
  await page.click("#session-resume");
  await shell.waitForSelector('#state:has-text("Session running")');
  await page.click("#session-stop");
  await page.click('#session-stop:text-is("Confirm stop")');
  await shell.waitForSelector('#state:has-text("Input paused"):has-text("Release sent")');
  await page.click("#arm");
  await shell.waitForSelector('#state:has-text("Input live")');
  await shell.click("#stop");
  await shell.waitForSelector('#report:has-text("Host release sent")');

  const {url, code} = parse(fs.readFileSync(path.join(desktop, "../run/connection.txt"), "utf8"));
  const other = await launch(t);
  await other.shell.fill("#url", url);
  const opened = other.app.context().waitForEvent("page");
  await other.shell.click("#once");
  const viewer = await opened;
  await viewer.fill("#code", code);
  await viewer.click("#pair button");
  await other.shell.waitForSelector('#role:text-is("Read-only")');
  assert.ok(await other.shell.isDisabled("#stop"));
  assert.equal(await other.shell.innerText("#stop"), "This app is not in control");
});

test("E-4 no idle shell IPC before or during a stable connection", async t => {
  const first = await launch(t), {shell} = first;
  await shell.evaluate(() => {
    window.messages = 0;
    window.operator.subscribe(() => window.messages++);
  });
  const measure = () => shell.evaluate(async () => {
    window.messages = 0;
    await new Promise(resolve => setTimeout(resolve, 3000));
    return window.messages;
  });
  const idle = await measure();
  await demo(first);
  assert.ok(await shell.evaluate(() => window.messages > 0), "The listener must see the transition");
  await shell.waitForSelector('#state:has-text("Input paused"):has-text("Release sent")');
  const connected = await measure();
  t.diagnostic("Shell messages in three seconds, idle and connected: " + idle + ", " + connected);
  assert.deepEqual([idle, connected], [0, 0]);
});

test("E-5 shell reload immediately restores the open view and STOP", async t => {
  const first = await launch(t), {shell} = first;
  const page = await demo(first);
  await shell.reload({waitUntil: "domcontentloaded"});
  await shell.waitForSelector('#role:text-is("Controller")', {timeout: 2000});
  await shell.waitForSelector('#where:text-is("Local demo")', {timeout: 2000});
  assert.equal(await shell.innerText("#video"), "Live");
  assert.equal(await shell.innerText("#stop"), "STOP");
  assert.ok(await shell.isHidden("main"));
  assert.ok(await page.isEnabled("#session-start"));
});

test("E-6 a failed probe needs confirmation and changing the origin resets it", async t => {
  const {shell} = await launch(t);
  const drop = req => req.socket.destroy();
  await save(shell, await site(t, drop));
  await shell.waitForSelector('#hosts .probe:text-is("No answer yet, retrying")');
  await shell.waitForSelector('#hosts .probe:text-is("Unreachable")', {timeout: 15000});
  await shell.click('#hosts button:text-is("Edit")');
  await shell.fill("#url", await site(t, drop));
  await shell.click("#save");
  await shell.waitForSelector('#hosts .probe:text-is("No answer yet, retrying")');
  await shell.click('#hosts button:text-is("Edit")');
  await shell.fill("#url", await site(t));
  await shell.click("#save");
  await shell.waitForSelector('#hosts .probe:text-is("Reachable")');
});

test("E-7 disconnect returns to Connect and deleting requires confirmation", async t => {
  const {app, shell} = await launch(t);
  const url = await site(t);
  await save(shell, url);
  // Deliver the open request's reply before its state event. The selected
  // profile must still label the console when that event finally arrives.
  await app.evaluate(({BrowserWindow}) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    const send = wc.send.bind(wc);
    wc.send = (name, data) => {
      if (name !== "connect:state" || !data.open) return send(name, data);
      wc.send = send;
      setTimeout(() => send(name, data), 100);
    };
  });
  const connect = shell.locator("#hosts button:first-of-type");
  await connect.click();
  await shell.waitForSelector("#disconnect");
  assert.equal(await shell.innerText("#where"), "Remote host · " + new URL(url).host);
  await shell.click("#disconnect");
  await shell.waitForSelector("#hosts button:first-of-type:focus");
  assert.equal(await shell.innerText("#where"), "");
  assert.ok(await shell.isVisible("#hosts .last"));
  await shell.click('#hosts button:text-is("Delete")');
  assert.equal(await connect.count(), 1);
  await shell.click('#hosts button:text-is("Confirm delete")');
  await shell.waitForSelector("#empty");
  assert.equal(await connect.count(), 0);
});
