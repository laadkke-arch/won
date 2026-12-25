"""Run Chromium against our own fake-only loopback site. No external target."""
import asyncio
import os
import sys
from unittest.mock import patch
from urllib.parse import urlsplit

from aiohttp import web
from server.app import Console
from server.capture import Synthetic
from server.devices import FakeHID

sys.path.append(os.environ["PLAYWRIGHT_PACKAGES"])
from playwright.async_api import async_playwright


async def until(condition):
    async with asyncio.timeout(5):
        while not condition():
            await asyncio.sleep(.02)


async def sessions(first, viewer, host, sink):
    async def state(value):
        for page in (first, viewer):
            await page.wait_for_selector(f'#session-state[data-state="{value}"]')
            assert await page.inner_text("#session-seq") == "#" + str(host.relay.session.snapshot["seq"])

    async def click(name):
        await first.click("#session-" + name)

    await state("idle")
    assert await viewer.locator(".session-controls button:disabled").count() == 6
    assert await viewer.is_disabled("#stop")
    assert await first.inner_text("#host-modes") == "Capture synthetic · Manual fake · Engine fake"
    with patch.object(host.relay.session, "capture_ready", return_value=False):
        await click("start")
        await first.wait_for_selector('#session-note:has-text("Start rejected")')
    await state("idle")
    before = sink.releases
    await click("start")
    await state("running")
    assert sink.releases > before
    assert await first.inner_text("#session-note") == "Start accepted."
    assert await first.is_disabled("#arm") and await first.is_disabled("#session-start")
    assert await first.is_disabled("#session-takeover")
    assert await first.is_disabled("#session-resume") and await first.is_enabled("#session-pause")
    await first.select_option("#quality", "low")
    await first.wait_for_function("() => document.querySelector('#screen').naturalWidth === 854")
    await state("running")
    await first.select_option("#quality", "medium")
    await first.wait_for_function("() => document.querySelector('#screen').naturalWidth === 1280")
    await first.focus("#surface")
    await first.keyboard.press("Enter")
    await first.keyboard.press("a")
    await first.locator("#surface").click()
    await click("pause")
    await state("paused")
    assert await first.is_disabled("#arm") and await first.is_disabled("#session-pause")
    assert sink.edges == 0
    await click("resume")
    await state("running")
    before = sink.releases
    await click("stop")
    assert await first.inner_text("#session-stop") == "Confirm stop"
    assert host.relay.session.engine.state == "running"
    await click("stop")
    await state("stopped")
    assert sink.releases > before and not sink.keys and not sink.buttons
    assert await first.is_enabled("#arm")
    print("PASS session rejection, role isolation, start, pause, resume and confirmed stop")

    await click("start")
    await state("running")
    await click("pause")
    await state("paused")
    assert await first.is_enabled("#session-takeover") and await viewer.is_disabled("#session-takeover")
    before = sink.releases
    await click("takeover")
    await state("stopped")
    assert await first.inner_text("#session-note") == "Manual takeover accepted."
    assert await first.is_enabled("#arm") and await first.is_disabled("#session-takeover")
    assert await first.inner_text("#input-state") == "Input paused"
    assert host.relay.session.engine.calls[-1] == "stop" and sink.releases > before
    await first.keyboard.press("a")
    assert sink.edges == 0
    print("PASS paused takeover ends the session and requires explicit manual enablement")

    for action in ("session-emergency", "stop"):
        await click("start")
        await state("running")
        before = sink.releases
        await first.click("#" + action)
        await state("stopped")
        assert host.relay.session.engine.state == "stopped"
        assert sink.releases > before and not sink.keys and not sink.buttons
    await click("start")
    await state("running")
    host.relay.session.engine.crash()
    await state("fault")
    assert await first.is_disabled("#session-takeover")
    assert await first.is_disabled("#arm") and await first.is_disabled("#session-start")
    assert await viewer.is_disabled("#session-emergency")
    assert "unexpectedly" in await first.inner_text("#session-error")
    await click("emergency")
    await state("stopped")
    assert not await first.inner_text("#session-error")
    print("PASS session emergency release, STOP, engine fault and recovery")


async def run():
    sink = FakeHID()
    host = Console(sink, Synthetic)
    runner = web.AppRunner(host.app, access_log=None, handler_cancellation=True,
                           auto_decompress=False, shutdown_timeout=1)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        origin = "http://127.0.0.1:" + str(runner.addresses[0][1])
        errors = []

        def check_url(url):
            parts = urlsplit(url)
            if parts.scheme != "data" and (parts.netloc != urlsplit(origin).netloc
                                           or host.auth.code in url or parts.fragment):
                errors.append("request")

        async def open_tab(browser, role):
            context = await browser.new_context(viewport={"width": 1280, "height": 800})
            page = await context.new_page()
            page.set_default_timeout(6000)
            page.on("pageerror", lambda _: errors.append("runtime"))
            page.on("request", lambda r: check_url(r.url))
            page.on("websocket", lambda ws: check_url(ws.url))
            page.on("console", lambda m: errors.append("console") if m.type == "error" else None)
            await page.goto(origin, wait_until="domcontentloaded")
            await page.locator("#code").fill(host.auth.code)
            await page.locator("#pair button").click()
            await page.wait_for_function("role => document.querySelector('#role')?.textContent === role", arg=role)
            await page.wait_for_selector("#screen:visible")
            assert await page.locator("#screen").evaluate("img => img.naturalWidth === 1280")
            assert await page.evaluate("!document.cookie && !localStorage.length && !sessionStorage.length")
            return page

        async with async_playwright() as pw:
            browser = await pw.chromium.launch()
            try:
                first = await open_tab(browser, "Controller")
                print("PASS pairing and controller role")
                # Compare the moving synthetic bar entirely inside the browser.
                # Only a boolean crosses the browser boundary.
                await first.wait_for_function("""() => {
                  const img = document.querySelector('#screen');
                  const canvas = document.createElement('canvas');
                  canvas.width = 1280;
                  const ctx = canvas.getContext('2d');
                  ctx.drawImage(img, 0, 450, 1280, 1, 0, 0, 1280, 1);
                  const values = ctx.getImageData(0, 0, 1280, 1).data;
                  const x = values.findIndex((v, i) => i % 4 === 1 && v > 150);
                  if (x < 0) return false;
                  window.initialBar ??= x;
                  return window.initialBar !== x;
                }""")
                print("PASS decoded MJPEG motion")
                viewer = await open_tab(browser, "Read-only")
                assert await viewer.locator("#arm").is_hidden()
                await viewer.locator("#surface").focus()
                await viewer.keyboard.press("a")
                assert sink.edges == 0
                print("PASS independent viewer blocked")
                await first.bring_to_front()
                await sessions(first, viewer, host, sink)
                await first.locator("#arm").click()
                await first.wait_for_selector("#surface.active")
                await first.keyboard.down("a")
                await first.keyboard.down("a")
                await first.locator("#surface").hover()
                await first.mouse.down(button="right")
                await until(lambda: sink.keys == {"A"} and sink.buttons == {1} and sink.position)
                assert sink.edges == 2 and all(.47 < x < .53 for x in sink.position)
                await first.mouse.wheel(0, 100)
                await until(lambda: sink.scroll < 0)
                await first.mouse.up(button="right")
                await first.keyboard.up("a")
                await until(lambda: not sink.keys and not sink.buttons)
                print("PASS keyboard, absolute mouse, buttons and wheel reached fake sink")
                await first.keyboard.down("b")
                await first.mouse.down()
                await until(lambda: sink.keys == {"B"} and sink.buttons == {0})
                before = sink.releases
                await first.context.close()
                await until(lambda: host.relay.owner is None and sink.releases > before
                            and not sink.keys and not sink.buttons)
                print("PASS disconnect all-up")
                await viewer.bring_to_front()
                await viewer.locator("#retry").click()
                await viewer.wait_for_function("() => document.querySelector('#role').textContent === 'Controller'")
                await viewer.locator("#arm").click()
                await viewer.wait_for_selector("#surface.active")
                await viewer.keyboard.down("a")
                await viewer.locator("#surface").hover()
                await viewer.mouse.down(button="right")
                await until(lambda: sink.keys == {"A"} and sink.buttons == {1})
                before = sink.releases
                await viewer.locator("#session-emergency").click()
                await viewer.wait_for_selector('#session-note:has-text("Emergency release accepted")')
                await until(lambda: not sink.keys and not sink.buttons and sink.releases > before)
                await viewer.mouse.up(button="right")
                await viewer.keyboard.up("a")
                await viewer.locator("#arm").click()
                await viewer.wait_for_selector("#surface.active")
                await viewer.keyboard.down("ArrowLeft")
                await until(lambda: sink.keys == {"LEFT"})
                await viewer.locator("#stop").click()
                await until(lambda: not sink.keys)
                await viewer.wait_for_selector('#notice:has-text("Host sent release")')
                assert await viewer.inner_text("#release-state") == "Last host release sent"
                await viewer.locator("#help").click()
                await viewer.locator("#logout").click()
                await viewer.wait_for_selector("#pair")
                await until(lambda: not host.streams and not host.sockets)
                print("PASS takeover, STOP confirmation and sign-out")
                assert not errors and host.errors == 0
                print("PASS same-origin requests, no page or console errors")
            finally:
                await browser.close()
    finally:
        await runner.cleanup()
    assert sink.closed and not host.capture.thread.is_alive() and not host.relay._thread.is_alive()
    print("PASS clean teardown")


if __name__ == "__main__":
    try:
        asyncio.run(run())
    except Exception as exc:
        # Playwright call logs may contain form values. Show only location/type.
        tb = exc.__traceback__
        while tb:
            if tb.tb_frame.f_code.co_filename == __file__:
                print("Failure at browser.py line", tb.tb_lineno)
            tb = tb.tb_next
        sys.exit(type(exc).__name__)
