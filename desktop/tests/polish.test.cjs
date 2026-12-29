"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {settle, probe} = require("../src/reconnect");
const {changed, statusKey, canReveal} = require("../src/status");
const {choices} = require("../src/profiles");

test("P-1 WAN probe confirmation, timeouts and profile compatibility", async t => {
  const failed = settle(undefined, "unreachable");
  assert.deepEqual(failed, {fails: 1, badge: "retrying"});
  const confirmed = settle(failed, "unreachable");
  assert.deepEqual(confirmed, {fails: 2, badge: "unreachable"});
  for (const badge of ["reachable", "tls_error", "unexpected"]) {
    const next = settle(confirmed, badge);
    assert.deepEqual(next, {fails: 0, badge});
    assert.deepEqual(settle(next, "unreachable"), failed);
  }
  const timeout = t.mock.method(AbortSignal, "timeout");
  const session = {fetch: async () => new Response(null, {headers: {"content-type": "text/html"}})};
  for (const limit of [undefined, 5000]) {
    assert.equal(await probe(session, "https://console.example.net", limit), "reachable");
    assert.deepEqual(timeout.mock.calls.at(-1).arguments, [limit ?? 8000]);
  }
  assert.deepEqual(choices.transport, ["other", "local", "lan_https", "tailscale"]);
});

test("P-2 shell and console share the design tokens", () => {
  function tokens(file) {
    const css = fs.readFileSync(path.resolve(__dirname, file), "utf8").replaceAll("\r\n", "\n");
    const block = css.match(/\/\* tokens:start \*\/[\s\S]*?\/\* tokens:end \*\//);
    assert.ok(block, file);
    return block[0];
  }
  assert.equal(tokens("../ui/shell.css"), tokens("../../web/style.css"));
});

test("P-3 shell updates track the strip, excluding metrics and publish counters", () => {
  const cache = new Map();
  const status = {link: "connected", controller: true, session: {state: "idle", pending: null},
    release_status: "sent", input: "paused", video: "ready", alert: "none"};
  const data = {status, label: "Controller", locked: false, shortcut: true, legacy: false};
  const key = statusKey(data);
  assert.ok(changed(cache, "status:update", data));
  assert.ok(!changed(cache, "status:update", {...data, status: {...status, n: 3, rtt_ms: 500,
    capture_fps: 24, stream_fps: 15, frame_age_ms: 21, held_keys: 1, held_buttons: 2}}));
  for (const patch of [{label: "Read-only"}, {locked: true}, {shortcut: false}, {legacy: true}, {status: null}]) {
    assert.notEqual(statusKey({...data, ...patch}), key);
  }
  for (const patch of [{link: "reconnecting"}, {controller: false}, {session: {...status.session, state: "running"}},
    {session: {...status.session, pending: "start"}}, {release_status: "pending"}, {input: "live"},
    {video: "waiting"}, {alert: "fault"}]) {
    assert.notEqual(statusKey({...data, status: {...status, ...patch}}), key);
  }
  assert.ok(changed(cache, "status:update", {...data, status: null}));
  assert.ok(changed(cache, "stop:state", {title: ""}));
  assert.ok(!changed(cache, "stop:state", {title: ""}));
  assert.ok(changed(cache, "stop:state", {title: "Host release sent"}));
  cache.clear();
  assert.ok(changed(cache, "status:update", {...data, status: null}));
});

test("P-4 the cursor can only reveal a fullscreen console strip", () => {
  for (const open of [false, true]) for (const fullscreen of [false, true]) {
    assert.equal(canReveal(open, fullscreen), open && fullscreen);
  }
});
