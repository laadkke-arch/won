"""Live language changes on the synthetic loopback site, including the optional tools."""
import asyncio
from pathlib import Path
import re
import traceback
from urllib.parse import urlsplit

from aiohttp import web

from server.app import Console
from server.devices import FakeHID
from server.tests.browser import async_playwright, until


SIZES = ((1360, 920), (1360, 816), (1280, 800), (1024, 640), (720, 800), (390, 844))


async def fits(page):
    original = page.viewport_size
    positions = []
    for width, height in SIZES:
        await page.set_viewport_size({"width": width, "height": height})
        issues, emergency = await page.evaluate("""() => {
          const bad = document.documentElement.scrollWidth > innerWidth ? ["page"] : [];
          for (const el of document.querySelectorAll("button, dialog[open]")) {
            if (!el.checkVisibility({visibilityProperty:true})) continue;
            const r = el.getBoundingClientRect();
            if (r.left < 0 || r.right > innerWidth || el.scrollWidth > el.clientWidth + 1) bad.push(el.id);
            if (el.tagName !== "BUTTON") continue;
            const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            const range = document.createRange();
            while (text.nextNode()) {
              range.selectNodeContents(text.currentNode);
              if ([...range.getClientRects()].filter(r => r.width > 0).length > 1) bad.push(el.id || "button");
            }
          }
          const r = document.getElementById("session-emergency")?.getBoundingClientRect();
          return [bad, r && [r.x, r.y, r.width, r.height]];
        }""")
        if issues:
            print("Layout failure at", width, height, issues)
            raise AssertionError
        positions.append(emergency)
    await page.set_viewport_size(original)
    return positions


async def language(page, lang):
    assert await page.get_attribute("html", "lang") == lang
    assert await page.title() == ("원격 콘솔" if lang == "ko" else "Remote console")
    assert await page.inner_text("#lang-toggle") == ("EN" if lang == "ko" else "한국어")
    assert await page.evaluate("!document.cookie && !localStorage.length && !sessionStorage.length")


async def localized(page, selectors):
    labels = await page.locator(selectors).all_text_contents()
    assert labels and all(re.search("[가-힣]", label) for label in labels)


async def idle(page):
    await page.wait_for_selector('#rtt[data-level="good"]')
    # Same budget as B-6. The key controls in #extras own their own writes.
    count = await page.evaluate("""async () => {
      let changes = 0;
      const observer = new MutationObserver(records => {
        for (const {target} of records) {
          const el = target.nodeType === 1 ? target : target.parentElement;
          if (!el?.closest("#rtt, #details, #extras")) changes++;
        }
      });
      observer.observe(document.documentElement, {childList:true, attributes:true, characterData:true, subtree:true});
      await new Promise(resolve => setTimeout(resolve, 5000));
      observer.disconnect();
      return changes;
    }""")
    assert count == 0
    print(f"PASS Korean idle rendering, {count} DOM mutations in 5 s")


async def sessions(page, host, sink, idle_positions):
    async def command(action, state, label):
        await page.click("#session-" + action)
        await page.wait_for_selector(f'#session-state[data-state="{state}"]')
        assert await page.inner_text("#session-state") == label
        await localized(page, "#action-reason, #session-note, #release-state")

    await command("start", "running", "실행 중")
    assert await page.is_disabled("#arm") and await page.inner_text("#session-pause") == "일시정지"
    await localized(page, "#manual-reason, #input-state")
    assert await fits(page) == idle_positions
    emergency = page.locator("#session-emergency")
    before = await emergency.bounding_box()
    await page.click("#session-stop")
    assert await page.inner_text("#session-stop") == "정지 확인"
    assert await emergency.bounding_box() == before
    await page.click("#lang-toggle")
    assert await page.inner_text("#session-stop") == "Confirm stop"
    await page.click("#lang-toggle")
    assert await page.inner_text("#session-stop") == "정지 확인"
    assert host.relay.session.engine.state == "running"
    await command("pause", "paused", "일시정지됨")
    assert await page.inner_text("#session-resume") == "재개"
    assert await page.inner_text("#session-takeover") == "수동 제어 전환"
    assert await page.is_disabled("#arm")
    assert await fits(page) == idle_positions
    await command("resume", "running", "실행 중")
    host.relay.session.engine.crash()
    await page.wait_for_selector('#session-state[data-state="fault"]')
    assert await page.inner_text("#session-state") == await page.inner_text("#alert-chip") == "오류"
    assert "비상 해제" in await page.inner_text("#action-reason")
    assert await page.is_disabled("#arm") and await page.is_disabled("#session-start")
    await localized(page, "#session-error, #notice")
    assert await fits(page) == idle_positions
    await command("emergency", "stopped", "정지됨")
    await page.wait_for_selector("#arm:enabled")
    assert await page.inner_text("#input-state") == "입력 일시정지됨"
    await page.click("#arm")
    await page.wait_for_selector("#surface.active")
    assert await page.inner_text("#input-state") == "입력 활성"
    await page.keyboard.down("a")
    await until(lambda: sink.keys == {"A"})
    await page.keyboard.press("Escape")
    await page.keyboard.up("a")
    await until(lambda: not sink.keys and not host.relay.armed)
    await page.wait_for_selector("#arm:enabled")
    await localized(page, "#notice")
    print("PASS Korean run, confirmation, pause, resume, fault, emergency release and manual Esc")


async def tools(page):
    await page.select_option("#view-mode", "fill")
    assert await page.inner_text("#view-mode option:checked") == "채우기"
    assert "포인터" in await page.inner_text("#view-warn")
    await fits(page)
    await page.click("#details-toggle")
    await page.click("#hud-toggle")
    await page.wait_for_selector('#hud:has-text("제어 중")')
    assert "캡처" in await page.inner_text("#hud")
    assert await page.locator("#timeline li").count() == 6
    await localized(page, "#details h2, #details dt, #timeline li, #d-guide, #host-modes")
    await fits(page)
    await page.click("#lang-toggle")
    assert "Controller" in await page.inner_text("#hud")
    assert not re.search("[가-힣]", await page.inner_text("#timeline"))
    assert await page.input_value("#view-mode") == "fill"
    await page.click("#lang-toggle")
    await localized(page, "#timeline li, #hud, #view-warn, #diag-export")
    # Check machine values in the renderer without exporting a file.
    assert await page.evaluate("""() => {
      const d = ConsoleDiag.snapshot(), s = ConsoleBridge.status(ConsoleCore.state(), 1);
      return d.kind === "remote-console-diagnostics" && d.schema === 1 && d.events.length >= 6 &&
        d.client.view === "fill" && d.session.state === "stopped" && s.link === "connected" &&
        s.session.state === "stopped" && !/[가-힣]/.test(JSON.stringify([s, d]));
    }""")
    await page.click("#hud-toggle")
    await page.click("#details-toggle")
    await page.select_option("#view-mode", "fit")
    print("PASS Korean Fill, Details, HUD and six recent events with unchanged diagnostic tokens")

    await page.click("#help")
    await localized(page, "#guide h2, #guide h3, #guide p:not(:empty)")
    for name, label in (("reconnect", "다시 연결"), ("disconnect", "연결 끊기"), ("logout", "로그아웃")):
        assert await page.inner_text("#" + name) == label
        assert "세션" in await page.inner_text("#" + name + "-help")
    await fits(page)
    await page.click("#close")
    await page.click("#paste-open")
    await localized(page, "#paste-title, #paste-send, #paste-preview")
    assert await page.inner_text("#paste-close") == "취소"
    await page.fill("#paste-text", "한")
    await page.wait_for_selector("#paste-preview.invalid")
    await localized(page, "#paste-preview")
    assert await page.is_disabled("#paste-send")
    await page.fill("#paste-text", "abc")
    await localized(page, "#paste-preview")
    assert await page.is_enabled("#paste-send")
    await fits(page)
    await page.click("#paste-close")
    # The native dialog queues the close event that clears the draft.
    await page.wait_for_selector("#paste-send:disabled", state="attached")
    assert not await page.input_value("#paste-text")
    print("PASS Korean connection consequences and guarded text entry dialogs")


async def roles(page, origin):
    viewer = await page.context.new_page()
    await viewer.goto(origin, wait_until="domcontentloaded")
    await viewer.wait_for_selector('#role:has-text("읽기 전용")')
    assert await viewer.is_hidden("#arm") and await viewer.is_disabled("#stop")
    assert await viewer.locator(".session-controls button:disabled").count() == 6
    await localized(viewer, "#action-reason, #retry")
    await viewer.click("#lang-toggle")
    assert await viewer.inner_text("#role") == "Read-only" and await viewer.is_disabled("#stop")
    await viewer.close()
    await page.bring_to_front()
    await language(page, "ko")
    await page.click("#help")
    await page.click("#disconnect")
    await page.wait_for_selector('#session-panel[data-state="offline"]')
    assert await page.inner_text("#link") == "연결 끊김"
    assert await page.inner_text("#session-state") == "오프라인"
    await localized(page, "#placeholder, #action-reason, #notice, #retry")
    await page.click("#retry")
    await page.wait_for_selector("#arm:enabled")
    assert await page.inner_text("#input-state") == "입력 일시정지됨"
    print("PASS per-tab language, read-only isolation and paused reconnect")


async def exercise(browser, host, sink, origin, automatic):
    context = await browser.new_context(locale="ko-KR", viewport={"width": 1280, "height": 800})
    context.set_default_timeout(6500)
    if automatic:
        await context.add_init_script("""
          Object.defineProperty(navigator, "webdriver", {get: () => false});
          Object.defineProperty(navigator, "language", {get: () => "ko-KR"});
        """)
    requests, errors = [], []

    def inspect(url):
        parts = urlsplit(url)
        if (parts.netloc != urlsplit(origin).netloc or parts.fragment or host.auth.code in url or
                (parts.query and parts.path != "/stream.mjpg")):
            errors.append("address")
        requests.append(parts.path)

    page = await context.new_page()
    page.on("request", lambda request: inspect(request.url))
    page.on("websocket", lambda ws: inspect(ws.url))
    page.on("pageerror", lambda _: errors.append("runtime"))
    page.on("console", lambda msg: errors.append("console") if msg.type == "error" else None)
    await page.goto(origin)
    lang = "ko" if automatic else "en"
    await language(page, lang)
    assert await page.locator("#pair button").count() == 1 and not await page.locator("#pair #lang-toggle").count()
    if not automatic:
        await page.click("#lang-toggle")
    await language(page, "ko")
    await localized(page, "h1, #pair label, details summary")
    assert (await page.inner_text("#pair button")).strip() == "페어링 및 연결"
    await fits(page)
    await page.click("#lang-toggle")
    await language(page, "en")
    assert await page.inner_text("h1") == "Pair this device"
    assert sorted(requests) == ["/", "/assets/app.js", "/assets/style.css"]
    assert not await context.cookies()

    # A fresh document selects the language independently, even when pairing
    # in English on a Korean device. Neither choice is persisted by the page.
    await page.fill("#code", host.auth.code)
    await page.keyboard.press("Enter")
    await page.wait_for_selector("#session-start:enabled")
    await page.wait_for_selector("#paste-open:enabled")
    await page.wait_for_selector("#diag-export")
    await language(page, lang)
    assert await page.locator("header #lang-toggle").count() == 1
    assert await page.locator(".session-controls button").count() == 6
    owner = host.relay.owner
    before = len(requests)
    if not automatic:
        await page.click("#lang-toggle")
    await language(page, "ko")
    for name, label in (("link", "연결됨"), ("video-state", "실시간"), ("role", "제어 중"),
                        ("session-state", "대기"), ("session-start", "시작"), ("session-emergency", "비상 해제"),
                        ("input-state", "입력 일시정지됨"), ("arm", "입력 켜기")):
        assert await page.inner_text("#" + name) == label
    await localized(page, "#action-reason, #ready-list li, #quality option, #view-mode option")
    assert await page.evaluate("""() => ["chrome-toggle", "details-toggle", "full", "help"].every(id => {
      const button = document.getElementById(id);
      return /[가-힣]/.test(button.title) && /[가-힣]/.test(button.getAttribute("aria-label"));
    })""")
    idle_positions = await fits(page)
    await page.click("#lang-toggle")
    await language(page, "en")
    assert await page.inner_text("#role") == "Controller" and await page.inner_text("#session-start") == "Start"
    assert await page.inner_text("#input-state") == "Input paused"
    assert len(requests) == before and host.relay.owner is owner and not host.relay.armed
    assert not host.relay.session.engine.calls and not sink.edges
    if automatic:
        print("PASS automatic Korean on both pages, local toggles and six Korean viewport sizes")
        await page.click("#lang-toggle")
        await idle(page)
        await sessions(page, host, sink, idle_positions)
        await tools(page)
        await roles(page, origin)
        await language(page, "ko")
    else:
        print("PASS automated English defaults and live English to Korean to English on both pages")
    cookies = await context.cookies()
    assert len(cookies) == 1 and cookies[0]["httpOnly"] and cookies[0]["sameSite"] == "Strict"
    assert not errors and not host.errors
    await context.close()
    await until(lambda: not host.sockets and not host.streams)


async def run():
    sink = FakeHID()
    host = Console(sink)
    runner = web.AppRunner(host.app, access_log=None, handler_cancellation=True, shutdown_timeout=1)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", 0).start()
        origin = "http://127.0.0.1:" + str(runner.addresses[0][1])
        async with async_playwright() as pw:
            browser = await pw.chromium.launch()
            try:
                for automatic in (False, True):
                    await exercise(browser, host, sink, origin, automatic)
            finally:
                await browser.close()
    finally:
        await runner.cleanup()


if __name__ == "__main__":
    try:
        asyncio.run(run())
    except Exception as exc:
        # Browser call logs can include submitted form values.
        for frame in traceback.extract_tb(exc.__traceback__):
            if Path(frame.filename) == Path(__file__):
                print("Failure at", frame.name, frame.lineno)
        raise SystemExit(type(exc).__name__) from None
