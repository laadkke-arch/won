"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {randomInt} = require("node:crypto");
const profiles = require("../src/profiles");
const store = require("../src/store");
const {monitor} = require("../src/status");
const {button, result, engine} = require("../src/stop");
const {delay, probe} = require("../src/reconnect");
const {parse, environment, event} = require("../src/demo-parse");
const {merge} = require("../src/diagnostics");
const channels = require("../src/channels");
const security = require("../src/security");

const profile = {nickname: "Bench", url: "https://console.example.net", transport: "tailscale"};
const status = {v: 1, n: 1, link: "connected", controller: true, release_status: "sent",
  session: {state: "running", pending: null, last_error: null, seq: 1},
  modes: {capture: "synthetic", manual: "fake", engine: "fake"}, features: ["key_sequence"],
  capture_fps: 24, stream_fps: null, frame_age_ms: 4, rtt_ms: 47, held_keys: 1, held_buttons: 0,
  input: "off", video: "ready", alert: "none", can: {emergency_release: true, pause: true, takeover: false}};
const reply = {v: 1, id: 1, ok: true, reason: null, joined: false, release_status: "sent", session: status.session};

test("T-D1 exact origins, profile fields, counts and atomic file", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "operator-store-"));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const db = store(dir);
  for (const url of ["http://a.trycloudflare.com", "https://a.trycloudflare.com/?code=x",
    "https://x@y.trycloudflare.com", "https://a.trycloudflare.com/p", "https://a.trycloudflare.com/#x",
    "https://u@a.net", "https://a:b@a.net", "https://a.net/p", "https://a.net/?", "https://a.net/#",
    "https://a.net/a/..", "http://a.net", "http://127.0.0.2", "http://127.1", "ftp://a.net"]) {
    assert.throws(() => db.save({...profile, url}));
  }
  for (const url of ["http://127.0.0.1", "http://[::1]", "http://localhost:4000", "https://a.net/"]) {
    assert.equal(profiles.origin(url), new URL(url).origin);
  }
  for (const nickname of ["", "  ", "a\n", "a".repeat(41)]) assert.throws(() => db.save({...profile, nickname}));
  assert.ok(profiles.normalize({...profile, nickname: "a".repeat(40)}));
  for (let i = 0; i < 32; i++) db.save({...profile, extra: "ignored"});
  assert.throws(() => db.save(profile));
  const file = path.join(dir, "profiles.json");
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(Object.keys(data).sort(), ["last", "profiles", "schema"]);
  assert.deepEqual(Object.keys(data.profiles[0]).sort(), [...profiles.fields].sort());
  assert.equal(data.profiles[0].lock_action, "pause");
  data.profiles[0].extra = "ignored";
  fs.writeFileSync(file, JSON.stringify(data));
  assert.ok(!("extra" in store(dir).list().profiles[0]));
  assert.deepEqual(fs.readdirSync(dir), ["profiles.json"]);
});

test("T-D1 saved HTTPS origins retain preferences and derive temporary warnings without new fields", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "operator-hosts-"));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const db = store(dir);
  const prefs = {nickname: "Remote host", transport: "other", quality: "sharp", view: "actual",
    pointer: "rel", hud: true, sound: true, lock_action: "stop"};
  const save = channels.table["profiles:save"][2];
  const temporary = ["https://trycloudflare.com", "https://A.trycloudflare.com./",
    "https://a.b.trycloudflare.com:8443", "https://a.trycloudflare.com:443/"];
  for (const url of [...temporary, profile.url, "https://nottrycloudflare.com", "https://trycloudflare.com.example.net"]) {
    const input = {...prefs, url};
    assert.ok(save(input));
    for (const key of ["code", "cookie", "token", "password", "temporary"]) assert.ok(!save({...input, [key]: "x"}));
    const p = db.save({...input, code: "x", cookie: "y", token: "z"}).profiles.at(-1);
    assert.deepEqual(p, {...prefs, id: p.id, url: new URL(url).origin});
    assert.equal(profiles.temporary(p.url), temporary.includes(url));
  }
  const data = db.select(db.list().profiles[0].id);
  assert.deepEqual(store(dir).list(), data);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "profiles.json"), "utf8")), data);
});

test("T-D2 malformed status does not renew freshness", () => {
  let now = 100;
  const m = monitor(() => now);
  assert.equal(m.read().status, null);
  assert.ok(m.update(status));
  now += 2999;
  for (const patch of [{controller: 1}, {features: ["invalid"]}, {held_keys: -1}, {n: Infinity},
    {session: {...status.session, last_error: "private"}}, {can: {...status.can, start: true}}]) {
    assert.equal(m.update({...status, ...patch}), false);
  }
  assert.equal(m.read().status, status);
  now++;
  assert.deepEqual(m.read(), {age: 3000, status: null, leaveFullscreen: true});
});

test("T-D3 STOP acknowledges only a host write, never a physical outcome", () => {
  assert.deepEqual(button(true, {...status, controller: false}), {enabled: false, label: "This app is not in control"});
  assert.equal(button(true, null).label, "Close console view");
  assert.equal(button(false).enabled, false);
  assert.equal(button(true, status, true).enabled, true);
  assert.equal(result(reply, 999).outcome, "sent");
  assert.equal(result(reply, 1000).outcome, "fallback");
  assert.equal(result(reply, 100, true).outcome, "observed");
  for (const value of [null, undefined, {...reply, ok: false}, ...["unknown", "pending", "failed"]
    .map(release_status => ({...reply, release_status}))]) assert.equal(result(value, 0).outcome, "fallback");
  for (const state of ["stopping", "stopped", "fault"]) {
    for (const value of [result(reply, 0), result(reply, 0, true), result(null, 0), button(true, status)]) {
      assert.doesNotMatch(JSON.stringify(value) + engine({state}), /safe|released/i);
    }
  }
  assert.equal(engine({state: "stopped"}), "Engine stopped");
  assert.match(engine({state: "fault"}), /NOT confirmed/);
});

test("T-D4 capped reconnect and credential-free probe with redirects refused", async () => {
  assert.deepEqual([0,1,2,3,4,5].map(i => delay(i)), [1000,2000,4000,8000,15000,15000]);
  assert.equal(delay(5, true), 0);
  for (const [status, type, result] of [[200, "text/html", "reachable"], [302, "text/html", "unexpected"],
    [200, "text/plain", "unexpected"]]) {
    assert.equal(await probe({fetch: async (url, options) => {
      assert.equal(url, profile.url + "/");
      assert.equal(options.redirect, "manual");
      assert.equal(options.credentials, "omit");
      return new Response("test", {status, headers: {"content-type": type}});
    }}, profile.url), result);
  }
  for (const [error, result] of [["ERR_CERT_INVALID", "tls_error"], ["offline", "unreachable"]]) {
    assert.equal(await probe({fetch: async () => { throw Error(error); }}, profile.url), result);
  }
});

test("T-D5 exact demo environment, log tokens and connection file", () => {
  const windows = {SystemRoot: "root", TEMP: "temp", TMP: "tmp"};
  const base = {PYTHONDONTWRITEBYTECODE: "1", OPENCV_LOG_LEVEL: "SILENT", OPENBLAS_NUM_THREADS: "1"};
  assert.deepEqual(environment("win32", {...windows, PATH: "ignored"}), {...windows, ...base});
  assert.deepEqual(environment("linux", windows), base);
  const code = Array.from({length: 12}, () => String.fromCharCode(65 + randomInt(8))).join("");
  const url = "http://127.0.0.1:9123";
  for (const end of ["\n", "\r\n"]) {
    const raw = "URL " + url + end + "Pairing code " + code + end;
    assert.deepEqual(parse(raw), {url, code});
    for (const bad of [raw.replace(code, "invalid"), raw.replace("9123", "65536"),
      raw.replace("127.0.0.1", "localhost"), raw + "extra"]) assert.throws(() => parse(bad));
  }
  for (const name of ["ready", "host_release_pending", "host_release_sent", "host_release_retry_sent",
    "host_release_failed", "controller_lost", "manual_video_lost", "cleanup_failed", "viewer_session_rejected",
    "session_start_accepted", "session_emergency_release_rejected", "session_paused", "session_fault_engine_exit"]) {
    assert.equal(event(JSON.stringify({level: "INFO", event: name})), name);
  }
  for (const name of ["unrecognized", "released_request", "session_private_accepted", "session_fault_private"]) {
    assert.equal(event(JSON.stringify({level: "INFO", event: name})), null);
  }
  assert.equal(event('{"level":"ERROR","event":"cleanup_failed","detail":"private"}'), null);
});

test("T-D6 diagnostics merge rejects non-allowlisted strings and fields", () => {
  const value = "private-marker";
  const clean = merge({session: {state: value}, client: {shell: value}, host: {address: value}, events: [{event: value}]},
    {profile: {...profile, view: value}, logs: [value, "ready", "host_release_sent", "session_stopped"],
      stops: ["sent", value], version: value});
  assert.doesNotMatch(JSON.stringify(clean), /private-marker|example\.net|Bench/);
  assert.deepEqual(clean.app.demo, ["ready", "host_release_sent", "session_stopped"]);
  assert.deepEqual(clean.app.stops, ["sent"]);
});

test("T-D7 all IPC payloads have closed schemas", () => {
  const id = profiles.normalize(profile).id;
  const valid = {
    "profiles:list": undefined, "profiles:save": profile, "profiles:delete": id, "profiles:probe": id,
    "connect:open": {url: profile.url}, "connect:close": undefined, "stop:press": undefined,
    "window:set": {fullscreen: true}, "diag:export": undefined, "demo:start": undefined, "demo:stop": undefined,
    "console:status": status, "console:reply": reply, "console:command": {v: 1, id: 1, name: "pause"},
    "demo:code": undefined, "status:update": {status, label: "Controller", locked: true, shortcut: true, legacy: false},
    "stop:state": {enabled: false, label: "", title: "", detail: "", notice: ""},
    "connect:state": {open: true, compact: false, fullscreen: false, retry: false},
    "demo:state": {available: true, running: false, message: ""}
  };
  assert.deepEqual(Object.keys(valid).sort(), Object.keys(channels.table).sort());
  for (const [name, value] of Object.entries(valid)) {
    const check = channels.table[name][2];
    assert.ok(check(value), name);
    for (const bad of [null, [], 3, "a".repeat(4096), {...value, extra: 1}]) assert.ok(!check(bad), name);
  }
});

test("request rejection, one-way drop and sender frame checks", async () => {
  const methods = {}, calls = [];
  channels.register({handle: (n, fn) => methods[n] = fn, on: (n, fn) => methods[n] = fn},
    () => false, {"stop:press": () => calls.push(1)});
  await assert.rejects(methods["profiles:list"]({}), /^Error: Request unavailable$/);
  methods["stop:press"]({});
  assert.equal(calls.length, 0);
  const mainFrame = {url: profile.url}, wc = {mainFrame, isDestroyed: () => false};
  assert.ok(security.sender({sender: wc, senderFrame: mainFrame}, wc, profile.url));
  assert.ok(!security.sender({sender: wc, senderFrame: {...mainFrame}}, wc, profile.url));
  assert.ok(!security.sender({sender: wc, senderFrame: mainFrame}, wc, "https://other.invalid"));
});

test("session request boundaries and development-only null preferences", () => {
  const url = profile.url;
  assert.ok(security.allowed("wss://console.example.net/ws", url, true));
  for (const value of [url + ".invalid/", "ws://console.example.net/", "https://example.net/", "app://shell/"]) {
    assert.ok(!security.allowed(value, url, false));
  }
  assert.ok(security.verified(null, false));
  assert.ok(!security.verified(null, true));
  const wanted = security.required(false);
  for (const key in wanted) assert.ok(!security.verified({...wanted, [key]: !wanted[key]}, false, wanted));
});
