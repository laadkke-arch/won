"""Chromium checks for optional controls with a real, isolated fake capture host."""
import asyncio
import json
from pathlib import Path
import sys
import time
import traceback
from urllib.parse import urlsplit
from unittest.mock import patch

from aiohttp import web
from server.app import Console
from server.devices import FakeHID
from server.tests.browser import async_playwright, until


async def exercise(browser, host, sink, origin, edges):
    errors, requests, sent = [], set(), []
    context = await browser.new_context(viewport={"width": 1280, "height": 800})
    context.set_default_timeout(6000)

    def inspect(url):
        parts = urlsplit(url)
        if parts.scheme != "data":
            if parts.netloc != urlsplit(origin).netloc or parts.fragment or host.auth.code in url:
                errors.append("address")
            requests.add(parts.path)

    def watch(ws):
        inspect(ws.url)
        ws.on("framesent", lambda raw: sent.append(json.loads(raw)["type"]))

    async def tab():
        page = await context.new_page()
        page.on("request", lambda r: inspect(r.url))
        page.on("pageerror", lambda _: errors.append("runtime"))
        page.on("console", lambda msg: errors.append("console") if msg.type == "error" else None)
        page.on("websocket", watch)
        await page.goto(origin, wait_until="domcontentloaded")
        return page

    page = await tab()
    await page.fill("#code", host.auth.code)
    await page.click("#pair button")
    await page.wait_for_selector("#paste-open:enabled")
    assert await page.is_disabled("#combo-bar button:first-child")
    assert not await page.evaluate("async () => (await ConsoleCore.sequence([['KeyA']])).ok")
    assert "key_sequence" not in sent
    assets = {"/assets/" + name + ".js" for name in ("keys", "hud", "diag", "bridge")}
    await page.wait_for_function("typeof ConsoleBridge === 'object'")
    assert assets <= requests and not await page.evaluate("ConsoleBridge.active")
    print("PASS optional assets and inactive desktop bridge")

    await page.click("#arm")
    await page.wait_for_selector("#surface.active")
    before = sink.releases
    await page.click("#combo-bar button:first-child")
    await page.wait_for_selector('#extras-status:has-text("Sent Ctrl")')
    assert [(key, down) for key, down, _ in edges] == [
        ("LCTRL", True), ("LALT", True), ("DELETE", True), ("DELETE", False), ("LALT", False), ("LCTRL", False)]
    assert edges[3][2] - edges[2][2] >= .05
    assert not sink.keys and before == sink.releases and "release_all" not in sent
    assert sent.index("enable_input") < sent.index("key_sequence")
    assert await page.evaluate("document.activeElement.id === 'surface'")
    print("PASS ordered combo edges, hold time and retained focus")

    async def paste(text):
        await page.click("#paste-open")
        await page.fill("#paste-text", text)
        await page.click("#paste-send")
        assert not await page.input_value("#paste-text")

    edges.clear()
    await paste("Hello, World!\n")
    await page.wait_for_selector('#extras-status:has-text("Typed 14")')
    await until(lambda: not host.relay.armed)
    assert sent.count("enable_input") == 2 and await page.is_disabled("#combo-bar button:first-child")
    expected = []
    for step in ("LSHIFT H", "E", "L", "L", "O", "COMMA", "SPACE", "LSHIFT W", "O", "R", "L", "D", "LSHIFT 1", "ENTER"):
        expected.extend((key, True) for key in step.split())
        expected.extend((key, False) for key in reversed(step.split()))
    assert [(k, d) for k, d, _ in edges] == expected
    print("PASS text conversion and cleared dialog")
    for action in ("Escape", "blur", "STOP"):
        count = sent.count("key_sequence")
        await paste("a" * 96)
        await until(lambda: sink.keys)
        if action == "Escape":
            await page.keyboard.press(action)
        elif action == "blur":
            await page.evaluate("window.dispatchEvent(new Event('blur'))")
        else:
            await page.click("#stop")
        await page.wait_for_selector('#extras-status:has-text("Stopped after")')
        await asyncio.sleep(.15)
        assert not sink.keys and sent.count("key_sequence") == count + 1
    print("PASS Esc, blur and STOP terminate paste without replay")

    # Hold the successful reply after the host grants input. Cancelling here
    # must prevent even the first chunk when that reply finally reaches us.
    count = sent.count("key_sequence")
    granted, resume = asyncio.Event(), asyncio.Event()
    call = host.relay.call

    async def delay_enable(peer, command):
        result = await call(peer, command)
        if command[0] == "enable_input" and result == "ok":
            granted.set()
            await resume.wait()
        return result

    with patch.object(host.relay, "call", delay_enable):
        try:
            await paste("delayed")
            await asyncio.wait_for(granted.wait(), 2)
            assert sent.count("key_sequence") == count
            await page.keyboard.press("Escape")
        finally:
            resume.set()
        await until(lambda: not host.relay.armed)
        await page.wait_for_selector("#arm:enabled")
        assert sent.count("key_sequence") == count and not sink.keys
        assert await page.is_disabled("#combo-bar button:first-child")
    print("PASS cancelled typing ignores a late successful manual acknowledgement")

    count = sent.count("key_sequence")
    await paste("a" * 96)
    await until(lambda: sink.keys)
    selected = next(iter(host.streams))
    with patch.object(selected, "frame_sent"):
        selected.last = time.monotonic() - 2
        await page.wait_for_selector('#alert-chip:has-text("STALE VIDEO")')
        assert await page.is_disabled("#paste-open") and await page.is_disabled("#arm")
        assert await page.is_enabled("#stop") and await page.is_enabled("#session-emergency")
        assert not sink.keys and not host.relay.armed and host.capture.ready()
        assert await page.evaluate("ConsoleBridge.status(ConsoleCore.state(), 1).video === 'stale'")
    await page.wait_for_selector("#arm:enabled")
    assert await page.is_disabled("#combo-bar button:first-child") and not host.relay.armed
    assert sent.count("key_sequence") == count + 1
    print("PASS stalled controller video disarms typing and recovery needs explicit enable")

    viewer = await tab()
    await viewer.wait_for_selector('#role:has-text("Read-only")')
    await viewer.wait_for_selector("#hud-toggle")
    count = sent.count("key_sequence")
    assert await viewer.is_hidden("#combo-bar") and await viewer.is_hidden("#paste-open")
    await viewer.close()
    await page.bring_to_front()
    await page.click("#session-start")
    await page.wait_for_selector('#session-state[data-state="running"]')
    assert await page.is_disabled("#paste-open") and await page.is_disabled("#combo-bar button:first-child")
    assert sent.count("key_sequence") == count
    host.relay.session.engine.crash()
    await page.wait_for_selector('#alert-chip:has-text("FAULT")')
    await page.click("#session-emergency")
    await page.wait_for_selector('#session-state[data-state="stopped"]')
    print("PASS viewer, session exclusion and fault alert")

    for width in (320, 390, 1024, 1280):
        await page.set_viewport_size({"width": width, "height": 800})
        assert await page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if width < 1000:
            continue
        for mode in ("fit", "actual", "fill"):
            await page.select_option("#view-mode", mode)
            await page.click("#arm")
            await page.wait_for_selector("#surface.active")
            sink.position = None
            await page.click("#surface")
            await until(lambda: sink.position)
            assert all(abs(axis - .5) < .005 for axis in sink.position)
            await page.click("#stop")
            await page.wait_for_selector("#arm:enabled")
    print("PASS viewport mapping and four responsive widths")

    await page.click("#hud-toggle")
    await page.wait_for_selector('#hud:has-text("Controller")')
    assert "Capture" in await page.inner_text("#hud")
    for value in ("unknown", "pending", "failed", "sent"):
        host.relay.release_status = value
        await page.wait_for_selector(f'#hud [data-release="{value}"]')
    async with page.expect_download() as download:
        await page.click("#diag-export")
    snapshot = (await (await download.value).path()).read_text()
    assert json.loads(snapshot)["schema"] == 1
    assert all(secret not in snapshot for secret in [origin, host.auth.code, *host.auth.sessions])
    assert await page.evaluate("!document.cookie && !localStorage.length && !sessionStorage.length")
    print("PASS HUD release badges, redacted download and empty storage")
    await host.disconnect()
    await page.wait_for_selector('#alert-chip:has-text("OFFLINE")')
    await page.close()
    await until(lambda: host.relay.owner is None)
    requests.clear()
    original = host.summary

    def legacy(token):
        info = original(token)
        del info["features"], info["sequence"]
        return info

    host.summary = legacy
    page = await tab()
    await page.wait_for_selector("#arm:enabled")
    assert not requests.intersection(assets) and await page.is_hidden("#extras")
    assert not errors
    await context.close()
    print("PASS offline alert, legacy asset gating, same origin and no page errors")


async def run():
    sink = FakeHID()
    edges, original = [], sink.key

    def record(key, down):
        edges.append((key, down, time.monotonic()))
        original(key, down)

    sink.key = record
    host = Console(sink)
    runner = web.AppRunner(host.app, access_log=None, handler_cancellation=True, shutdown_timeout=1)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        async with async_playwright() as pw:
            browser = await pw.chromium.launch()
            try:
                await exercise(browser, host, sink, "http://127.0.0.1:" + str(runner.addresses[0][1]), edges)
            finally:
                await browser.close()
    finally:
        await runner.cleanup()


if __name__ == "__main__":
    try:
        asyncio.run(run())
    except Exception as exc:
        for frame in traceback.extract_tb(exc.__traceback__):
            if Path(frame.filename) == Path(__file__):
                print("Failure at", frame.name, frame.lineno)
        sys.exit(type(exc).__name__)
