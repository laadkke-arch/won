"""Pairing and stage budgets on the isolated manual-only browser fixture."""
import asyncio
from pathlib import Path
import traceback

from playwright.async_api import async_playwright

from audit import Wire, passed, ready, until
from mock_host import mock_host


async def exercise(page, host):
    wire = Wire(page)
    await page.goto(host.base)
    assert await page.locator("#pair button").count() == 1
    assert await page.locator('[role="alert"]').first.get_attribute("id") == "pair-error"
    assert await page.evaluate("document.activeElement.id === 'code'")
    before = len(wire.urls)
    await page.click("details summary")
    assert await page.is_visible("details[open] p") and len(wire.urls) == before

    # Hold the request until we have inspected the in-flight UI.
    resume = asyncio.Event()

    async def hold(route):
        await resume.wait()
        await route.continue_()

    await page.route("**/api/pair", hold)
    try:
        await page.fill("#code", host.code)
        await page.keyboard.press("Enter")
        await page.wait_for_selector('#pair-status:has-text("Contacting the capture host")')
        assert await page.is_disabled("#pair button") and not await page.input_value("#code")
    finally:
        resume.set()
    await ready(page)
    assert await page.evaluate("!document.cookie && !localStorage.length && !sessionStorage.length")
    wire.safe(host)
    passed("B-L2 keyboard pairing, local help, pending feedback and empty storage")

    assert await page.is_hidden("#session-panel") and await page.is_hidden("#extras")
    assert await page.inner_text("#link") == "Connected"
    assert await page.inner_text("#video-state") == "Live"
    assert await page.inner_text("#role") == "Controller"
    stage = await page.locator("#surface").bounding_box()
    bars = await page.evaluate("""() => document.querySelector("header").offsetHeight +
      document.querySelector(".dock").offsetHeight""")
    assert 90 <= bars <= 110 and 690 <= stage["height"] <= 710
    assert stage["x"] == 0 and stage["width"] == 1280
    await page.set_viewport_size({"width": 600, "height": 820})
    portrait = await page.locator("#surface").bounding_box()
    assert portrait["height"] > 348
    assert await page.evaluate("""() => [...document.querySelectorAll("body *")].every(el =>
      !el.checkVisibility() || !["fixed", "sticky"].includes(getComputedStyle(el).position))""")
    await page.click("#help")
    await page.click("#disconnect")
    await until(lambda: host.owner is None)
    wire.safe(host)
    passed(f'B-L1 legacy stage {stage["height"]} px, bars {bars} px, portrait {portrait["height"]:.1f} px')


async def run():
    async with mock_host() as host, async_playwright() as pw:
        browser = await pw.chromium.launch()
        try:
            page = await browser.new_page(viewport={"width": 1280, "height": 800})
            page.set_default_timeout(6000)
            await exercise(page, host)
            await page.close()
        finally:
            await browser.close()


if __name__ == "__main__":
    try:
        asyncio.run(run())
    except Exception as exc:
        # Playwright exceptions can include submitted form values.
        for frame in traceback.extract_tb(exc.__traceback__):
            if Path(frame.filename).parent == Path(__file__).parent:
                print("Failure at", frame.name, frame.lineno)
        raise SystemExit(type(exc).__name__) from None
