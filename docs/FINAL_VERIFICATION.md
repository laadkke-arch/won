# Final verification — operator app branch

Independent audit of `laadkke-arch/won-operator-app`, run on Windows 11 x64 on 2026-12-26. The first pass covered `157a412` against the capture host at `0d1121b`. This update re-verifies the fixes in `5dd805c`. The audit changed no code or test file.

## Verdict

**`APPROVE_FOR_PUSH_AND_PR`** — B1 is resolved, and no blocking finding is open.

`origin/main` has moved to `8292d50` since the first pass. The branch now conflicts with it in two documents, so merge `main` into the branch before merging the pull request. See [Merging with main](#merging-with-main).

| Area | Result |
| --- | --- |
| Git hygiene and frozen files | Pass |
| Capture-host server additions | Pass, notes A6 and A7 |
| Web console layer | Pass, note A8 |
| Desktop app security and isolation | Pass |
| Desktop app safety behavior | Pass, note A3. B1 and A1 are fixed |
| Merge with current `origin/main` | Conflicts in two documents, none in code |

## Fixes re-verified in `5dd805c`

| # | Original finding | Status | Evidence |
| --- | --- | --- | --- |
| B1 | Compact "watch only" mode accepted touch, which could enable input, click the source display and start a session | **Fixed** | See below |
| A1 | `dispose()` threw when the console page closed itself, which hid "Host release NOT confirmed" during STOP | Fixed | The new test closes the page during STOP. The message appears, no exception is raised, the host holds nothing and Reconnect is offered |
| A2 | The demo log allowlist predated the merge | Fixed | The 62 allowed names equal the 62 names found in the host source. Extra fields and unknown names are still rejected |
| A4 | `--public-host 1.2.3.0x` was accepted | Fixed | Rejected, with a new case in `test_dns_only`. Valid names still pass |
| A5 | Totals and the specification were out of date | Fixed | The totals in `VERIFICATION.md` match this run. The specification starts with a note on the merged input rules |

### How B1 was checked

`desktop/main.js` now tells Chromium to ignore all input to the console view while compact. It hides the view until Chromium confirms, applies the guard again after a page load, and closes the view if the guard cannot be set or is lost. If a controller still reports live input while compact, main sends STOP.

| Case while compact | Result |
| --- | --- |
| Tap **Enable input**, the display and **Start**, and use the wheel, before and after a page reload | No touch or wheel event reached the page. Nothing was sent. Host not armed, session `idle` |
| STOP from the strip and through the shortcut callback | Release sent, engine stopped |
| **Restore** | Touch and wheel work again and input can be enabled |
| Compact selected before connecting | Guard active once the page loaded, nothing sent |
| Renderer crash, then automatic reload | Guard active again, nothing sent |
| Nine rapid switches between compact and normal | Final state correct in both directions |
| Development tools open | Guard attached, nothing sent, also after closing the tools |
| Guard cannot attach, is rejected, or is lost later | View closed with "Host release NOT confirmed". Host dropped the controller |
| Guard never answers | View stayed hidden and closed after 1.1 s |
| Reload on a slow connection (700 ms latency) | View hidden until the guard was active again, 2.4 s |
| Read-only viewer | Video stayed visible, **Restore** worked |
| Unmodified `0d1121b` host, input live on entry | Input paused, release sent, nothing sent afterwards |
| Session running on entry, with real window focus | The session stops. `157a412` did the same |

The new tests are effective. A1, both B1 tests and the extended compact test fail with the `main.js` from `157a412`. They also detected six deliberately broken versions of the fix: guard sent with the wrong value, guard not applied after a reload, input not restored, attach failure ignored, no live-input STOP, and no check for a destroyed page.

**Limit of the evidence.** Touches were synthesized through the DevTools protocol. This laptop has no touchscreen, so a physical screen was not tested.

## Blocking findings

None open.

## Merging with main

`origin/main` is at `8292d50`, one commit after `0d1121b`. It adds a CI template, a deployment runbook, a service unit and a changelog, and it changes no server, web or test file. A simulated merge gave these results:

| # | Note | Suggested action |
| --- | --- | --- |
| M1 | Content conflicts in `VERIFICATION.md` and `docs/ROADMAP.md`. `README.md` merges cleanly. The only non-Markdown differences from this branch are two new files, `docs/ci/tests.yml` and `examples/won.service`. | Merge `main` into the branch and resolve both documents by hand. Keep both sets of results |
| M2 | Text from `main` is incomplete or wrong once this branch is merged. `docs/DEPLOYMENT.md` says the CLI has no private-route hostname option, but this branch adds `--public-host`. The runbook and the CI template run only `logic.test.cjs`, so `extras.test.cjs` is skipped. `VERIFICATION.md` expects 14 Node tests, and the branch has 20. | Correct these in the same merge. Use `node --test "tests_browser/*.test.cjs"` in both places |

This branch's CLI accepts the options in the new service unit. The merged result itself was not tested, so repeat the suites after the merge.

## Minor and advisory notes still open

None of these blocks the push.

| # | Note | Suggested action |
| --- | --- | --- |
| A3 | A damaged `profiles.json`, or one with a disallowed entry, makes the app exit with code 1 and no message. Writes are atomic, so this is unlikely. | Show an error, or start with an empty list and keep the bad file |
| A6 | Already in `0d1121b`: in tunnel mode a `Host` with different letter case passes the origin check but is counted in the loopback pairing bucket instead of its `CF-Connecting-IP` bucket. Whether a real tunnel edge forwards such a value was not tested. | For the capture-host session: compare in lower case, as proxy mode does |
| A7 | "Fresh video" means a frame within the last two seconds, as defined in `0d1121b`. A sequence can therefore continue for up to about two seconds after the last delivered frame. | Known limit, no change needed on this branch |
| A8 | From code reading, not reproduced: any host `error` message settles a pending page command as `unavailable` (`web/app.js:536-538`). An error for earlier input that arrives between STOP and its acknowledgement would make the app close the view although the release succeeded. This errs on the safe side. | Optional: settle only on errors that concern the command |

## Verified commands and observed results

All of these were run again at `5dd805c`, with CPython 3.13.17, Node 24.23.0, npm 11.21.3, Electron 45.8.2, Playwright 1.66.1 and Chromium 161. The installed `.venv`, `node_modules` and browser files were reused. `npm ci` was not repeated.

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
| `npm.cmd run test:e2e` in `desktop` | 14 | 0 | 0 |

The four skips are three Linux launcher tests and one test for an optional external HID package. The Chromium runs used `PLAYWRIGHT_BROWSERS_PATH` set to `tests_browser/.runtime/browsers` and `PLAYWRIGHT_PACKAGES` set to `.venv/Lib/site-packages`.

### Repository checks

| Check | Result |
| --- | --- |
| `git fetch origin main`, then `git rev-parse origin/main` | `8292d50`, no longer `0d1121b` |
| `git rev-list --left-right --count origin/main...HEAD` at `5dd805c` | `1 7` |
| `git diff --stat 0d1121b..HEAD --` with all 18 frozen files | Empty. `8292d50` does not change them either |
| `git ls-files -ci --exclude-standard` | Empty |
| `git diff --check 0d1121b..HEAD` | Exit 0 |
| Secrets, device paths, personal paths and target-specific wording | None found in the first pass or in the later commits |
| `desktop/package-lock.json` | Unchanged since the first pass: 14 packages, all from the npm registry with integrity values, no install scripts |

### Probes from the first pass

These ran at `157a412` and were not repeated. Since then the only server change is the `--public-host` check, and the web files are unchanged. All temporary scripts from both passes were kept outside the repository and have been deleted.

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
| Compact mode | Keys, mouse, wheel and synthesized touch blocked, including reload, crash and guard failure | A physical touchscreen |
| Focus loss | Minimize, through the end-to-end test. Entering compact with real window focus | Switching to another program |
| Global shortcut, lock and suspend | Shortcut registered. Shortcut callback and lock event simulated | A physical key press, a real lock and a real suspend |
| Tray and save dialog | Not exercised by hand. Export tested with a substituted dialog | Manual check on the operator laptop |
| Older hosts | The unmodified `0d1121b` server and page work through the page adapter, with weaker confirmation labeled | – |
| Merge with `8292d50` | Simulated only | Suites on the merged result |
| Packaging, macOS, license | – | Out of scope for this branch |
