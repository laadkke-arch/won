"""Run only against an isolated fixture we start ourselves, with synthetic video and input."""
import argparse
import asyncio
import json
import secrets
import time
import traceback
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import async_playwright

from mock_host import mock_host


async def until(test, seconds=4):
    deadline = time.monotonic() + seconds
    while not test():
        if time.monotonic() >= deadline:
            raise TimeoutError()
        await asyncio.sleep(.025)


def passed(name):
    print("PASS", name, flush=True)


class Wire:
    def __init__(self, page):
        self.sent = []
        self.received = []
        self.attempts = []
        self.urls = []
        self.failures = []
        page.on("request", self.request)
        page.on("websocket", self.socket)
        page.on("pageerror", lambda _: self.failures.append("page error"))
        page.on("console", self.console)

    def request(self, request):
        self.urls.append(request.url)
        if urlsplit(request.url).path == "/api/state":
            self.attempts.append(time.monotonic())

    def socket(self, ws):
        self.urls.append(ws.url)
        ws.on("framesent", lambda data: self.sent.append(json.loads(data)))
        ws.on("framereceived", lambda data: self.received.append(json.loads(data)))

    def console(self, event):
        if "content security policy" in event.text.lower():
            self.failures.append("CSP")

    def sent_for(self, kind):
        return [m for m in self.sent if m["type"] == kind]

    def received_for(self, kind):
        return [m for m in self.received if m["type"] == kind]

    def safe(self, host):
        for url in self.urls:
            parts = urlsplit(url)
            assert parts.netloc == urlsplit(host.base).netloc or parts.scheme == "data"
            assert host.code not in url and not parts.fragment
            if parts.path != "/stream.mjpg":
                assert not parts.query
        assert not self.failures


async def pair(page, host, previews):
    wire = Wire(page)
    response = await page.goto(host.base, wait_until="domcontentloaded")
    assert response.status == 200
    await page.wait_for_selector('input[type="password"]')
    assert not await page.locator("#surface, img, video, #role").count()
    assert not any(urlsplit(url).path in ("/api/state", "/ws", "/stream.mjpg") for url in wire.urls)
    if previews:
        await page.screenshot(path=previews / "pair.png")
    for status in [401, 429]:
        async with page.expect_response("**/api/pair") as event:
            await page.fill('input[type="password"]', secrets.token_hex(6))
            await page.press('input[type="password"]', "Enter")
        res = await event.value
        assert res.status in ((400, 401, 403) if status == 401 else (429,))
        await page.wait_for_selector('[role="alert"]:not(:empty)')
        assert await page.input_value('input[type="password"]') == ""
        if status == 429:
            assert "minute" in await page.inner_text('[role="alert"]')
    await page.fill('input[type="password"]', host.code)
    await page.press('input[type="password"]', "Enter")
    await page.wait_for_selector("#surface")
    assert page.url == host.base + "/"
    assert await page.evaluate("document.cookie === '' && !localStorage.length && !sessionStorage.length")
    cookies = await page.context.cookies()
    assert any(c["name"] == "oradjs" and c["httpOnly"] and c["sameSite"] == "Strict" for c in cookies)
    wire.safe(host)
    passed("minimal unauthenticated view, pairing errors, cookie, URL and browser storage")
    return wire


async def ready(page):
    await page.wait_for_selector("#arm:enabled")
    await page.wait_for_selector("#screen:visible")
    assert await page.locator("#screen").evaluate("img => img.naturalWidth > 0")


async def enable(page):
    await ready(page)
    await page.click("#arm")
    await page.wait_for_selector("#surface.active")


async def video(page, wire, previews):
    await ready(page)
    await page.wait_for_selector('#rtt:has-text("ms")')
    await until(lambda: len(wire.sent_for("heartbeat")) >= 2)
    assert await page.inner_text("#role") == "Controller"
    assert wire.sent[0] == {"type": "hello", "client": "adjust", "version": 1}
    assert len(wire.sent_for("heartbeat")) >= 2
    assert "fps" in await page.inner_text("#capture")
    assert "fps" in await page.inner_text("#stream")
    assert "ms" in await page.inner_text("#age")
    for size in [(1280, 800), (390, 844), (1024, 550), (320, 640)]:
        await page.set_viewport_size({"width": size[0], "height": size[1]})
        await page.wait_for_timeout(90)
        assert await page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if previews and size[0] in (1280,390):
            await page.screenshot(path=previews / f"screen-{size[0]}.png")
    await page.set_viewport_size({"width": 1280, "height": 800})
    for label, width, fps, quality in [("medium",1280,20,75), ("low",854,12,60),
                                       ("high",1920,25,85), ("medium",1280,20,75)]:
        if await page.input_value("#quality") != label:
            await page.select_option("#quality", label)
        await ready(page)
        src = await page.get_attribute("#screen", "src")
        assert src == f"/stream.mjpg?width={width}&fps={fps}&quality={quality}"
    await page.click("#full")
    await page.wait_for_selector('#full[aria-pressed="true"]')
    await page.click("#full")
    await page.wait_for_selector('#full[aria-pressed="false"]')
    passed("hello, heartbeat, RTT, MJPEG, four viewport sizes, all presets and fullscreen")


async def keyboard(page, wire):
    await page.keyboard.press("a")
    assert not wire.sent_for("key")
    await enable(page)
    await page.keyboard.down("ShiftRight")
    await page.keyboard.down("ControlLeft")
    await page.keyboard.down("ArrowUp")
    await page.keyboard.down("ArrowUp")
    assert await page.inner_text("#keys") == "3"
    await page.keyboard.up("ArrowUp")
    await page.keyboard.up("ControlLeft")
    await page.keyboard.up("ShiftRight")
    await until(lambda: len(wire.sent_for("key")) >= 6)
    assert [(msg["code"], msg["action"]) for msg in wire.sent_for("key")] == [
        ("ShiftRight", "down"), ("ControlLeft", "down"), ("ArrowUp", "down"),
        ("ArrowUp", "up"), ("ControlLeft", "up"), ("ShiftRight", "up")]
    assert await page.inner_text("#keys") == "0"
    await page.keyboard.press("Tab")
    await page.wait_for_selector("#surface:not(.active)")
    assert not any(m["code"] == "Tab" for m in wire.sent_for("key"))
    passed("keyboard focus, left/right modifiers, repeat suppression, transitions and Tab exit")


async def absolute(page, wire):
    await enable(page)
    for width, height in [(1280,800), (600,820)]:
        await page.set_viewport_size({"width":width, "height":height})
        await page.wait_for_timeout(100)
        rect = await page.locator("#screen").bounding_box()
        cx = rect["x"] + rect["width"]/2
        cy = rect["y"] + rect["height"]/2
        w = min(rect["width"], rect["height"] * 16 / 9)
        h = w * 9 / 16
        x, y = cx - w/4, cy + h/4
        before = len(wire.sent_for("mouse_button"))
        if width == 1280:
            assert w < rect["width"] - 10
            await page.mouse.click(rect["x"]+3, cy)
        else:
            assert h < rect["height"] - 10
            await page.mouse.click(cx, rect["y"]+3)
        await page.mouse.move(x, y)
        await page.wait_for_timeout(50)
        last = wire.sent_for("mouse_move")[-1]
        assert last["mode"] == "abs" and abs(last["x"]-.25) < .01 and abs(last["y"]-.75) < .01
        for button in ("left", "right", "middle"):
            await page.mouse.down(button=button)
            assert await page.inner_text("#buttons") == "1"
            await page.mouse.up(button=button)
        await until(lambda: len(wire.sent_for("mouse_button")) >= before+6)
        events = wire.sent_for("mouse_button")[before:]
        assert [(m["button"], m["down"]) for m in events] == [
            (button, down) for button in ("left", "right", "middle") for down in (True, False)]
        assert all(abs(m["x"]-.25) < .01 and abs(m["y"]-.75) < .01 for m in events)
        await page.mouse.down()
        await page.mouse.move(0, 0)
        await page.mouse.up()
        await until(lambda: len(wire.sent_for("mouse_button")) >= before+8)
        last = wire.sent_for("mouse_button")[-1]
        assert not last["down"] and last["x"] == 0 and last["y"] == 0
        assert await page.inner_text("#buttons") == "0"

    await page.set_viewport_size({"width":1280, "height":800})
    await page.wait_for_timeout(100)
    await page.locator("#surface").hover()
    await page.mouse.wheel(0, 100)
    await page.mouse.wheel(0, -2200)
    await until(lambda: len(wire.sent_for("wheel")) >= 2)
    assert [m["delta"] for m in wire.sent_for("wheel")] == [-1, 10]
    assert await page.locator("#surface").evaluate("""el =>
        !el.dispatchEvent(new MouseEvent('contextmenu', {cancelable:true}))""")
    await page.wait_for_timeout(50)
    before = len(wire.sent_for("mouse_move"))
    await page.locator("#surface").evaluate("""el => {
      const r = el.getBoundingClientRect();
      for (let i=0; i<50; ++i) el.dispatchEvent(new MouseEvent('mousemove',
        {bubbles:true, clientX:r.x+r.width/2+i-49, clientY:r.y+r.height/2}));
    }""")
    await until(lambda: len(wire.sent_for("mouse_move")) > before)
    batch = wire.sent_for("mouse_move")[before:]
    assert len(batch) == 1 and abs(batch[0]["x"]-.5) < .01
    passed("both letterbox axes, all mouse buttons, drag release, wheel bounds, context menu and latest move")


async def releases(page, wire):
    for action in ("stop", "escape", "blur", "hidden", "pagehide"):
        if action != "stop":
            await enable(page)
        before = len(wire.sent_for("release_all"))
        await page.keyboard.down("KeyA")
        await page.locator("#surface").hover()
        await page.mouse.down()
        assert await page.inner_text("#keys") == await page.inner_text("#buttons") == "1"
        if action == "stop":
            await page.click("#stop")
        elif action == "escape":
            await page.keyboard.press("Escape")
        elif action == "hidden":
            await page.evaluate("""() => {
              Object.defineProperty(document, 'hidden', {configurable:true, value:true});
              document.dispatchEvent(new Event('visibilitychange'));
              delete document.hidden;
            }""")
        else:
            await page.evaluate("name => window.dispatchEvent(new Event(name))", action)
        await until(lambda: len(wire.sent_for("release_all")) > before)
        await page.wait_for_selector("#surface:not(.active)")
        assert await page.inner_text("#keys") == await page.inner_text("#buttons") == "0"
        await page.keyboard.up("KeyA")
        await page.mouse.up()
        if action == "pagehide":
            assert await page.inner_text("#link") == "Disconnected"
            await page.click("#retry")
            await ready(page)
        else:
            await page.wait_for_selector('#notice:has-text("Host sent release")')
        assert "active" not in await page.locator("#surface").evaluate("s => Array.from(s.classList)")
    passed("release and clear held inputs on STOP, Escape, blur, hidden page and pagehide")


async def relative(page, wire):
    await page.click("#rel")
    await enable(page)
    assert await page.evaluate("document.pointerLockElement === document.getElementById('surface')")
    await page.locator("#surface").evaluate("""el => {
      for (const n of [8, 7]) el.dispatchEvent(new MouseEvent('mousemove',
        {bubbles:true, movementX:n, movementY:-2}));
    }""")
    await until(lambda: any(m.get("mode") == "rel" for m in wire.sent_for("mouse_move")))
    assert any(m.get("dx") == 15 and m.get("dy") == -4 for m in wire.sent_for("mouse_move"))
    before = len(wire.sent_for("mouse_button"))
    await page.mouse.down()
    await page.mouse.up()
    await until(lambda: len(wire.sent_for("mouse_button")) >= before + 2)
    assert all("x" not in m and "y" not in m for m in wire.sent_for("mouse_button")[before:])
    await page.evaluate("document.exitPointerLock()")
    await page.wait_for_selector("#surface:not(.active)")
    await page.click("#abs")
    passed("pointer lock, summed relative motion, position-free click and automatic release on unlock")


async def recovery(page, wire, host):
    await enable(page)
    await page.keyboard.down("KeyB")
    host.age = 3100
    await page.wait_for_selector("#surface:not(.active)")
    assert await page.is_disabled("#arm") and await page.is_visible("#error")
    assert await page.inner_text("#keys") == "0"
    host.age = 15
    await page.keyboard.up("KeyB")
    await enable(page)
    await page.keyboard.down("ControlRight")
    # Playwright's frame observer can lag behind completion of keyboard.down.
    await until(lambda: wire.sent_for("key")[-1] ==
                {"type":"key", "code":"ControlRight", "action":"down"})
    count = len(wire.attempts)
    before = len(wire.sent_for("key"))
    host.reject = 2
    start = time.monotonic()
    await host.owner.close()
    await page.wait_for_selector('#link:has-text("Reconnecting")')
    assert await page.inner_text("#keys") == "0"
    assert await page.is_hidden("#screen")
    await page.keyboard.up("ControlRight")
    await ready(page)
    attempts = wire.attempts[count:]
    assert len(attempts) == 3
    assert attempts[0]-start >= .4 and attempts[1]-attempts[0] >= .9 and attempts[2]-attempts[1] >= 1.9
    assert not await page.is_visible("#surface.active")
    assert len(wire.sent_for("key")) == before
    passed("stale capture and WS loss pause input, clear holds and back off for 0.5, 1 and 2 s without replay")


async def handoff(page, other, host):
    observer = Wire(other)
    await other.goto(host.base, wait_until="domcontentloaded")
    await other.wait_for_selector('#role:has-text("Read-only")')
    await other.wait_for_selector("#screen:visible")
    assert not await other.is_visible("#arm")
    await other.click("#surface")
    await other.keyboard.press("Enter")
    await other.keyboard.press("KeyA")
    await other.mouse.wheel(0, 100)
    assert await other.is_disabled("#stop")
    await other.wait_for_timeout(250)
    assert all(m["type"] in {"hello", "heartbeat", "ping"} for m in observer.sent)
    await page.click("#help")
    await page.click("#disconnect")
    await page.wait_for_selector('#link:has-text("Disconnected")')
    await other.wait_for_timeout(200)
    if await other.is_visible("#retry"):
        await other.click("#retry")
    await ready(other)
    assert await other.inner_text("#role") == "Controller"
    assert not await other.is_visible("#surface.active")
    await enable(other)
    await other.keyboard.press("KeyA")
    await until(lambda: len(observer.sent_for("key")) == 2)
    observer.safe(host)
    passed("read-only isolation, controller disconnect and explicit handoff")


async def end_session(page, other):
    await page.click("#retry")
    await page.wait_for_selector('#role:has-text("Read-only")')
    await page.wait_for_selector("#screen:visible")
    await other.click("#help")
    await other.click("#logout")
    await other.wait_for_selector('input[type="password"]')
    assert not await other.context.cookies()
    await page.wait_for_selector('#link:has-text("Pairing required")')
    assert await page.is_hidden("#screen")
    await page.click("#retry")
    await page.wait_for_selector('input[type="password"]')
    passed("logout, authentication expiry, no residual display and re-pair route")

async def server_release(page, wire, host):
    await enable(page)
    await page.keyboard.down("KeyA")
    await host.owner.send_json({"type":"released", "reason":"timeout"})
    await page.wait_for_selector("#surface:not(.active)")
    assert await page.inner_text("#keys") == "0"
    await page.keyboard.up("KeyA")
    await enable(page)
    host.confirm = False
    await page.click("#stop")
    await page.wait_for_selector('#notice:has-text("Release requested")')
    assert await page.is_disabled("#arm")
    await page.wait_for_selector('#error:has-text("Release unconfirmed")')
    assert await page.is_hidden("#screen") and await page.is_disabled("#arm")
    host.confirm = True
    await page.click("#retry")
    await ready(page)
    assert not await page.is_visible("#surface.active")
    passed("host-initiated release, missing confirmation and safe reconnection")



async def audit(args):
    previews = Path(__file__).parent / ".runtime" / "tmp" if args.previews else None
    async with mock_host() as host, async_playwright() as pw:
        browser = await pw.chromium.launch()
        print("Chromium", browser.version, "mock")
        try:
            context = await browser.new_context(viewport={"width":1280, "height":800})
            context.set_default_timeout(6500)
            page = await context.new_page()
            wire = await pair(page, host, previews)
            await video(page, wire, previews)
            await keyboard(page, wire)
            await absolute(page, wire)
            await releases(page, wire)
            await relative(page, wire)
            await recovery(page, wire, host)
            await server_release(page, wire, host)
            other = await context.new_page()
            await handoff(page, other, host)
            await end_session(page, other)
            wire.safe(host)
            passed("no page exceptions, CSP errors, external requests or private URL fields")
            await context.close()
        finally:
            await browser.close()


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("--previews", action="store_true", help="save only empty-form and mock screenshots locally")
    try:
        asyncio.run(audit(args.parse_args()))
    except Exception as exc:
        # Do not emit browser call logs, which may include submitted form data.
        print("FAIL", type(exc).__name__)
        for line in traceback.extract_tb(exc.__traceback__):
            if Path(line.filename).parent == Path(__file__).parent:
                print(Path(line.filename).name, line.name, line.lineno)
        raise SystemExit(1) from None
