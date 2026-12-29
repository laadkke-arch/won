"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const {once} = require("node:events");
const {_electron} = require("playwright-core");
const {table} = require("../../src/channels");
const {button, result, engine} = require("../../src/stop");
const desktop = path.resolve(__dirname, "../..");

test("Language is a closed preference and STOP keeps its confirmation deadline in Korean", () => {
  const valid = table["window:set"][2];
  assert.ok(valid({lang: "ko"}) && valid({lang: "en"}) && valid({fullscreen: true}));
  for (const request of [{lang: "kr"}, {lang: "ko", compact: true}, {lang: false}, {fullscreen: true, extra: 1}]) {
    assert.ok(!valid(request));
  }
  const args = {quality: "medium", pointer: "abs", view: "fit", sound: false, hud: true, lang: "ko"};
  const command = {v: 1, id: 1, name: "display_prefs", args};
  assert.ok(table["console:command"][2](command));
  assert.ok(!table["console:command"][2]({...command, args: {...args, lang: "kr"}}));
  assert.ok(table["console:reply"][2]({v: 1, id: 1, ok: true, applied: Object.keys(args)}));
  const reply = {ok: true, release_status: "sent", session: {state: "stopped"}};
  assert.equal(result(reply, 999, false, "ko").title, "호스트 해제 전송 완료");
  assert.match(result(reply, 999, true, "ko").title, /명령 응답은 확인되지 않았습니다/);
  assert.match(result(reply, 1000, false, "ko").title, /해제가 확인되지 않았습니다/);
  assert.equal(engine(reply.session, "ko"), "엔진 정지됨");
  assert.equal(button(true, {controller: false}, false, "ko").enabled, false);
});

async function launch(t) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "operator-language-"));
  const app = await _electron.launch({args: [desktop, "--user-data-dir=" + data], timeout: 15000,
    env: {...process.env, WON_OPERATOR_TEST: "1", WON_TEST_LOCALE: "ko"}});
  t.after(async () => {
    await app.close();
    fs.rmSync(data, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  });
  const shell = await app.firstWindow({timeout: 8000});
  shell.setDefaultTimeout(10000);
  await shell.waitForSelector("#empty");
  await shell.waitForSelector('#conn:text-is("상태 정보 없음")');
  assert.equal(await shell.evaluate(() => window.operator.initialLang), "ko");
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setSize(1360, 816));
  return {app, shell};
}

async function layout(shell, lang, t) {
  const label = lang === "ko" ? "호스트 저장" : "Save host";
  await shell.waitForSelector('#save:text-is("' + label + '")');
  const box = await shell.evaluate(() => {
    const save = document.getElementById("save").getBoundingClientRect();
    const page = document.documentElement;
    return {width: innerWidth, height: innerHeight, bottom: Math.ceil(save.bottom), x: page.scrollWidth - innerWidth,
      y: page.scrollHeight - innerHeight, top: scrollY};
  });
  t.diagnostic(lang + " shell " + box.width + "×" + box.height + ", Save bottom " + box.bottom);
  assert.ok(box.bottom < box.height && !box.x && !box.y && !box.top);
}

test("Korean shell and demo switch live together, including STOP feedback", async t => {
  const {app, shell} = await launch(t);
  assert.equal(await shell.title(), "원격 콘솔");
  assert.equal(await shell.innerText("#lang"), "EN");
  assert.equal(await shell.innerText("#heading"), "호스트 추가");
  await layout(shell, "ko", t);
  await shell.click("#lang");
  await layout(shell, "en", t);
  await shell.click("#lang");
  await shell.click('#demo:text-is("로컬 데모 시작")');
  await shell.waitForSelector('#role:text-is("제어 중")');
  const page = app.context().pages().find(p => p !== shell && p.url().startsWith("http"));
  page.setDefaultTimeout(8000);
  await page.waitForSelector('#session-start:enabled:text-is("시작")');
  assert.equal(await page.evaluate(() => window.operatorShell.initialLang), "ko");
  assert.equal(await page.innerText("#role"), "제어 중");
  assert.equal(await shell.innerText("#stop"), "비상 정지");
  await page.click("#session-start");
  await shell.waitForSelector('#state:has-text("세션 실행 중")');
  assert.ok(await shell.isHidden("#lang"));
  await shell.click("#stop");
  await shell.waitForSelector('#report:has-text("호스트 해제 전송 완료"):has-text("엔진 정지됨")');
  await page.evaluate(() => { window.sameDocument = true; });
  await shell.click("#lang");
  await shell.waitForSelector('#report:has-text("Host release sent"):has-text("Engine stopped")');
  await page.waitForSelector('#role:text-is("Controller")');
  assert.equal(await shell.innerText("#role"), "Controller");
  assert.equal(await page.innerText("#session-start"), "Start");
  await shell.reload({waitUntil: "domcontentloaded"});
  await shell.waitForSelector('#lang:text-is("한국어")');
  await shell.click("#lang");
  await page.waitForSelector('#role:text-is("제어 중")');
  await shell.waitForSelector('#report:has-text("호스트 해제 전송 완료")');
  assert.equal(await shell.innerText("#where"), "로컬 데모");
  assert.ok(await page.evaluate(() => window.sameDocument && document.documentElement.lang === "ko"));
});

// Serve only the real pairing page and its two assets. It has no console bridge.
test("The language toggle works on saved cards and on a pairing page without reloading it", async t => {
  const assets = new Map([["/", "pair.html"], ["/assets/app.js", "app.js"], ["/assets/style.css", "style.css"]]);
  const server = http.createServer((req, res) => {
    const file = assets.get(req.url);
    if (!file) return res.writeHead(404).end();
    const type = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"}[path.extname(file)];
    res.writeHead(200, {"Content-Type": type + "; charset=utf-8"});
    res.end(fs.readFileSync(path.join(desktop, "../web", file)));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const {app, shell} = await launch(t);
  await shell.fill("#url", "http://127.0.0.1:" + server.address().port);
  await shell.fill("#nickname", "Remote host");
  await shell.click("#save");
  await shell.waitForSelector('#hosts .probe:text-is("연결 가능")');
  assert.equal(await shell.innerText("#hosts .transport"), "사설 VPN (HTTPS)");
  await shell.click("#lang");
  await shell.waitForSelector('#hosts .probe:text-is("Reachable")');
  assert.equal(await shell.innerText("#hosts .transport"), "Private VPN (HTTPS)");
  const opened = app.context().waitForEvent("page");
  await shell.click("#hosts button:first-of-type");
  const page = await opened;
  page.setDefaultTimeout(8000);
  await page.waitForSelector('#pair button:text-is("Pair and connect")');
  await page.evaluate(() => { window.sameDocument = true; });
  await shell.click("#lang");
  await page.waitForSelector('#pair button:text-is("페어링 및 연결")');
  assert.ok(await page.evaluate(() => window.sameDocument && !window.ConsoleCore));
  await shell.click("#disconnect");
  await shell.waitForSelector('#hosts .probe:text-is("연결 가능")');
  assert.equal(await shell.innerText("#hosts .card-name"), "Remote host");
});
