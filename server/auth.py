"""In-memory sessions and origin checks for loopback and the optional tunnel."""
from collections import defaultdict, deque
import hmac
from ipaddress import ip_address
import secrets
import time

from aiohttp import web

from .protocol import Invalid, decode

COOKIE = "oradjs"
HEADERS = {
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data: blob:; "
                               "connect-src 'self'; style-src 'self'; script-src 'self'; "
                               "frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Resource-Policy": "same-origin",
}


async def headers(request, response):
    response.headers.update(HEADERS)
    response.headers.pop("Server", None)


def denied(status):
    return web.json_response({"ok": False}, status=status)


def loopback(request):
    try:
        return ip_address(request.remote).is_loopback
    except ValueError:
        return False


def secure(request):
    return request.secure or (loopback(request) and
                              request.headers.getall("X-Forwarded-Proto", []) == ["https"])


def authorized_origin(request, public_host):
    hosts = request.headers.getall("Host", [])
    if len(hosts) != 1:
        return False
    host = hosts[0].lower()
    ip, port, *_ = request.transport.get_extra_info("sockname")
    address = f"[{ip}]" if ":" in ip else ip
    allowed = {f"{address}:{port}"}
    if ip_address(ip).is_loopback:
        allowed.add(f"localhost:{port}")
    if port == 80:
        allowed.add(address)
        if ip_address(ip).is_loopback:
            allowed.add("localhost")
    if host not in allowed and not (public_host and host == public_host
                                    and loopback(request) and secure(request)):
        return False
    origins = request.headers.getall("Origin", [])
    if origins or request.method != "GET" or request.path == "/ws":
        scheme = "https" if secure(request) else "http"
        return origins == [f"{scheme}://{host}"]
    return True


async def body(request):
    if request.content_type != "application/json" or request.headers.get("Content-Encoding"):
        raise Invalid("invalid")
    raw = await request.read()
    if len(raw) > 1024:
        raise web.HTTPRequestEntityTooLarge(max_size=1024, actual_size=len(raw))
    try:
        return decode(raw.decode("utf-8"))
    except UnicodeError:
        raise Invalid("invalid") from None


class Pairing:
    def __init__(self):
        self.sessions = {}
        self.attempts = defaultdict(deque)
        self.rotate()

    def rotate(self):
        self.code = "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(12))
        self.sessions.clear()
        self.attempts.clear()

    def valid(self, token):
        return time.monotonic() < self.sessions.get(token, 0)

    def limited(self, request, public_host, proxy=False):
        source = request.remote
        if proxy:
            if public_host and request.host.lower() == public_host and loopback(request):
                source = "proxy"
        elif public_host and request.host == public_host and loopback(request):
            try:
                source = str(ip_address(request.headers.get("CF-Connecting-IP", "")))
            except ValueError:
                pass
        now = time.monotonic()
        for key, entries in list(self.attempts.items()):
            while entries and entries[0] <= now - 60:
                entries.popleft()
            if not entries:
                del self.attempts[key]
        if source not in self.attempts and len(self.attempts) >= 512:
            return True
        recent = self.attempts[source]
        if len(recent) >= 5:
            return True
        recent.append(now)
        return False

    async def pair(self, request, public_host, proxy=False):
        if self.limited(request, public_host, proxy):
            return denied(429)
        data = await body(request)
        value = data.get("code")
        if (set(data) != {"code"} or not isinstance(value, str) or not value.isascii()
                or not hmac.compare_digest(value.upper(), self.code)):
            return denied(401)
        self.sessions = {k: t for k, t in self.sessions.items() if self.valid(k)}
        if len(self.sessions) >= 64:
            return denied(429)
        token = secrets.token_urlsafe(32)
        self.sessions[token] = time.monotonic() + 8 * 3600
        response = web.json_response({"ok": True})
        response.set_cookie(COOKIE, token, secure=secure(request), httponly=True,
                            path="/", samesite="Strict")
        return response
