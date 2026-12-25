"""Small loopback fixture. All session material stays in memory."""
import asyncio
import io
import secrets
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from aiohttp import web
from PIL import Image, ImageDraw

WEB = Path(__file__).resolve().parents[1] / "web"


@web.middleware
async def headers(request, handler):
    response = await handler(request)
    if not response.prepared:
        response.headers.update({
            "Content-Security-Policy": "default-src 'self'; img-src 'self' data: blob:; "
                "connect-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "X-Frame-Options": "DENY",
        })
    return response


class Host:
    def __init__(self):
        self.code = secrets.token_hex(5)
        self.session = secrets.token_urlsafe(32)
        self.failed = 0
        self.owner = None
        self.reject = 0
        self.age = 12
        self.confirm = True

    def paired(self, request):
        return request.cookies.get("oradjs") == self.session

    async def page(self, request):
        filename = "index.html" if self.paired(request) else "pair.html"
        return web.FileResponse(WEB / filename)

    async def asset(self, request):
        filename = request.match_info["asset"]
        if filename not in ("style.css", "app.js"):
            raise web.HTTPNotFound()
        return web.FileResponse(WEB / filename)

    async def pair(self, request):
        if request.headers.get("Origin") != self.base:
            raise web.HTTPForbidden()
        if (await request.json()).get("code") != self.code:
            self.failed += 1
            return web.json_response({"ok": False}, status=429 if self.failed >= 2 else 401)
        result = web.json_response({"ok": True})
        result.set_cookie("oradjs", self.session, httponly=True, samesite="Strict")
        return result

    async def logout(self, request):
        result = web.json_response({"ok": True})
        result.del_cookie("oradjs")
        return result

    async def state(self, request):
        if not self.paired(request):
            raise web.HTTPUnauthorized()
        if self.reject:
            self.reject -= 1
            raise web.HTTPServiceUnavailable()
        return web.json_response({"ok": True, "capture": {"fps": 30, "frame_age_ms": self.age},
                                  "stream": {"fps": 20}})

    async def video(self, request):
        if not self.paired(request):
            raise web.HTTPUnauthorized()
        w = int(request.query["width"])
        h = (w * 9 // 16) & ~1
        frame = Image.new("RGB", (w, h), "#152432")
        draw = ImageDraw.Draw(frame)
        for x in range(0, w, 64):
            draw.line((x, 0, x, h), "#253849")
        for y in range(0, h, 64):
            draw.line((0, y, w, y), "#253849")
        draw.ellipse((w//2-80, h//2-80, w//2+80, h//2+80), outline="#94a8c5", width=2)
        draw.text((w//2, h//2), "Test frame", fill="white", anchor="mm", font_size=19)
        jpg = io.BytesIO()
        frame.save(jpg, "JPEG", quality=int(request.query["quality"]))
        part = (b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: " +
                str(jpg.tell()).encode() + b"\r\n\r\n" + jpg.getvalue() + b"\r\n")
        response = web.StreamResponse(headers={"Content-Type": "multipart/x-mixed-replace; boundary=frame"})
        await response.prepare(request)
        with suppress(ConnectionError):
            while request.transport is not None:
                await response.write(part)
                await asyncio.sleep(.1)
        return response

    async def ws(self, request):
        if not self.paired(request) or request.headers.get("Origin") != self.base:
            raise web.HTTPForbidden()
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        last_state = 0
        try:
            async for event in ws:
                msg = event.json()
                kind = msg["type"]
                if kind == "hello":
                    if self.owner is None:
                        self.owner = ws
                    await ws.send_json({"type": "hello", "controller": self.owner is ws,
                                        "ok": True, "version": 1, "deadman_ms": 800})
                elif kind == "ping":
                    await ws.send_json({"type": "pong", "t": msg["t"]})
                elif kind == "heartbeat" and msg["t"] - last_state > 250:
                    last_state = msg["t"]
                    await ws.send_json({"type": "state", "controller": self.owner is ws,
                                        "capture_fps": 30, "stream_fps": 20,
                                        "frame_age_ms": self.age})
                elif kind == "release_all" and ws is self.owner and self.confirm:
                    await ws.send_json({"type": "released", "reason": "manual"})
        finally:
            if self.owner is ws:
                self.owner = None
        return ws


@asynccontextmanager
async def mock_host():
    host = Host()
    app = web.Application(middlewares=[headers])
    app.add_routes([web.get("/", host.page), web.get("/assets/{asset}", host.asset),
                    web.post("/api/pair", host.pair), web.post("/api/logout", host.logout),
                    web.get("/api/state", host.state), web.get("/stream.mjpg", host.video),
                    web.get("/ws", host.ws)])
    runner = web.AppRunner(app, access_log=None, shutdown_timeout=1)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        host.base = f"http://127.0.0.1:{runner.addresses[0][1]}"
        yield host
    finally:
        await runner.cleanup()
