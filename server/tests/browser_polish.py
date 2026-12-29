"""Operator walk and performance budgets on a private synthetic loopback site."""
import asyncio
from contextlib import contextmanager
from io import BytesIO
from pathlib import Path
import time
import traceback
from unittest.mock import patch

from aiohttp import web

from server import app
from server.devices import FakeHID
from server.tests.browser import async_playwright, until
from PIL import Image, ImageColor


async def ready(page):
    await page.wait_for_selector("#session-start:enabled")
    # The dock can be hidden in focus view.
    await page.wait_for_selector("#arm:enabled", state="attached")
    assert await page.inner_text("#input-state") == "Input paused"
    assert "Ready." in await page.inner_text("#action-reason")


async def session(page, action, state):
    await page.click("#session-" + action)
    await page.wait_for_selector(f'#session-state[data-state="{state}"]')
    if state in ("running", "paused"):
        assert await page.is_disabled("#arm")
        assert await page.inner_text("#input-state") == "Unavailable during session"
        reason = "Manual input is blocked" if state == "running" else "Take manual control ends it."
        assert reason in await page.inner_text("#action-reason")


@contextmanager
def stall(host):
    # Hold back progress on the controller stream without interrupting capture.
    stream = host.relay.owner.view_ready.__self__
    assert stream in host.streams
    with patch.object(stream, "frame_sent"):
        stream.last = time.monotonic() - 3
        yield


async def enable(page):
    await page.click("#arm")
    await page.wait_for_selector("#surface.active")
    assert await page.inner_text("#input-state") == "Input live"
    assert "Pause manual input" in await page.inner_text("#action-reason")


async def rendered_borders(page):
    surface = page.locator("#surface")

    async def check(view, token, thickness):
        assert await page.inner_text("#video-state") == "Live"
        assert await page.is_visible("#screen")
        color = await surface.evaluate("(el, key) => getComputedStyle(el).getPropertyValue(key).trim()", token)
        expected = ImageColor.getrgb(color)
        # Inspect the composited result. The video can cover a correct CSS outline.
        # Keep the synthetic screenshot entirely in memory.
        with Image.open(BytesIO(await surface.screenshot(scale="css"))) as image:
            w, h = image.size
            for box in ((0, 0, w, thickness), (0, h - thickness, w, h),
                        (0, 0, thickness, h), (w - thickness, 0, w, h)):
                strip = image.crop(box)
                assert strip.getcolors(1) == [(strip.width * strip.height, expected)], (view, box, color)
        assert await surface.evaluate("""el => {
          const r = el.getBoundingClientRect();
          return getComputedStyle(el, "::before").pointerEvents === "none" &&
            [r.left + 1, r.left + r.width/2, r.right - 1].every(x =>
              [r.top + 1, r.top + r.height/2, r.bottom - 1].every(y => document.elementFromPoint(x, y) === el));
        }""")

    async def live(view):
        await surface.focus()
        await page.keyboard.press("Enter")
        await page.wait_for_selector("#surface.active")
        await check(view, "--accent", 2)
        await page.click("#stop")
        await ready(page)

    assert await page.input_value("#view-mode") == "fit"
    await live("Fit")
    await page.select_option("#view-mode", "fill")
    await page.wait_for_selector("#surface.scaled")
    await live("Fill")
    await page.select_option("#view-mode", "fit")
    # At 1280 × 802 the focused stage exactly matches the 16:9 video.
    await page.set_viewport_size({"width": 1280, "height": 802})
    await page.click("#chrome-toggle")
    await page.wait_for_selector('#app[data-chrome="min"]')
    await page.focus("#session-emergency")
    await page.keyboard.press("Tab")
    await page.wait_for_selector("#surface:focus-visible")
    await check("Keyboard focus", "--focus", 3)
    await live("Focus view")
    await page.click("#full")
    await page.wait_for_selector('#full[aria-pressed="true"]')
    await live("Fullscreen")
    await page.click("#full")
    await page.wait_for_selector('#full[aria-pressed="false"]')
    await page.click("#chrome-toggle")
    await page.set_viewport_size({"width": 1280, "height": 800})
    print("PASS B-11 all four edges fully visible in Fit, Fill, focus and fullscreen, keyboard focus and hit tests")


async def walk(page, host, sink):
    await ready(page)
    assert await page.inner_text("#link") == "Connected"
    assert await page.inner_text("#video-state") == "Live"
    assert await page.inner_text("#role") == "Controller"
    assert "fake" in await page.inner_text("#action-reason")
    with stall(host):
        await page.wait_for_selector('#video-state:has-text("Stalled")')
        assert await page.inner_text("#notice") == "Wait for live video before enabling input."
    await ready(page)
    assert await page.inner_text("#notice") == "Enable input when you are ready."
    await session(page, "start", "running")
    quality = await page.input_value("#quality")
    await page.keyboard.press("q")
    assert await page.input_value("#quality") == quality
    emergency = page.locator("#session-emergency")
    position = await emergency.bounding_box()
    await page.click("#session-stop")
    assert await page.inner_text("#session-stop") == "Confirm stop"
    assert await emergency.bounding_box() == position
    pause = await page.locator("#session-pause").bounding_box()
    await session(page, "pause", "paused")
    assert await page.inner_text("#session-stop") == "Stop"
    # A repeat click at the same point must not trigger a takeover.
    await page.mouse.click(pause["x"] + pause["width"] / 2, pause["y"] + pause["height"] / 2)
    assert await page.is_enabled("#session-takeover")
    with stall(host):
        await page.wait_for_selector('#video-state:has-text("Stalled")')
        assert host.capture.ready() and await page.is_disabled("#session-resume")
        assert "no progress on this video stream" in await page.inner_text("#action-reason")
    await page.wait_for_selector("#session-resume:enabled")
    assert list(host.relay.session.engine.calls) == ["start", "pause"]
    print("PASS B-2 stalled paused stream blocks Resume until recovery")

    await session(page, "resume", "running")
    await session(page, "pause", "paused")
    await session(page, "takeover", "stopped")
    await ready(page)
    assert await page.inner_text("#release-state") == "Last host release sent"
    for action in ("Escape", "STOP", "blur", "hidden", "stall", "disconnect"):
        await enable(page)
        sink.position = None
        await page.click("#surface")
        await page.keyboard.down("a")
        await until(lambda: sink.position and sink.keys == {"A"})
        before = sink.releases
        if action == "Escape":
            await page.keyboard.press("Escape")
        elif action == "STOP":
            await page.click("#stop")
        elif action == "blur":
            await page.evaluate("window.dispatchEvent(new Event('blur'))")
        elif action == "hidden":
            await page.evaluate("""() => {
              Object.defineProperty(document, "hidden", {configurable:true, value:true});
              document.dispatchEvent(new Event("visibilitychange"));
              delete document.hidden;
            }""")
        elif action == "stall":
            position = await emergency.bounding_box()
            with stall(host):
                await page.wait_for_selector("#surface.frozen:not(.active)")
                await page.wait_for_selector("#error")
                assert position == await emergency.bounding_box()
                # Continue typing past the initial quiet second. Each key must extend it.
                await page.keyboard.type("fdhvqc", delay=230)
                await unchanged(page, quality)
        else:
            await page.click("#help")
            await page.click("#disconnect")
            await page.wait_for_selector('#session-panel[data-state="offline"]')
            assert "Nothing is replayed" in await page.inner_text("#action-reason")
            await page.click("#retry")
        await until(lambda: sink.releases > before and not (sink.keys or sink.buttons or host.relay.armed))
        await page.keyboard.up("a")
        await ready(page)
    print("PASS B-1 session, takeover, keyboard and pointer, six release paths")


async def viewer(page, host, origin):
    other = await page.context.new_page()
    await other.goto(origin, wait_until="domcontentloaded")
    await other.wait_for_selector('#role:has-text("Read-only")')
    await other.wait_for_selector("#hud-toggle")
    assert await other.evaluate("""() => {
      const visible = el => el.checkVisibility({visibilityProperty:true});
      const buttons = [...document.querySelectorAll(".manual button:enabled")].filter(visible);
      return buttons.length === 1 && buttons[0].id === "retry" &&
        ![...document.querySelectorAll(".session-controls button, #arm, #abs, #rel")].some(visible);
    }""")
    assert await other.is_disabled("#stop")
    assert "Another tab may have control" in await other.inner_text("#action-reason")
    await other.click("#details-toggle")
    await other.click("#hud-toggle")
    await other.wait_for_selector('#hud:has-text("Read-only")')
    with patch.object(host.relay, "release_status", "failed"):
        await other.wait_for_selector('#control-state:has-text("Release failed")')
        for selector in ("#action-reason", "#d-guide"):
            assert "capture host restarts" in await other.inner_text(selector)
        assert "Another tab" not in await other.inner_text("#notice")
        assert await other.inner_text("#notice") == "Input stays blocked until the host confirms release."
    await other.close()
    await page.bring_to_front()
    await ready(page)
    print("PASS B-3 read-only tools, control isolation and release failure priority")


async def focus(page, host):
    await page.click("#chrome-toggle")
    await page.wait_for_selector('#app[data-chrome="min"]')
    assert await page.is_hidden(".dock") and await page.is_hidden("#details")
    for selector in ("#pill-link", "#pill-video", "#pill-control", "#stop", "#session-emergency"):
        assert await page.is_visible(selector)
    height = (await page.locator("#surface").bounding_box())["height"]
    assert height >= 700
    await page.click("#full")
    await page.wait_for_selector('#full[aria-pressed="true"]')
    assert await page.locator("#surface").evaluate("""el => {
      const r = el.getBoundingClientRect();
      return r.left === 0 && r.right === innerWidth && r.bottom === innerHeight;
    }""")
    await page.click("#full")
    await page.wait_for_selector('#full[aria-pressed="false"]')
    with stall(host):
        await page.wait_for_selector("#surface.frozen")
        assert await page.is_visible(".dock")
    await ready(page)
    await page.click("#chrome-toggle")
    with patch.object(host.relay.session, "capture_ready", return_value=False):
        await page.click("#session-start")
        await page.wait_for_selector('#session-note:has-text("Start rejected")')
    assert await page.is_visible(".dock")
    await ready(page)
    await page.click("#chrome-toggle")
    await session(page, "start", "running")
    host.relay.session.engine.crash()
    await page.wait_for_selector('#session-state[data-state="fault"]')
    assert await page.is_visible(".dock") and "Emergency release" in await page.inner_text("#action-reason")
    await session(page, "emergency", "stopped")
    await ready(page)
    await page.click("#chrome-toggle")
    await host.disconnect()
    await page.wait_for_selector('#session-panel[data-state="offline"]')
    assert await page.is_visible(".dock")
    await ready(page)
    print(f"PASS B-5 focus stage {height} px, fullscreen edges and automatic exits")


async def unchanged(page, quality):
    assert not await page.evaluate("!!document.fullscreenElement")
    assert await page.is_hidden("#details") and await page.is_hidden("#hud")
    assert await page.is_visible(".dock") and await page.input_value("#quality") == quality
    assert await page.input_value("#view-mode") == "fit"


async def shortcuts(page, host, sink):
    quality = await page.input_value("#quality")
    await page.click("#paste-open")
    await page.keyboard.type("fdhvqc")
    assert await page.input_value("#paste-text") == "fdhvqc"
    await unchanged(page, quality)
    await page.click("#paste-close")
    await enable(page)
    before = sink.edges
    await page.keyboard.type("fdhvqc")
    await until(lambda: sink.edges == before + 12)
    await unchanged(page, quality)
    await page.keyboard.press("Escape")
    await ready(page)
    await asyncio.sleep(1.1)  # display shortcuts need a full quiet second
    await page.keyboard.press("Shift+f")
    await unchanged(page, quality)
    await page.keyboard.press("f")
    await page.wait_for_selector('#full[aria-pressed="true"]')
    await page.keyboard.press("f")
    await page.wait_for_selector('#full[aria-pressed="false"]')
    await page.keyboard.press("h")
    assert await page.is_visible("#hud")
    await page.keyboard.press("h")
    stage = page.locator("#surface")
    box = await stage.bounding_box()
    for mode in ("actual", "fill", "fit"):
        await page.keyboard.press("v")
        assert await page.input_value("#view-mode") == mode
        assert await page.is_visible("#view-warn") == (mode == "fill")
        assert await stage.bounding_box() == box

    await page.keyboard.press("c")
    await page.wait_for_selector('#app[data-chrome="min"]')
    jpeg = host.capture.jpeg

    async def delayed_first(after, *args):
        if not after:
            await asyncio.sleep(.6)
        return await jpeg(after, *args)

    with patch.object(host.capture, "jpeg", delayed_first):
        await page.evaluate("""() => {
          window.states = [];
          const video = document.getElementById("video-state");
          new MutationObserver(() => states.push(video.textContent)).observe(video, {childList:true});
        }""")
        await page.keyboard.press("q")
        next_quality = await page.input_value("#quality")
        await page.keyboard.press("q")
        assert next_quality != quality and await page.input_value("#quality") == next_quality
        await page.wait_for_selector('#video-state:has-text("Waiting")')
        assert await page.is_disabled("#session-start")
        await ready(page)
        assert await page.evaluate("states") == ["Waiting", "Live"]
        assert await page.get_attribute("#app", "data-chrome") == "min"
    await page.keyboard.press("d")
    assert await page.is_visible(".dock") and await page.is_visible("#details")
    await page.keyboard.press("d")
    await page.select_option("#quality", quality)
    await ready(page)
    print("PASS B-9 paused shortcuts, live and dialog guards, delayed quality switch in focus view")


async def performance(page, host, sink):
    await page.wait_for_selector('#rtt[data-level="good"]')
    idle = await page.evaluate("""async () => {
      let count = 0;
      // The optional key module owns the controls in #extras.
      const observer = new MutationObserver(records => {
        for (const r of records) {
          const el = r.target.nodeType === 1 ? r.target : r.target.parentElement;
          if (!el?.closest("#rtt, #details, #extras")) count++;
        }
      });
      observer.observe(document.body, {childList:true, attributes:true, characterData:true, subtree:true});
      await new Promise(resolve => setTimeout(resolve, 5000));
      observer.disconnect();
      return count;
    }""")
    assert idle == 0
    await page.click("#details-toggle")
    await page.click("#hud-toggle")
    await enable(page)
    # Sample at send time in the renderer, independent of the Python event loop.
    reads, gap, longest, moves = await page.evaluate("""async () => {
      const surface = document.getElementById("surface"), image = document.getElementById("screen");
      const box = surface.getBoundingClientRect(), rect = image.getBoundingClientRect;
      const send = WebSocket.prototype.send;
      let reads = 0, longest = 0, moves = 0, gap = 0, n = 0;
      const observer = new PerformanceObserver(list => {
        for (const e of list.getEntries()) longest = Math.max(longest, e.duration);
      });
      observer.observe({type:"longtask"});
      const start = performance.now();
      let last = start;
      WebSocket.prototype.send = function(message) {
        const kind = JSON.parse(message).type;
        if (kind === "heartbeat") {
          const now = performance.now();
          gap = Math.max(gap, now - last);
          last = now;
        }
        if (kind === "mouse_move") moves++;
        return send.call(this, message);
      };
      image.getBoundingClientRect = function() { reads++; return rect.call(this); };
      const move = i => surface.dispatchEvent(new MouseEvent("mousemove", {
        bubbles:true, clientX:box.left + box.width/2 + i%100 - 50, clientY:box.top + box.height/2
      }));
      // Exactly 300 events in the first second. Keep moving for nine more.
      while (performance.now() - start < 10000) {
        await new Promise(requestAnimationFrame);
        const elapsed = performance.now() - start;
        if (n < 300) {
          while (n < Math.min(300, .3 * elapsed)) move(++n);
          if (n === 300) delete image.getBoundingClientRect;
        } else move(++n);
      }
      WebSocket.prototype.send = send;
      observer.disconnect();
      return [reads, Math.max(gap, performance.now() - last), longest, moves];
    }""")
    assert 0 < reads <= 6 and gap < 300 and longest < 200 and moves > 100
    assert await page.is_visible("#surface.active")
    print(f"PASS B-6 {idle} idle mutations in 5 s, {reads} reads per 300 moves, "
          f"maximum heartbeat gap {gap:.1f} ms, longest observed long task {longest:.1f} ms")

    # Re-dispatch the same point after the initial movement reaches the sink.
    with patch.object(sink, "absolute", wraps=sink.absolute) as pointer:
        await page.locator("#surface").evaluate("""el => {
          const r = el.getBoundingClientRect();
          window.rest = () => el.dispatchEvent(new MouseEvent("mousemove",
            {bubbles:true, clientX:r.left + r.width/2 + 100, clientY:r.top + r.height/2}));
          rest();
        }""")
        await until(lambda: sink.position and sink.position[0] > .57)
        before = pointer.call_count
        await page.evaluate("""async () => {
          const timer = setInterval(rest, 50);
          await new Promise(resolve => setTimeout(resolve, 3000));
          clearInterval(timer);
          delete window.rest;
        }""")
        assert pointer.call_count == before and host.relay.armed
    await page.keyboard.press("Escape")
    await ready(page)
    await page.click("#hud-toggle")
    await page.click("#details-toggle")
    for preset in ("low", "medium", "saver", "low", "sharp", "medium"):
        await page.select_option("#quality", preset)
    async with asyncio.timeout(2):
        await ready(page)
        await until(lambda: len(host.streams) == host.capture.viewers == 1)
        assert next(iter(host.streams)).width == 1280
    print("PASS B-7 zero resting moves in 3 s and one stream and viewer after six changes")


async def delayed_link(page, host):
    # Schedule outbound delivery independently so simulated transit time never
    # blocks the server from reading inbound heartbeats.
    reconnects = await page.evaluate("ConsoleCore.state().reconnects")
    send = app.send

    async def deliver(ws, kind, fields):
        await asyncio.sleep(.3)
        await send(ws, kind, **fields)

    async def delay(ws, kind, **fields):
        tasks.create_task(deliver(ws, kind, fields))

    async with asyncio.TaskGroup() as tasks:
        with patch.object(app, "send", delay):
            await page.wait_for_selector('#rtt[data-level="slow"]')
            # No prior live input in the last second. Only the outstanding
            # release should inhibit shortcuts until its acknowledgement.
            await page.focus("#surface")
            await page.keyboard.press("Escape")
            await page.keyboard.press("h")
            assert await page.is_hidden("#hud")
            await ready(page)
            await enable(page)
            await page.keyboard.press("Escape")
            await ready(page)
            await session(page, "start", "running")
            await session(page, "emergency", "stopped")
            assert await page.evaluate("ConsoleCore.state().reconnects") == reconnects

    # Headless browsers can keep background pages visible. Report exactly
    # what was observed, separately from the simulated hidden event in B-1.
    other = await page.context.new_page()
    await other.bring_to_front()
    await asyncio.sleep(2)
    visibility = await page.evaluate("document.visibilityState")
    controller = host.relay.owner is not None
    await other.close()
    await page.bring_to_front()
    await ready(page)
    print(f"PASS B-10 300 ms delay, enable and Start without reconnect. "
          f"Background page after 2 s: {visibility}, controller present: {controller}")


async def fill_notice(page, ws):
    await page.select_option("#view-mode", "fill")
    await app.send(ws, "released", reason="deadman")
    await page.wait_for_selector('#manual-reason:empty ~ #notice:has-text("gap in the control link")')
    for width, height in ((1280, 800), (1024, 640), (720, 800), (390, 844)):
        await page.set_viewport_size({"width": width, "height": height})
        assert await page.is_visible("#notice"), (width, height)
        assert await page.is_visible("#view-warn"), (width, height)
        assert "stopped any running session" in await page.inner_text("#notice")
    await page.set_viewport_size({"width": 1280, "height": 800})
    await page.select_option("#view-mode", "fit")
    print("PASS B-12 link-gap notice and Fill warning visible together at four sizes")


async def layout(page, host):
    # Feed snapshots through the real socket to hold brief transitions across
    # four viewport changes without stretching any host deadline.
    owner = host.relay.owner
    token, ws = host.sockets[owner]
    info = host.summary(token)
    snapshot = info["session"]
    await fill_notice(page, ws)
    actions = {
        "idle": "start emergency", "starting": "start emergency", "running": "pause stop emergency",
        "paused": "resume takeover stop emergency", "stopping": "stop emergency",
        "stopped": "start emergency", "fault": "emergency", "offline": "",
    }
    for state, expected in actions.items():
        if state == "offline":
            await page.click("#help")
            await page.click("#disconnect")
        else:
            snapshot = dict(snapshot, state=state, seq=snapshot["seq"] + 1,
                            pending={"starting": "start", "stopping": "stop"}.get(state),
                            last_error="engine_exit" if state == "fault" else None)
            with patch.object(host, "summary", return_value=dict(info, session=snapshot)):
                await host.send_state(ws, token, owner)
        await page.wait_for_selector(f'#session-panel[data-state="{state}"]')
        if state != "offline":
            gap = "gap in the control link" in await page.inner_text("#notice")
            assert gap == (state in ("idle", "stopped"))
        for width, height in ((1280, 800), (1024, 550), (390, 844), (320, 640)):
            await page.set_viewport_size({"width": width, "height": height})
            assert await page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            visible = await page.locator(".session-controls button").evaluate_all("""buttons =>
              buttons.filter(b => b.checkVisibility({visibilityProperty:true})).map(b => b.id)""")
            assert set(visible) == {"session-" + name for name in expected.split()}
            assert await page.is_visible("#ready-list") == (width >= 1100 and state in ("idle", "stopped"))
            if width > 320:
                assert await page.locator("#stop").evaluate("""el => {
                  const r = el.getBoundingClientRect();
                  return r.top >= 0 && r.bottom <= innerHeight && r.width > 0 && r.height > 0;
                }""")
            assert await page.evaluate("""() => [...document.querySelectorAll("button:disabled")].every(
              el => !el.checkVisibility({visibilityProperty:true}) || el.title.trim())""")
            if width == 1280 and state == "idle":
                stage = (await page.locator("#surface").bounding_box())["height"]
                assert stage >= 590
                assert await page.locator("#screen").evaluate("""img =>
                  getComputedStyle(img).objectFit === "contain" && img.naturalWidth && img.naturalHeight > 0""")
        await page.set_viewport_size({"width": 1280, "height": 800})
    print(f"PASS B-4 responsive layout across eight states and four sizes, idle stage {stage} px")
    assert await page.evaluate("""() => {
      const role = (ids, name) => ids.split(" ").every(id =>
        document.getElementById(id).getAttribute("role") === name);
      return role("error session-error alert-chip logout-error", "alert") &&
        role("link video-state pill-control release-state session-note notice extras-status", "status") &&
        role("rtt session-state input-state action-reason hud", null) &&
        ["chrome-toggle", "full", "abs", "rel", "hud-toggle"].every(id =>
          ["true", "false"].includes(document.getElementById(id).getAttribute("aria-pressed"))) &&
        document.getElementById("details-toggle").getAttribute("aria-expanded") === "false" &&
        !document.getAnimations().length;
    }""")
    print("PASS B-8 disabled reasons, live regions, toggle states and reduced motion")


async def run():
    sink = FakeHID()
    host = app.Console(sink)
    runner = web.AppRunner(host.app, access_log=None, handler_cancellation=True, shutdown_timeout=1)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        origin = "http://127.0.0.1:" + str(runner.addresses[0][1])
        async with async_playwright() as pw:
            browser = await pw.chromium.launch()
            try:
                errors = []
                context = await browser.new_context(viewport={"width": 1280, "height": 800},
                                                    reduced_motion="reduce")
                context.set_default_timeout(6500)
                context.on("weberror", lambda _: errors.append("runtime"))
                context.on("console", lambda msg: errors.append("console") if msg.type == "error" else None)
                page = await context.new_page()
                await page.goto(origin, wait_until="domcontentloaded")
                await page.fill("#code", host.auth.code)
                await page.click("#pair button")
                await walk(page, host, sink)
                await viewer(page, host, origin)
                await focus(page, host)
                await shortcuts(page, host, sink)
                await rendered_borders(page)
                await performance(page, host, sink)
                await delayed_link(page, host)
                await layout(page, host)
                await context.close()
                assert not errors and not host.errors
            finally:
                await browser.close()
    finally:
        await runner.cleanup()


if __name__ == "__main__":
    try:
        asyncio.run(run())
    except Exception as exc:
        # Browser call logs may include submitted form data.
        for frame in traceback.extract_tb(exc.__traceback__):
            if Path(frame.filename) == Path(__file__):
                print("Failure at", frame.name, frame.lineno)
        raise SystemExit(type(exc).__name__) from None
