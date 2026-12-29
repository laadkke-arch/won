"""Local web assets, session lifecycle, bounded MJPEG and WebSocket handlers."""
import asyncio
from contextlib import AsyncExitStack
from dataclasses import dataclass, field
import logging
from pathlib import Path
import re
import secrets
import time

from aiohttp import WSMsgType, web
import cv2

from .auth import COOKIE, Pairing, authorized_origin, body, denied, headers
from .capture import Capture, Synthetic, UVC, scaled_height
from .devices import Bridge, FakeHID
from .engine import FakeEngine
from .protocol import Invalid, LIMITS, parse, require
from .relay import Peer, Relay
from .sequence import SEQUENCE

WEB = Path(__file__).resolve().parent.parent / "web"
log = logging.getLogger("adjust")
SESSION = web.RequestKey("session", str | None)


@dataclass(eq=False)
class Stream:
    token: str
    width: int
    fps: int
    quality: int
    rate: float = 0
    last: float = 0
    revoked: asyncio.Event = field(default_factory=asyncio.Event)

    def fresh(self):
        return bool(self.last and not self.revoked.is_set() and time.monotonic() - self.last < 2)

    def frame_sent(self):
        now = time.monotonic()
        if self.last and now > self.last:
            fps = 1 / (now - self.last)
            self.rate = fps if not self.rate else self.rate * .9 + .1 * fps
        self.last = now


def options(request, token):
    q = request.query
    require(q.keys() <= {"width", "fps", "quality", "view"} and len(q) == len(set(q)))

    def param(key, default, low, high):
        value = q.get(key, str(default))
        require(re.fullmatch("[0-9]{1,6}", value))
        return min(high, max(low, int(value)))

    return Stream(token, param("width", 1280, 320, 1920) & ~1,
                  param("fps", 20, 1, 25), param("quality", 75, 40, 90))


class Budget:
    def __init__(self, rate=LIMITS["messages_per_second"], burst=LIMITS["burst"]):
        self.rate = rate
        self.left = self.burst = burst
        self.updated = time.monotonic()

    def take(self):
        now = time.monotonic()
        self.left = min(self.burst, self.left + (now - self.updated) * self.rate)
        self.updated = now
        if self.left < 1:
            return False
        self.left -= 1
        return True


async def send(ws, kind, **fields):
    async with asyncio.timeout(.4):
        await ws.send_json(dict(type=kind, **fields))


class Console:
    def __init__(self, sink, source=Synthetic, deadman_ms=800, *, engine=None,
                 http_limit=24, http_timeout=5):
        if (type(http_limit) is not int or not 2 <= http_limit <= 256 or
                type(http_timeout) not in (int, float) or not 0 < http_timeout <= 30):
            raise ValueError("invalid HTTP limits")
        self.limits = dict(LIMITS, http_limit=http_limit, http_timeout=http_timeout,
                           http_per_second=60)
        self.http_active = 0
        self.http_budget = Budget(self.limits["http_per_second"], self.limits["http_per_second"])
        self.auth = Pairing()
        self.public_host = None
        self.proxy = False
        self.features = ["key_sequence"] if sink is not None else []
        self.capture = Capture(source)
        self.relay = Relay(sink, deadman_ms, engine=engine, capture_ready=self.capture.ready)
        self.capture.keep_alive = lambda: self.relay.session.snapshot["state"] in (
            "starting", "running", "paused", "stopping")
        self.modes = dict(
            capture="synthetic" if source is Synthetic else "uvc" if source is UVC else "local",
            manual="off" if sink is None else "fake" if type(sink) is FakeHID else
                   "physical" if type(sink) is Bridge else "local",
            engine="fake" if type(self.relay.session.engine) is FakeEngine else "local")
        self.sockets = {}
        self.streams = set()
        self.errors = 0
        self.closing = False
        self.app = web.Application(client_max_size=1024, middlewares=[self.check])
        self.app.on_response_prepare.append(headers)
        self.app.on_startup.append(self.start)
        self.app.on_shutdown.append(self.shutdown)
        router = self.app.router
        router.add_get("/", self.asset, allow_head=False)
        router.add_get("/assets/{file:app[.]js|style[.]css|keys[.]js|hud[.]js|diag[.]js|bridge[.]js}",
                       self.asset, allow_head=False)
        router.add_post("/api/pair", self.pair)
        router.add_post("/api/logout", self.logout)
        router.add_get("/api/state", self.state, allow_head=False)
        router.add_get("/stream.mjpg", self.stream, allow_head=False)
        router.add_get("/ws", self.websocket, allow_head=False)

    async def start(self, app):
        await self.relay.start()
        self.capture.start()

    async def shutdown(self, app):
        self.closing = True
        log.info("shutdown_started")
        self.auth.sessions.clear()
        try:
            async with AsyncExitStack() as cleanup:
                cleanup.push_async_callback(self.capture.stop)
                cleanup.push_async_callback(self.disconnect)
                await self.relay.stop()
        except BaseException:
            log.error("shutdown_failed")
            raise
        log.info("shutdown_complete")

    async def rotate(self):
        self.auth.rotate()
        await self.disconnect()

    async def disconnect(self, token=None):
        for stream in self.streams:
            if token is None or stream.token == token:
                stream.revoked.set()
        close = []
        for peer, (session, ws) in list(self.sockets.items()):
            if token is None or session == token:
                if self.relay.owner is peer:
                    await self.relay.call(peer, ("detach",))
                close.append(ws.close(code=1001))
        if close:
            await asyncio.gather(*close, return_exceptions=True)

    @web.middleware
    async def check(self, request, handler):
        if self.closing:
            return denied(503)
        if not authorized_origin(request, self.public_host):
            return denied(403)
        if request.query_string and request.path != "/stream.mjpg":
            return denied(400)
        token = request.cookies.get(COOKIE)
        request[SESSION] = token if self.auth.valid(token) else None
        if request.path in ("/api/logout", "/api/state", "/stream.mjpg", "/ws") and not request[SESSION]:
            return denied(401)
        # No wait queue. Keep the last slot for authenticated sign-out.
        # Existing sockets, relay deadlines and host cleanup need no new slot.
        logout = request.path == "/api/logout" and request.method == "POST"
        if (self.http_active >= self.limits["http_limit"] - (0 if logout else 1)
                or (not logout and not self.http_budget.take())):
            return denied(429)
        self.http_active += 1
        try:
            if request.method == "POST":
                async with asyncio.timeout(self.limits["http_timeout"]):
                    return await handler(request)
            return await handler(request)
        except Invalid:
            return denied(400)
        except web.HTTPRequestEntityTooLarge:
            return denied(413)
        except TimeoutError:
            return denied(408)
        finally:
            self.http_active -= 1

    async def asset(self, request):
        name = request.match_info.get("file") or ("index.html" if request[SESSION] else "pair.html")
        mime = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"}
        path = WEB / name
        return web.Response(body=path.read_bytes(), content_type=mime[path.suffix], charset="utf-8")

    async def pair(self, request):
        response = await self.auth.pair(request, self.public_host, self.proxy)
        if response.status == 200 and request[SESSION]:
            self.auth.sessions.pop(request[SESSION], None)
            await self.disconnect(request[SESSION])
        log.info("pair_%d", response.status)
        return response

    async def logout(self, request):
        require(await body(request) == {})
        self.auth.sessions.pop(request[SESSION], None)
        await self.disconnect(request[SESSION])
        log.info("logout_complete")
        response = web.json_response({"ok": True})
        response.del_cookie(COOKIE, path="/")
        return response

    def extensions(self):
        return {"features": self.features, **({"sequence": SEQUENCE} if self.features else {})}

    def summary(self, token):
        capture = self.capture.stats()
        stream = next((s for s in self.streams if s.token == token), None)
        width, quality = (stream.width, stream.quality) if stream else (1280, 75)
        height = scaled_height(capture["width"], capture["height"], width) if capture["width"] else 0
        fps = round(stream.rate, 1) if stream and stream.fresh() else 0
        owner = self.relay.owner
        active = owner is not None and not owner.revoked
        release_status = self.relay.release_status
        keys, buttons = self.relay.held
        return dict(ok=True, version=1, capture=capture, modes=self.modes,
                    release_status=release_status, manual=self.relay.manual(),
                    stream=dict(width=width, height=height, fps=fps, quality=quality),
                    controller=dict(active=active, available=release_status == "sent" and not self.relay.failed),
                    connections=dict(viewers=len(self.streams), controllers=int(active)),
                    held=dict(keys=keys, mouse_buttons=buttons), deadman_ms=self.relay.deadman_ms,
                    limits=self.limits, errors=self.errors, session=self.relay.session.snapshot,
                    **self.extensions())

    async def state(self, request):
        return web.json_response(self.summary(request[SESSION]))

    async def stream(self, request):
        stream = options(request, request[SESSION])
        if len(self.streams) >= LIMITS["streams"]:
            return denied(429)
        if "view" in request.query:
            # Bind only within the same authenticated session and socket.
            # A replacement stream must deliver a new frame of its own.
            owner = self.relay.owner
            require(owner is not None and not owner.revoked and
                    request.query["view"] == str(owner.view_id) and
                    owner in self.sockets and self.sockets[owner][0] == stream.token)
            owner.view_ready = stream.fresh
        self.streams.add(stream)
        self.capture.join()
        response = web.StreamResponse(headers={
            "Content-Type": "multipart/x-mixed-replace; boundary=adjust",
            "X-Accel-Buffering": "no",
        })
        seq = 0
        try:
            while self.auth.valid(stream.token) and not self.closing:
                when = time.monotonic()
                seq, jpeg = await self.capture.jpeg(seq, stream.width, stream.quality)
                if not self.auth.valid(stream.token) or self.closing:
                    if not response.prepared:
                        return denied(401)
                    break
                part = (b"--adjust\r\nContent-Type: image/jpeg\r\nContent-Length: "
                        + str(len(jpeg)).encode() + b"\r\n\r\n" + jpeg + b"\r\n")
                async with asyncio.timeout(2):
                    if not response.prepared:
                        await response.prepare(request)
                    await response.write(part)
                del jpeg, part
                stream.frame_sent()
                try:
                    await asyncio.wait_for(stream.revoked.wait(), max(0, when + 1 / stream.fps - time.monotonic()))
                except TimeoutError:
                    pass
            if response.prepared:
                async with asyncio.timeout(.5):
                    await response.write(b"--adjust--\r\n")
                    await response.write_eof()
        except (OSError, cv2.error, TimeoutError):
            if response.prepared and request.transport:
                request.transport.close()
        finally:
            stream.revoked.set()
            self.capture.leave()
            self.streams.discard(stream)
        return response if seq else denied(503)

    async def websocket(self, request):
        if len(self.sockets) >= LIMITS["sockets"]:
            return denied(429)
        token, peer = request[SESSION], Peer(view_id=secrets.randbelow(2**52) + 1)
        ws = web.WebSocketResponse(compress=False, max_msg_size=LIMITS["message_bytes"],
                                   autoclose=False, autoping=False, timeout=.5)
        self.sockets[peer] = token, ws
        try:
            async with asyncio.timeout(self.limits["http_timeout"]):
                await ws.prepare(request)
            if not self.auth.valid(token):
                return ws
            await self.conversation(ws, token, peer)
        except Invalid as exc:
            self.errors += 1
            was_owner = self.relay.owner is peer
            released = await self.relay.call(peer, ("detach",))
            if not ws.closed:
                try:
                    await send(ws, "error", code=str(exc), message="Request rejected")
                    if was_owner and released == "ok":
                        await send(ws, "released", reason="protocol")
                except (ConnectionError, TimeoutError):
                    pass
        except TimeoutError:
            if not ws.prepared:
                return denied(408)
        except ConnectionError:
            pass
        finally:
            self.sockets.pop(peer, None)
            if peer.viewer:
                log.info("viewer_lost")
            # A cancelled handshake can have a pending controller claim.
            await self.relay.call(peer, ("detach",))
            if ws.prepared and not ws.closed:
                await ws.close()
        return ws

    async def send_state(self, ws, token, peer):
        info = self.summary(token)
        controller = self.relay.owner is peer and not peer.revoked
        extra = {}
        if controller:
            # Manual readiness also depends on session state. Report stream
            # progress independently so a paused controller can assess Resume.
            view = peer.view_ready
            extra["view_ready"] = bool(view is not None and view() and self.capture.ready())
        await send(ws, "state", controller=controller,
                   release_status=info["release_status"], session=info["session"], manual=info["manual"],
                   capture_fps=info["capture"]["fps"], frame_age_ms=info["capture"]["frame_age_ms"],
                   stream_fps=info["stream"]["fps"], held_keys=info["held"]["keys"],
                   held_buttons=info["held"]["mouse_buttons"], **extra)
        return info["session"]["seq"]

    async def conversation(self, ws, token, peer):
        budget = Budget()
        ready = controller = False
        session_seq = -1
        last = next_state = time.monotonic()
        while not ws.closed and self.auth.valid(token):
            now = time.monotonic()
            if peer.revoked:
                if peer.revoked == "deadman":
                    # Revocation precedes the device call. Wait for this peer's
                    # write outcome, never a subsequent controller's release.
                    if peer.release_status == "pending":
                        await self.send_state(ws, token, peer)
                        async with asyncio.timeout(1):
                            while peer.release_status == "pending":
                                await asyncio.sleep(.01)
                    if peer.release_status == "sent":
                        await send(ws, "released", reason=peer.revoked)
                    else:
                        await send(ws, "error", code="release_failed", message="Release unconfirmed")
                elif peer.revoked == "fault":
                    await send(ws, "error", code="unavailable", message="Control unavailable")
                break
            if now - last > (10 if ready else 4):
                break
            if peer.sequence_done is not None:
                await send(ws, "sequence_done", **peer.sequence_done)
                peer.sequence_done = None
            if ready and (now >= next_state or self.relay.session.snapshot["seq"] != session_seq):
                session_seq = await self.send_state(ws, token, peer)
                next_state = now + .5
            try:
                msg = await ws.receive(timeout=.05)
            except TimeoutError:
                continue
            if msg.type in (WSMsgType.CLOSE, WSMsgType.CLOSING, WSMsgType.CLOSED, WSMsgType.ERROR):
                break
            require(budget.take(), "rate_limit")
            if msg.type == WSMsgType.PING:
                async with asyncio.timeout(.4):
                    await ws.pong(msg.data)
                continue
            if msg.type == WSMsgType.PONG:
                continue
            require(msg.type == WSMsgType.TEXT)
            command = parse(msg.data)
            kind = command[0]
            last = time.monotonic()
            if not self.auth.valid(token) or peer.revoked:
                continue
            if not ready:
                require(kind == "hello")
                controller = await self.relay.call(peer, command) == "controller"
                ready = True
                await send(ws, "hello", version=1, ok=True, controller=controller,
                           view_id=peer.view_id if controller else None, manual=self.relay.manual(),
                           modes=self.modes, release_status=self.relay.release_status,
                           limits=self.limits, deadman_ms=self.relay.deadman_ms,
                           session=self.relay.session.snapshot, **self.extensions())
                continue
            require(kind != "hello")
            if controller:
                result = await self.relay.call(peer, command)
                if peer.revoked:
                    continue
                if kind == "key_sequence" and isinstance(result, dict):
                    await send(ws, "sequence_ack", **result)
                    continue
                if kind == "session" and isinstance(result, dict):
                    await send(ws, "session_ack", **result, release_status=self.relay.release_status,
                               session=self.relay.session.snapshot)
                    continue
                if kind == "enable_input":
                    await send(ws, "manual_ack", ok=result == "ok",
                               reason=None if result == "ok" else result, manual=self.relay.manual())
                    continue
                if result in ("session_active", "input_disabled", "capture_unavailable", "view_unavailable"):
                    await send(ws, "error", code=result, message="Manual input unavailable")
                    continue
                if result == "key_limit":
                    self.errors += 1
                    await send(ws, "error", code=result, message="Key limit exceeded")
                    await send(ws, "released", reason=result)
                    continue
                require(result == "ok", "unavailable")
            elif kind == "session":
                log.info("viewer_session_rejected")
                snapshot = self.relay.session.snapshot
                await send(ws, "session_ack", id=command[2], command=command[1], ok=False,
                           reason="read_only", seq=snapshot["seq"], session=snapshot,
                           at_ms=time.time_ns() // 1_000_000)
                continue
            elif kind not in ("heartbeat", "ping"):
                await send(ws, "error", code="read_only", message="Viewer only")
                continue
            if kind == "release_all":
                await send(ws, "released", reason="manual")
            elif kind == "ping":
                await send(ws, "pong", t=command[1], server_time_ms=int(time.time() * 1000))
