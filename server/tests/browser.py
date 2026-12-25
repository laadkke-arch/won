"""Run Chromium against our own fake-only loopback site. No external target."""
import asyncio
import os
import sys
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
                await first.locator("#arm").click()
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
                await viewer.keyboard.down("ArrowLeft")
                await until(lambda: sink.keys == {"LEFT"})
                await viewer.locator("#stop").click()
                await until(lambda: not sink.keys)
                await viewer.wait_for_function("() => document.querySelector('#notice').textContent === 'All inputs released.'")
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
