import asyncio
import json
import time
import unittest
from unittest.mock import patch

import aiohttp
from aiohttp import web
import cv2
import numpy as np

from server.app import Console
from server.auth import COOKIE
from server.devices import FakeHID

HELLO = dict(type="hello", client="adjust", version=1)
DOWN = dict(type="key", action="down", code="KeyA")
BUTTON = dict(type="mouse_button", button="right", down=True, x=.25, y=.5)


async def until(test, timeout=2):
    async with asyncio.timeout(timeout):
        while not test():
            await asyncio.sleep(.01)


async def receive(ws, kind):
    async with asyncio.timeout(2):
        while True:
            message = await ws.receive_json()
            if message["type"] == kind:
                return message


class ConsoleCase(unittest.IsolatedAsyncioTestCase):
    host_options = {}

    async def asyncSetUp(self):
        self.sink = FakeHID()
        self.host = Console(self.sink, **self.host_options)
        self.runner = web.AppRunner(self.host.app, access_log=None, handler_cancellation=True,
                                    auto_decompress=False, shutdown_timeout=1)
        await self.runner.setup()
        site = web.TCPSite(self.runner, "127.0.0.1", 0)
        await site.start()
        self.url = "http://127.0.0.1:" + str(self.runner.addresses[0][1])
        self.client = aiohttp.ClientSession(base_url=self.url, cookie_jar=aiohttp.DummyCookieJar())
        self.headers = {"Origin": self.url}
        self.ws = []
        self.views = {}
        self.stream = None

    async def asyncTearDown(self):
        if self.stream is not None:
            self.stream.close()
        for ws in self.ws:
            await ws.close()
        await self.client.close()
        if self.runner:
            await self.runner.cleanup()
        self.assertFalse(self.host.capture.thread.is_alive())
        self.assertFalse(self.host.relay._thread.is_alive())
        self.assertEqual(self.host.http_active, 0)
        self.assertIsNone(self.host.capture.latest)
        self.assertTrue(self.sink.closed)
        self.assertFalse(self.sink.keys or self.sink.buttons)

    async def pair(self):
        response = await self.client.post("/api/pair", headers=self.headers,
                                          json={"code": self.host.auth.code})
        self.assertEqual(response.status, 200)
        self.assertEqual(await response.json(), {"ok": True})
        cookie = response.cookies[COOKIE]
        self.headers["Cookie"] = COOKIE + "=" + cookie.value
        return cookie

    async def connect(self, controller=True, hello=True):
        ws = await self.client.ws_connect("/ws", headers=self.headers)
        self.ws.append(ws)
        if hello:
            await ws.send_json(HELLO)
            data = await receive(ws, "hello")
            self.assertIs(data["controller"], controller)
            self.assertEqual(data["version"], 1)
            self.assertEqual(data["deadman_ms"], 800)
            self.assertTrue(data["ok"])
            self.views[ws] = data["view_id"]
            self.assertEqual(data["view_id"] is not None, controller)
        return ws

    async def get(self, path):
        return await self.client.get(path, headers=self.headers)

    async def video(self, ws, quality=60):
        if self.stream is not None:
            self.stream.close()
        self.stream = await self.get(f"/stream.mjpg?view={self.views[ws]}&width=320&quality={quality}")
        self.assertEqual(self.stream.status, 200)

    async def arm(self, ws):
        if not self.host.relay.manual()["ready"]:
            await self.video(ws)
        await ws.send_json({"type": "enable_input"})
        ack = await receive(ws, "manual_ack")
        self.assertTrue(ack["ok"] and ack["manual"]["armed"], ack)

    async def hold(self, ws):
        await self.arm(ws)
        await ws.send_json(DOWN)
        await ws.send_json(BUTTON)
        await until(lambda: self.sink.keys == {"A"} and self.sink.buttons == {1})


class Admission(ConsoleCase):
    host_options = dict(http_limit=4, http_timeout=1)

    async def test_http_slots_shared_across_streams_and_sockets_with_reserved_logout(self):
        await self.pair()
        ws = await self.connect()
        await self.hold(ws)
        extra = await self.get("/stream.mjpg?width=320")
        self.addCleanup(extra.close)
        self.assertEqual(self.host.http_active, 3)
        full = await asyncio.gather(self.get("/api/state"), self.get("/"), self.get("/stream.mjpg"))
        for response in full:
            self.assertEqual(response.status, 429)
            self.assertEqual(await response.json(), {"ok": False})
        with self.assertRaises(aiohttp.WSServerHandshakeError) as err:
            await self.client.ws_connect("/ws", headers=self.headers)
        self.assertEqual(err.exception.status, 429)
        await ws.send_json({"type": "release_all"})
        await receive(ws, "released")
        self.assertFalse(self.sink.keys or self.sink.buttons)
        await self.hold(ws)
        result = await self.client.post("/api/logout", headers=self.headers, json={})
        self.assertEqual(result.status, 200)
        await until(lambda: self.host.http_active == 0)
        self.assertFalse(self.host.streams or self.host.sockets or self.sink.keys or self.sink.buttons)

    async def test_timeout_and_cancelled_request_restore_admission(self):
        async def stall(*_):
            await asyncio.Event().wait()

        with patch.object(self.host.auth, "pair", side_effect=stall):
            tasks = [asyncio.create_task(self.client.post("/api/pair", headers=self.headers, json={}))
                     for _ in range(3)]
            await until(lambda: self.host.http_active == 3)
            self.assertEqual((await self.get("/")).status, 429)
            tasks[0].cancel()
            with self.assertRaises(asyncio.CancelledError):
                await tasks[0]
            await until(lambda: self.host.http_active == 2)
            self.assertEqual((await self.get("/")).status, 200)
            for result in await asyncio.gather(*tasks[1:]):
                self.assertEqual(result.status, 408)
            self.assertEqual(self.host.http_active, 0)
        await self.pair()

    async def test_http_rate_shared_by_routes_but_not_stop_or_sign_out(self):
        await self.pair()
        ws = await self.connect()
        await self.hold(ws)
        self.host.http_budget.rate = 0
        self.host.http_budget.left = 1
        self.assertEqual((await self.get("/")).status, 200)
        self.assertEqual((await self.get("/api/state")).status, 429)
        await ws.send_json(dict(type="session", command="emergency_release", id=1))
        self.assertTrue((await receive(ws, "session_ack"))["ok"])
        self.assertFalse(self.sink.keys or self.sink.buttons)
        result = await self.client.post("/api/logout", headers=self.headers, json={})
        self.assertEqual(result.status, 200)


class Site(ConsoleCase):
    async def test_auth_and_allowlisted_assets(self):
        page = await self.get("/")
        self.assertIn('id="pair"', await page.text())
        self.assertNotIn('id="screen"', await page.text())
        self.assertEqual(page.headers["Cache-Control"], "no-store")
        self.assertIn("frame-ancestors 'none'", page.headers["Content-Security-Policy"])
        self.assertEqual(page.headers["X-Frame-Options"], "DENY")
        self.assertEqual(page.headers["X-Content-Type-Options"], "nosniff")
        self.assertEqual(page.headers["Referrer-Policy"], "no-referrer")
        for path in ("/assets/app.js", "/assets/style.css"):
            self.assertEqual((await self.get(path)).status, 200)
        for path in ("/assets/README.md", "/run/connection.txt", "/index.html", "/web/index.html"):
            self.assertEqual((await self.get(path)).status, 404)
        for path in ("/api/state", "/stream.mjpg", "/ws"):
            self.assertEqual((await self.get(path)).status, 401)
        self.assertEqual((await self.client.post("/api/logout", headers=self.headers, json={})).status, 401)
        self.assertEqual(self.host.capture.viewers, 0)
        cookie = await self.pair()
        self.assertTrue(cookie["httponly"])
        self.assertFalse(cookie["secure"])
        self.assertEqual(cookie["samesite"], "Strict")
        self.assertEqual(cookie["path"], "/")
        self.assertGreaterEqual(len(cookie.value), 43)
        self.assertIn('id="screen"', await (await self.get("/")).text())
        state = await (await self.get("/api/state")).json()
        self.assertIn("frame_age_ms", state["capture"])
        self.assertEqual(state["held"], {"keys": 0, "mouse_buttons": 0})
        self.assertTrue(self.host.auth.code not in json.dumps(state) and cookie.value not in json.dumps(state))

    async def test_origins_and_forwarded_https(self):
        for headers in ({}, {"Origin": "https://other.invalid"},
                        {"Host": "other.invalid", "Origin": "http://other.invalid"}):
            result = await self.client.post("/api/pair", headers=headers, json={})
            self.assertEqual(result.status, 403)
        self.headers.update({"X-Forwarded-Proto": "https", "Origin": self.url.replace("http:", "https:")})
        cookie = await self.pair()
        self.assertTrue(cookie["secure"])
        for origin in ("https://other.invalid", "null", self.url, None):
            headers = {**self.headers, "Origin": origin}
            if not origin:
                headers.pop("Origin")
            with self.assertRaises(aiohttp.WSServerHandshakeError) as err:
                await self.client.ws_connect("/ws", headers=headers)
            self.assertEqual(err.exception.status, 403)
            response = await self.client.post("/api/logout", headers=headers, json={})
            self.assertEqual(response.status, 403)

    async def test_reject_malformed_auth_bodies(self):
        for raw, status in [(b"[]", 400), (b"{", 400), (b'{"code":1,"code":2}', 400),
                            (b" " * 1025, 413), (b"\xff", 400)]:
            r = await self.client.post("/api/pair", data=raw, headers={**self.headers,
                                       "Content-Type": "application/json"})
            self.assertEqual(r.status, status)
        self.assertFalse(self.host.auth.sessions)

    async def test_lockout(self):
        for i in range(6):
            r = await self.client.post("/api/pair", headers={**self.headers, "X-Forwarded-For": f"198.51.100.{i + 1}"},
                                       json={"code": "" if i < 5 else self.host.auth.code})
            self.assertEqual(r.status, 401 if i < 5 else 429)
            self.assertEqual(await r.json(), {"ok": False})

    async def test_revoke_inflight_logout(self):
        await self.pair()
        ws = await self.connect()
        await self.hold(ws)
        stream = await self.get("/stream.mjpg")
        self.assertEqual(stream.status, 200)
        r = await self.client.post("/api/logout", json={}, headers=self.headers)
        self.assertEqual(r.status, 200)
        self.assertEqual((await self.get("/api/state")).status, 401)
        await until(lambda: not self.host.streams and not self.host.sockets)
        self.assertFalse(self.sink.keys or self.sink.buttons)
        self.assertTrue((await stream.read()).endswith(b"--adjust--\r\n"))
        stream.close()

    async def test_expiry_ends_session(self):
        cookie = await self.pair()
        await self.hold(await self.connect())
        self.host.auth.sessions[cookie.value] = time.monotonic() - 1
        await until(lambda: not self.host.sockets)
        self.assertFalse(self.sink.keys or self.sink.buttons)
        self.assertEqual((await self.get("/api/state")).status, 401)

    async def test_tunnel_origin_and_source_limits(self):
        self.host.public_host = "offline-fixture.trycloudflare.com"
        self.headers = {"Origin": "https://" + self.host.public_host,
                        "Host": self.host.public_host, "CF-Connecting-IP": "192.0.2.1"}
        self.assertEqual((await self.get("/")).status, 403)
        self.headers["X-Forwarded-Proto"] = "https"
        self.assertEqual((await self.get("/")).status, 200)
        for _ in range(5):
            r = await self.client.post("/api/pair", headers=self.headers, json={"code": ""})
            self.assertEqual(r.status, 401)
        self.assertEqual((await self.client.post("/api/pair", headers=self.headers, json={})).status, 429)
        self.headers["CF-Connecting-IP"] = "192.0.2.2"
        cookie = await self.pair()
        self.assertTrue(cookie["secure"])
        await self.hold(await self.connect())

    async def test_rotate_ends_session(self):
        cookie = await self.pair()
        await self.hold(await self.connect())
        old = self.host.auth.code
        await self.host.rotate()
        self.assertFalse(self.host.auth.valid(cookie.value))
        self.assertTrue(old != self.host.auth.code)
        self.assertFalse(self.sink.keys or self.sink.buttons)

    async def test_stream_and_idle(self):
        await self.pair()
        for query in ("?fps=x", "?width=1&width=2", "?quality=-1", "?unknown=0"):
            self.assertEqual((await self.get("/stream.mjpg" + query)).status, 400)
        stream = await self.get("/stream.mjpg?width=855&fps=99&quality=100")
        self.assertEqual(stream.status, 200)
        self.assertEqual(stream.headers["Content-Type"], "multipart/x-mixed-replace; boundary=adjust")
        self.assertEqual(stream.headers["Cache-Control"], "no-store")
        previous = None
        for _ in range(3):
            self.assertTrue((await stream.content.readline()) == b"--adjust\r\n")
            self.assertTrue((await stream.content.readline()) == b"Content-Type: image/jpeg\r\n")
            length = int((await stream.content.readline()).split(b":")[1])
            self.assertTrue((await stream.content.readline()) == b"\r\n")
            jpeg = await stream.content.readexactly(length)
            self.assertTrue(jpeg.startswith(b"\xff\xd8") and jpeg.endswith(b"\xff\xd9"))
            self.assertTrue(jpeg != previous)
            previous = jpeg
            decoded = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
            self.assertEqual(decoded.shape[:2], (480, 854))
            self.assertTrue((await stream.content.readline()) == b"\r\n")
        state = await (await self.get("/api/state")).json()
        self.assertEqual(state["stream"]["quality"], 90)
        self.assertEqual(state["connections"]["viewers"], 1)
        self.assertGreater(state["stream"]["fps"], 0)
        stream.close()
        await until(lambda: not self.host.capture.viewers)
        await until(lambda: self.host.capture.latest is None, 3)

    async def test_capture_busy(self):
        self.host.capture.factory = lambda: (_ for _ in ()).throw(OSError())
        await self.pair()
        self.assertEqual((await self.get("/stream.mjpg")).status, 503)
        self.assertEqual(self.host.capture.viewers, 0)
        self.assertIsNone(self.host.capture.latest)

    async def test_edges_movement_release(self):
        await self.pair()
        ws = await self.connect()
        await self.hold(ws)
        await ws.send_json(DOWN)
        await ws.send_json(BUTTON)
        await ws.send_json(dict(type="mouse_move", mode="rel", dx=1000, dy=-300))
        await ws.send_json(dict(type="wheel", delta=-3))
        await ws.send_json(dict(type="ping", t=123))
        self.assertEqual((await receive(ws, "pong"))["t"], 123)
        self.assertEqual(self.sink.edges, 2)
        self.assertEqual(self.sink.position, (.25, .5))
        self.assertEqual(self.sink.travel, (127, -127))
        self.assertEqual(self.sink.scroll, -3)
        await ws.send_json({**DOWN, "action": "up"})
        await ws.send_json({**BUTTON, "down": False})
        await until(lambda: self.sink.edges == 4)
        await self.hold(ws)
        await ws.send_json({"type": "release_all"})
        self.assertEqual((await receive(ws, "released"))["reason"], "manual")
        self.assertFalse(self.sink.keys or self.sink.buttons)
        self.assertIsNotNone(self.host.relay.owner)
        self.assertGreater(self.sink.ticks, 0)

    async def test_controller_isolation_and_handoff(self):
        await self.pair()
        first = await self.connect()
        await self.hold(first)
        second = await self.connect(False)
        for msg in ({"type": "release_all"}, {**DOWN, "code": "KeyB"}):
            await second.send_json(msg)
            self.assertEqual((await receive(second, "error"))["code"], "read_only")
        self.assertEqual(self.sink.keys, {"A"})
        await first.close()
        await until(lambda: self.host.relay.owner is None)
        self.assertFalse(self.sink.keys or self.sink.buttons)
        await second.send_json(DOWN)
        self.assertEqual((await receive(second, "error"))["code"], "read_only")
        await self.hold(await self.connect())

    async def test_six_key_limit(self):
        await self.pair()
        ws = await self.connect()
        await self.arm(ws)
        for c in "ABCDEF":
            await ws.send_json({**DOWN, "code": "Key" + c})
        await until(lambda: len(self.sink.keys) == 6)
        await ws.send_json({**DOWN, "code": "KeyG"})
        self.assertEqual((await receive(ws, "error"))["code"], "key_limit")
        await receive(ws, "released")
        self.assertFalse(self.sink.keys)
        self.assertEqual(self.sink.edges, 6)

    async def test_deadman_independent_of_event_loop(self):
        await self.pair()
        ws = await self.connect()
        await self.hold(ws)
        # Block the HTTP loop. The dedicated caller must still clear the sink.
        asyncio.get_running_loop().slow_callback_duration = 2
        time.sleep(.95)
        self.assertFalse(self.sink.keys or self.sink.buttons)
        self.assertEqual((await receive(ws, "released"))["reason"], "deadman")
        self.assertIsNone(self.host.relay.owner)

    async def test_heartbeat_and_state(self):
        await self.pair()
        ws = await self.connect()
        await self.hold(ws)
        for n in range(10):
            await ws.send_json(dict(type="heartbeat", t=n))
            await asyncio.sleep(.1)
        state = await receive(ws, "state")
        self.assertTrue(state["controller"])
        self.assertTrue(self.sink.keys)
        self.assertEqual((await receive(ws, "state"))["held_buttons"], 1)

    async def test_requires_hello_and_rejects_bad_messages(self):
        await self.pair()
        ws = await self.connect(hello=False)
        await ws.send_json(DOWN)
        self.assertEqual((await receive(ws, "error"))["code"], "invalid")
        for raw in ("{", "[]", json.dumps(HELLO), json.dumps({**DOWN, "code": "Unknown"}),
                    json.dumps({**BUTTON, "down": 1}), json.dumps(dict(type="wheel", delta=20)),
                    json.dumps(dict(type="mouse_move", mode="abs", x=float("nan"), y=1))):
            ws = await self.connect()
            await self.hold(ws)
            await ws.send_str(raw)
            await receive(ws, "error")
            await receive(ws, "released")
            self.assertFalse(self.sink.keys or self.sink.buttons)
            await ws.close()
        self.assertEqual(self.host.errors, 8)

    async def test_oversized_binary_and_rate(self):
        await self.pair()
        for kind in ("oversized", "binary", "rate"):
            ws = await self.connect()
            await self.hold(ws)
            if kind == "oversized":
                await ws.send_str(" " * 9000)
            elif kind == "binary":
                await ws.send_bytes(b"{}")
            else:
                for _ in range(180):
                    await ws.send_json({"type": "heartbeat", "t": 1})
                self.assertEqual((await receive(ws, "error"))["code"], "rate_limit")
            await until(lambda: self.host.relay.owner is None)
            self.assertFalse(self.sink.keys or self.sink.buttons)
            await ws.close()

    async def test_stop_while_held(self):
        await self.pair()
        await self.hold(await self.connect())
        await self.runner.cleanup()
        self.runner = None
        self.assertFalse(self.sink.keys or self.sink.buttons)
        self.assertTrue(self.sink.closed)
