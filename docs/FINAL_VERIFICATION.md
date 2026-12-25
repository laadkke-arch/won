# Final verification — operator app branch

Independent audit of `laadkke-arch/won-operator-app` at `157a412`, compared with `origin/main` at `0d1121b`. Run on Windows 11 x64 on 2026-12-26. No code or test file was changed.

## Verdict

**`FIX_BEFORE_PUSH`** — one blocking finding, in the desktop app only.

The server and web layers passed every check. All existing suites pass. The blocking finding is a gap that those suites do not cover: compact mode is labeled "Watch only", but touch input still controls the host from it.

| Area | Result |
| --- | --- |
| Git hygiene and frozen files | Pass |
| Capture-host server additions | Pass, minor notes A4, A6 and A7 |
| Web console layer | Pass, minor note A8 |
| Desktop app security and isolation | Pass |
| Desktop app safety behavior | **Fail: B1**. Also fix A1 in the same pass |

## Blocking findings

### B1. Compact "watch only" mode accepts touch input

**Where.** `desktop/main.js:187-208` (`accelerators`) and `desktop/main.js:157-179` (`setCompact`).

**What is wrong.** Compact mode blocks the console view with `before-input-event` (keys) and `before-mouse-event` (mouse). Neither event fires for touch, and the second does not fire for the wheel. Nothing else enforces the restriction. `desktop/README.md:39` says "Input is blocked in compact mode", and the button tooltip in `desktop/ui/shell.html:16` says "Watch only".

**Reproduction.** Start the local demo, select **Compact**, then send taps to the console page with `Input.dispatchTouchEvent`. Reproduced in repeated runs at `157a412`.

| Action while compact | Result |
| --- | --- |
| Native key, mouse button or mouse wheel, input paused | Nothing sent |
| Tap **Enable input** | `enable_input` sent, page shows **Input live**, host reports `armed: true` |
| Tap the source display after that | `mouse_move`, `mouse_button` down and `mouse_button` up sent to the host |
| Mouse wheel after that | `wheel` sent to the host |
| Tap **Start** | Session state becomes `running`, window still compact |

**Impact.** On a touchscreen laptop, stray taps on an always-on-top window can enable input, click on the source display or start a session engine. The host's own rules still apply: controller role, fresh video, explicit grant, deadman and STOP. STOP worked from compact mode in the same run. This is not an authorization bypass.

**Limit of the evidence.** The touches were synthesized through the DevTools protocol. This laptop reports no touchscreen (`maxTouchPoints` 0), so a physical screen was not tested.

**Fix.** Block input to the view itself, whatever device it comes from, and keep a backstop in main. This version was tested on a temporary copy:

```js
// Call from setCompact(value) after `compact = value`, when a view is open.
function watch(c, value) {
  const d = c.view.webContents?.debugger;
  if (!d) return;
  if (value && !d.isAttached()) d.attach("1.3");
  if (d.isAttached()) d.sendCommand("Input.setIgnoreInputEvents", {ignore: value})
    .then(() => { if (!value && d.isAttached()) d.detach(); })
    .catch(() => { if (value && current === c) fallback(); });
}
// Backstop in received(s), after the status has been accepted.
if (compact && s.controller && s.input === "live" && !pendingStop) press();
```

With it, taps on **Enable input**, the display and **Start** sent nothing, the wheel sent nothing, STOP still worked, and input could be enabled again after **Restore**.

Not tested with this fix: DevTools open at the same time, and a page reload while compact. Check both. Add an end-to-end test that taps **Enable input**, the display and **Start** in compact mode. Put a time limit on each tap, because an ignored touch is never acknowledged.

## Minor and advisory notes

None of these blocks the push. A1 is a small fix in the same file as B1 and should go in with it.

| # | Note | Suggested action |
| --- | --- | --- |
| A1 | **The destroyed-view fallback throws.** If the console page calls `window.close()`, the `destroyed` handler (`desktop/main.js:265`) runs `dispose()`, where `c.view.webContents` is already `undefined` (`main.js:118`). The operator gets Electron's JavaScript error dialog. During a pending STOP the strip never shows "Host release NOT confirmed". The host did release: no controller, nothing held, session `stopped`. Reconnect works. No page in this repository calls `window.close()`. | `const contents = c.view.webContents; if (contents && !contents.isDestroyed()) contents.close({waitForBeforeUnload: false});` On the temporary copy this restored the message and removed the exception |
| A2 | The demo log allowlist (`desktop/src/demo-parse.js:12`) predates the merge. Five `released_*` names are never emitted now. Current events such as `host_release_sent`, `host_release_failed`, `controller_lost`, `manual_video_lost`, `cleanup_failed` and the session events are dropped, so the demo history in exported diagnostics is incomplete. | Update the list |
| A3 | A damaged `profiles.json`, or one with a disallowed entry, makes the app exit with code 1 and no message. Writes are atomic, so this is unlikely. | Show an error, or start with an empty list and keep the bad file |
| A4 | `--public-host 1.2.3.0x` is accepted, although URL parsers read it as the address `1.2.3.0`. Every other numeric form tried was rejected. A browser would send a different `Host`, so requests should be refused. | Use `0x[0-9a-f]*` in the last-label check |
| A5 | `VERIFICATION.md:87` still gives totals from before the merge (95 server, 15 Node and 8 extras checks). `ARCHITECTURE_SPEC.md` still targets `a721010` and allows special keys while input is paused. `ROADMAP.md` records that change, the spec does not. | Update the totals and add a note at the top of the spec |
| A6 | Already in `0d1121b`: in tunnel mode a `Host` with different letter case passes the origin check but is counted in the loopback pairing bucket instead of its `CF-Connecting-IP` bucket. Whether a real tunnel edge forwards such a value was not tested. | For the capture-host session: compare in lower case, as proxy mode does |
| A7 | "Fresh video" means a frame within the last two seconds, as defined in `0d1121b`. A sequence can therefore continue for up to about two seconds after the last delivered frame. | Known limit, no change needed on this branch |
| A8 | From code reading, not reproduced: any host `error` message settles a pending page command as `unavailable` (`web/app.js:536-538`). An error for earlier input that arrives between STOP and its acknowledgement would make the app close the view although the release succeeded. This errs on the safe side. | Optional: settle only on errors that concern the command |

## Verified commands and observed results

CPython 3.13.17, Node 24.23.0, npm 11.21.3, Electron 45.8.2, Playwright 1.66.1, Chromium 161. The installed `.venv`, `node_modules` and browser files were reused. `npm ci` was not repeated.

| Command | Pass | Skip | Fail |
| --- | ---: | ---: | ---: |
| `.\.venv\Scripts\python.exe -m pip check` | No broken requirements | – | 0 |
| `.\.venv\Scripts\python.exe -B -m unittest discover -v -s server/tests` (115 run) | 111 | 4 | 0 |
| `.\.venv\Scripts\python.exe -B -m examples.local_host` | Exit 0 | – | 0 |
| `node --test "tests_browser/*.test.cjs"` | 20 | 0 | 0 |
| `.\.venv\Scripts\python.exe -B -m server.tests.browser` | 11 | 0 | 0 |
| `.\.venv\Scripts\python.exe -B tests_browser/audit.py` | 11 | 0 | 0 |
| `.\.venv\Scripts\python.exe -B -m server.tests.browser_extras` | 10 | 0 | 0 |
| `npm.cmd test` in `desktop` | 13 | 0 | 0 |
| `node --test tests/lint-security.test.cjs` in `desktop` (also counted in the 13) | 4 | 0 | 0 |
| `npm.cmd audit` in `desktop` | 0 vulnerabilities | – | 0 |
| `npm.cmd run test:e2e` in `desktop` | 11 | 0 | 0 |

The four skips are three Linux launcher tests and one test for an optional external HID package. The Chromium runs used `PLAYWRIGHT_BROWSERS_PATH` set to `tests_browser/.runtime/browsers` and `PLAYWRIGHT_PACKAGES` set to `.venv/Lib/site-packages`.

### Repository checks

| Check | Result |
| --- | --- |
| `git fetch origin main`, then `git rev-list --left-right --count origin/main...HEAD` | `0 5`; `origin/main` is still `0d1121b` |
| `git diff --stat 0d1121b..HEAD --` with all 18 frozen files | Empty |
| `git ls-files -ci --exclude-standard` | Empty |
| `git diff --check 0d1121b..HEAD` | Exit 0 |
| Secrets, device paths, personal paths, frames and target-specific wording, in the diff and in each commit | None found. Host names are examples or test values |
| `desktop/package-lock.json` | 14 packages, all from the npm registry with integrity values, no install scripts |

### Additional probes

These used temporary scripts outside the repository, since deleted.

| Probe | Result |
| --- | --- |
| 4,000 randomized relay runs on a simulated clock: lost or replaced video, silence, stalls, competing input and releases during sequences | No edge without a fresh view, a grant and a live controller. At most one edge per loop. Nothing held afterwards. No edge renewed the deadman. 5,406 sequences completed, 6,185 aborted, 6,386 refused |
| The same probe against three deliberately broken relays (no video check, deadman renewed by edges, no stall check) | All three detected |
| Real server with stderr never read, 2,500 `release_all` commands | All confirmed, slowest 2 ms. State and pairing still answered. Exit code 0 about 1.1 s after the lifeline closed |
| Proxy mode: 8 attempts with changing `CF-Connecting-IP`, then a direct loopback attempt | Blocked after 5. Direct pairing still succeeded. Tunnel mode still used the header |
| STOP against a scripted page: confirmed, failed, pending, unknown, rejected, silent and late replies, failed status, lost control, viewer | Correct in all ten cases. No reply closed the view after about 1.07 s. The viewer page received no STOP command |
| Console page stuck in an endless loop with input live, then STOP | Host dropped the controller in 0.7 s with nothing held |
| Simulated screen lock while a key was held | Key released, input paused |
| Untrusted page trying other origins through frames, images, redirects, forms, downloads, beacons, sockets and workers | No request reached the other origin |
| App data folder after a paired demo session | No pairing code, cookie name or session token |
| Preferences of the live shell and console views | Context isolation, sandbox and web security on. Node integration and webview off. Sessions in memory only |

## Verified and unverified scope

| Topic | Verified here | Still needs checking |
| --- | --- | --- |
| Key sequences | Admission and every edge recheck video and grant, on a simulated clock and over real sockets with fake devices | Timing and delivery on physical HID hardware |
| Release and STOP | Host release logic and app wording with a fake sink and fake engine | Physical neutral state, firmware watchdog, a real session engine |
| Logging and lifeline | Windows, real processes | Linux, including the service scripts and signals |
| `--public-host` | Option parsing with a simulated Linux platform, bucket and origin rules over loopback | A real TLS proxy on Linux |
| Tunnel mode | Bucket rules over loopback | A live tunnel |
| Browser console | Chromium on Windows | Both original Chromium suites on Linux or CI before merge, and other browsers |
| Compact mode | Keys and mouse buttons blocked. **Touch not blocked (B1)** | A physical touchscreen, after the fix |
| Focus loss | Minimize, through the existing end-to-end test | Switching to another program. A separate probe was inconclusive because its window never came to the foreground |
| Global shortcut, lock and suspend | Shortcut registered. Shortcut callback and lock event simulated | A physical key press, a real lock and a real suspend |
| Tray and save dialog | Not exercised by hand. Export tested with a substituted dialog | Manual check on the operator laptop |
| Older hosts | The unmodified `0d1121b` server and page work through the page adapter, with weaker confirmation labeled | – |
| Packaging, macOS, license | – | Out of scope for this branch |
