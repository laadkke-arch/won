# Verification

## Fake-device CI

The [workflow](.github/workflows/tests.yml) runs one test job in four configurations on pushes, pull requests and manual dispatch. The [matrix](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/run-job-variations) uses Node 24 throughout. The expected discovery totals below include the four controller stream checks. Hosted results for the previous version appear under Tested scope.

| Runner | CPython | Expected server discovery with no external adapter |
| --- | --- | --- |
| `ubuntu-latest` | 3.11, 3.13, 3.14 | 120 discovered, 119 passed, one external transport skip |
| `windows-latest` | 3.13 | 120 discovered, 116 passed, three Linux launcher skips and one external transport skip |

Use a fresh project environment as described in the [README](README.md). Activate it or replace `python` below with its interpreter. From the checkout root, leave `HID_V2_SRC` unset and use the same commands as CI. The workflow also limits OpenBLAS to one thread and checks `os.pidfd_open` on Linux before discovery so the launcher tests must run there.

```sh
python -m pip install -r requirements.txt
python -m pip check
python -B -m unittest discover -v -s server/tests
python -B -m examples.local_host
node --test "tests_browser/*.test.cjs"
node --test "desktop/tests/*.test.cjs"
python -B -m server --help
```

Expect 41 passing web Node tests, 18 passing desktop unit/security lint tests, a clean offline start and stop, successful help output and no dependency conflicts. Investigate unexpected skips. The workflow uses read-only repository access and needs no private settings or devices. Chromium, the Electron end-to-end suite and the interactive demo are separate because they need additional runtime setup or operator interaction.

## Server and local demo

For a supervised loopback smoke test, start the fake console separately.

```sh
python -B -m server start --fake-capture --fake-hid --port 0
```

Open the printed local URL, pair and check that the synthetic counter changes. Enable input, open Details, hold a key and check the count. Select STOP and verify release. Connect a second browser to check the read-only role. Disconnect the controller and reconnect the viewer to take over. End the demo with Ctrl+C. The server should remove the connection file and close the listening socket.

With the fake engine and manual input paused, choose **Start**, **Pause** and **Resume**. Check that the controller and viewer display the same state and increasing sequence. Manual input must remain disabled in both running and paused states. Select **Stop** twice, then start again and select **Emergency release** once. Check **Stopped** and the host release outcome separately. A viewer should see the session status and no available control actions.

For takeover, open Details and check **Capture synthetic · Manual fake · Engine fake**. Start and verify **Take manual control** is disabled. Pause, then choose **Take manual control** as controller. Wait for **Stopped** and **Last host release sent**. Check **Input paused** and explicitly enable input. Verify that the viewer never gains control. The offline example exercises host startup and cleanup without binding a port.

Run `python -B -m unittest -v server.tests.test_cli server.tests.test_session server.tests.test_safety server.tests.test_local_host` for focused checks. These cover non-tunnel shutdown, command order and retries, viewer isolation, takeover during disconnect or failure, late resume, stale output generations, startup checks, failed and blocked neutral writes, capture age and sequence, last-viewer departure, delayed polls at the release deadline and shutdown timeouts. Use the [integration checklist](docs/HOST_INTEGRATION.md#handoff-checklist) for host acceptance.

Additional checks cover loss of capture while keys and buttons are held, a healthy viewer alongside a stalled controller stream, replacement streams, re-enablement, quality changes during sessions and emergency release without video. An encoder barrier holds both workers across handler cancellation and checks that no replacement job starts before completion. Audit tests exercise redaction, failed writes and a blocked log destination. `server.tests.test_app.Admission` fills the shared HTTP budget and checks overload replies, POST timeout, cancellation, STOP, logout and cleanup.

Node runs the actual event handlers against an in-memory DOM and WebSocket. It checks missing or expired timing, late and rejected enable replies, viewer restrictions, quality selection and release controls. Chromium is still needed to verify real MJPEG decoding, pointer lock, focus and event ordering.

The automated suite uses ephemeral loopback sites, mock capture failures, synthetic frames, a fake sink and a local tunnel stand-in. Intentional failure cases log `capture_unavailable`, `control_fault`, `release_failed`, `relay_stop_timeout` and `capture_stop_timeout`. No test requires a physical input device or a public tunnel. The optional HID compatibility test runs only when `HID_V2_SRC` points to a configured external package. It uses memory-only serial ports. Management script tests require Linux and pidfd support.

## Optional browser tests

The helper scripts target Linux x86-64 with Bash and Python 3.11–3.14. Run `bash scripts/setup.sh` first to create the project environment. The browser setup downloads Playwright, Chromium and test dependencies into the ignored `tests_browser/.runtime/` directory. If shared libraries are missing, its fallback uses Ubuntu package downloads and local extraction with `apt-get` and `dpkg-deb`. It does not install system packages. On other distributions, use a compatible environment with the required libraries already available.

```sh
bash tests_browser/setup.sh
bash scripts/test_browser.sh
bash tests_browser/run.sh
bash scripts/test_browser_extras.sh
```

The first test command starts the real server implementation with synthetic capture, fake engine and fake sink. It checks browser pairing, decoded motion, keyboard, button, pointer and wheel effects, viewer isolation, disconnect release, takeover, STOP, sign-out and teardown. It also checks session commands, rejection, confirmed stop, emergency release, engine failure, fault recovery and the sink's release count. The second runs Node logic tests and Chromium checks against a separate loopback fixture for browser behavior such as reconnects and focus loss.

To reuse an existing browser runtime, set `WON_BROWSER_RUNTIME` to its absolute directory and omit browser setup. The backend browser runner also accepts `WON_PYTHON` as an absolute path to a project Python interpreter with the same Python minor version as the browser environment.

On Windows with Node installed, use PowerShell from the project root after setting up the demo environment.

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PWD 'tests_browser/.runtime/browsers'
$env:PLAYWRIGHT_PACKAGES = Join-Path $PWD '.venv/Lib/site-packages'
.\.venv\Scripts\python.exe -m pip install playwright==1.66.1 pillow==13.0.0
.\.venv\Scripts\python.exe -m playwright install chromium --only-shell
.\.venv\Scripts\python.exe -B -m server.tests.browser
node --test "tests_browser/*.test.cjs"
.\.venv\Scripts\python.exe -B tests_browser/audit.py
.\.venv\Scripts\python.exe -B -m server.tests.browser_extras
.\.venv\Scripts\python.exe -B -m server.tests.browser_polish
.\.venv\Scripts\python.exe -B tests_browser/polish_audit.py
.\.venv\Scripts\python.exe -B -m server.tests.browser_i18n
```

The language runner checks both the WebDriver English default and a simulated Korean browser without the automation flag. It switches languages on the pairing and console pages, verifies storage and the existing pairing cookie, and checks the session, manual controls, dialogs, HUD and timeline. It also checks that status and export tokens stay in English.

The two polish runners check the revised action bar, initial decode, preset changes, stream stalls during pause, release failures, fixed action positions, focus, shortcuts, responsive sizing and rendering budgets. On any platform, use a Python environment with the browser dependencies and set the Playwright paths for the real-host runners.

The extras runner checks feature-gated loading, combo ordering and timing, paste conversion and cancellation, role and session restrictions, viewport mapping, HUD and alert states, redacted export and storage. It uses synthetic capture and an in-memory HID sink. A stalled controller stream during typing must cancel the active group, stop all later groups, raise a stale-video alert and leave the grant off after recovery.

## Desktop operator app

After Python setup, stop any local host in this checkout. Run on an interactive Windows desktop with Git history containing `0d1121b`. The compatibility test extracts its original server and web files to a temporary directory and checks a controller-bound stream, manual enablement and observed STOP. The app uses separate temporary user data directories. The tests open desktop windows and register the app shortcut during execution.

```powershell
cd desktop
npm.cmd ci
npm.cmd run setup
npm.cmd test
node --test tests/lint-security.test.cjs
npm.cmd run test:e2e
npm.cmd audit
cd ..
```

The standalone security lint is also included in `npm.cmd test`. The E2E command runs all three files with `node --test --test-concurrency=1 "tests/e2e/*.spec.cjs"` to avoid sharing the host lock and shortcut concurrently. The language tests set `WON_OPERATOR_TEST=1` and `WON_TEST_LOCALE=ko` for Korean. Other Node test launches default to English. Normal launches follow Electron’s locale.

For a focused host registration check, run `node --test --test-name-pattern "T-E8 save" tests/e2e/operator.spec.cjs` from `desktop/`. This fixture disables proxy routing and DNS resolution in the test app. It exercises Open once, remote HTTP rejection, a temporary HTTPS save, Korean and English warnings, restart, failed connection and manual retry, editing to a stable HTTPS origin and confirmed deletion. The companion loopback test checks that pairing codes and cookies stay out of the profile and a fresh view prompts for pairing again.

The real Electron suite includes a 60-second demo, controller and viewer roles, a simulated lock, paired and legacy STOP feedback, timeout and second-press fallback, stale status, navigation and permission denials, focus loss, compact mode, renderer recovery, one-dialog diagnostics and normal and abrupt parent shutdown. The test harness drops bridge replies or status in main to exercise missing messages. It simulates the shortcut callback and screen lock. It substitutes a save destination for the native dialog and verifies the actual JSON file.

Compact-mode tests dispatch touch and wheel events before and after a page reload. They check page events, outbound commands and host state, then verify that STOP works and Restore permits input again. They also exercise an unexpected live-input status, open development tools and a simulated debugger attachment failure. A separate test closes the console page during STOP and checks for an unconfirmed release with no main-process exception. Physical touchscreen testing remains outstanding.

For a manual pass, verify the global shortcut with the app in the background, tray behavior, native save dialog, lock and suspend on the target laptop. Check feedback after a failed release and have an independent stop path ready for any authorized physical test.

## Tested scope

### Saved capture hosts on Windows 11 x64

The local run passed **18 desktop unit and security checks, 41 web Node checks and 25 Electron checks** with no failures or skips. The temporary HTTPS fixture verified the warning in both languages, a saved profile across app restarts, manual reconnection and a change to a stable address. The saved host kept its name when the test delayed the connection status event. The loopback fixture required fresh pairing after restart. No live tunnel, hardware or deployment was used.

### Korean and English on Windows 11 x64

The local rerun passed all 235 previous checks and 15 new checks for **250 distinct passes, four expected skips and zero failures**. The 27 existing test files at `3cdf444` are unchanged. Run `git diff --name-status 3cdf444 -- server/tests tests_browser desktop/tests` to see the three additions.

| Suite | Passed | Skipped |
| --- | ---: | ---: |
| Python discovery | 116 | 4 |
| Web Node | 35 + 5 | 0 |
| Chromium, six runners in the order above | 11 + 11 + 10 + 12 + 2 + 7 | 0 |
| Desktop Node including security lint | 17 | 0 |
| Electron suite, including two new app tests and one preference and STOP validation test | 14 + 7 + 3 | 0 |

Three Linux launcher tests and one optional external HID test skipped. The four security checks also passed separately and count once. The offline example, CLI help and dependency checks passed. npm audit found zero vulnerabilities.

On a Korean Windows system Electron selected Korean without a test override. At 1360 × 816, **호스트 저장** and **Save host** both ended at 734 px in a 779 px content area. The app switched the pairing page and demo console in place. The Korean browser checks found no horizontal overflow or wrapped button text at 1360 × 920, 1360 × 816, 1280 × 800, 1024 × 640, 720 × 800 and 390 × 844. Emergency release stayed in place through idle, running, paused and fault states. The five-second Korean idle check found zero mutations outside the round-trip time, Details and optional controls. Tests used synthetic capture, a fake engine and in-memory input over loopback. Physical input delivery and remote routing remain unverified.

### Operator UI polish on Windows 11 x64

Local verification used CPython 3.13.17, Node 24.23.0, Playwright 1.66.1, Chromium 161 and Electron 45.8.2. The local demo used synthetic capture, an in-memory sink and the fake engine. The checks used loopback only. The [specification](docs/UI_POLISH_SPEC.md) and [review decisions](docs/UI_POLISH_REVIEW.md) describe the budgets.

| Suite | Passed | Skipped | Failed |
| --- | ---: | ---: | ---: |
| Python discovery | 116 | 4 | 0 |
| Web Node | 35 | 0 | 0 |
| Chromium real host, fixture and extras | 11 + 11 + 10 | 0 | 0 |
| Chromium polish and legacy fixture | 12 + 2 | 0 | 0 |
| Desktop Node including security lint | 17 | 0 | 0 |
| Standalone security lint rerun | 4 | 0 | 0 |
| Real Electron, original and polish | 14 + 7 | 0 | 0 |

Pass 3 had **235 distinct passes, four expected skips and zero failures**, counting the security lint once. The skips were the three Linux launcher tests and the optional external transport. The offline example, dependency check and CLI help succeeded. The npm audit found no vulnerabilities. All 21 files already present in the three test directories at `ad6d617` are unchanged. Verify with `git diff --name-status ad6d617 -- server/tests tests_browser desktop/tests`. Only added files should appear.

Chromium check B-12 covers the [V-12 fix](docs/UI_POLISH_VERIFICATION.md#pass-3-resolves-v-12). After a simulated link gap in Fill, the release notice and the crop warning were both visible at 1280 × 800, 1024 × 640, 720 × 800 and 390 × 844. A separate check found the notice by its accessible status role at every size. Screen reader audio was not tested.

After the [visual audit](docs/UI_POLISH_VERIFICATION.md), Chromium check B-11 reproduced the missing border with the earlier stylesheet. The check now samples all four edges of in-memory screenshots of the live synthetic stream. Every pixel of the 2 px input border matched the accent color in Fit, Fill, Focus view and fullscreen. The 3 px keyboard focus ring also matched on all four edges. All 45 hit tests reached the display surface.

A separate layout check covered 20 viewport and input configurations from 320 to 1360 px wide. Within each configuration, the vertical position of Emergency release and the stage height stayed constant across live input and simulated session states. The stage measured 436 px at 1024 × 640 and 219 px at 390 × 844 with touch emulation. In a 1360 × 816 Electron window with no saved hosts, Save host had 45 px of space below it and the page needed no scrolling.

| Measurement | Observed | Budget |
| --- | ---: | ---: |
| Stage at 1280 × 800, legacy host | 699 px | 690–710 px |
| Stage at 1280 × 800, idle enhanced host | 596 px | ≥ 590 px |
| Stage at 1280 × 800, Focus | 718 px | ≥ 700 px |
| Idle DOM changes over 5 s outside RTT, Details and optional key controls | 0 | 0 |
| Screen rectangle reads across 300 moves in one second | 4 | ≤ 6 |
| Longest heartbeat gap over 10 s of motion | 103.0 ms | < 300 ms |
| Long tasks during motion | None observed | < 200 ms |
| Resting pointer moves over 3 s | 0 | 0 |
| Host streams and capture viewers within 2 s of six preset changes | 1 each | 1 each |
| New HUD nodes after mount | 0 | 0 |
| Card mutations on unchanged refresh | 0 | 0 |
| Main-to-shell IPC messages over 3 s without a host and steady with a host | 0 and 0 | 0 each |

The idle observer excludes `#rtt`, `#details` and `#extras`. The independent key module still updates its own controls. A 300 ms simulated outbound delay on the fake host produced a slow round-trip indication. Enable and Start succeeded without a reconnect. A simulated hidden event released input. Headless Chromium kept the background document visible and the controller present after two seconds, so actual hidden-tab throttling remains unverified.

This pass did not test a real wide-area route, physical capture or input, an external engine, physical shortcut or touchscreen events, switching applications with Alt+Tab, a native lock or suspend, packaged builds, Linux or macOS. Check these separately under supervision. Hosted CI has not run for this pass.

### Operator app and v3 additions (after merging `8292d50` and enabling hosted CI)

- **Hosted GitHub Actions (`bbbdce1`, PR #1):** all four matrix jobs passed (`ubuntu-latest` Python 3.11, 3.13 and 3.14 each passed **115 of 116** server tests with 1 optional external HID skip, `os.pidfd_open` check, `examples.local_host`, `pip check`, **20/20** web Node tests, **13/13** desktop unit/security lint tests and CLI help; `windows-latest` Python 3.13 passed **112 of 116** server tests with 4 expected skips plus all other checks). This run caught and resolved a Linux 64 KiB vs Windows 4 KiB pipe-buffer assumption in `server/tests/test_logs.py`.
- **Local Windows 11 x64 verification** (CPython 3.13.17, Node 24.23.0, Electron 45.8.2, Playwright 1.66.1): server discovery passed **111/115** (pre-`bbbdce1`, +1 new deterministic log test = **112/116**), `examples.local_host` and `pip check` passed, **20/20** web Node tests passed, Chromium 161 passed **11 real-host, 11 fixture and 10 extras checks**, desktop unit/security lint passed **13/13** (`npm audit` 0 vulnerabilities), and real Electron E2E passed **14/14** (including compact-mode touch/wheel blocking across reloads, safe disposal during STOP, and minimize/hide session stop even when Windows retains focus on a minimized window). The frozen host and test files match `origin/main`. See [final verification](docs/FINAL_VERIFICATION.md) for the independent audit record.
- Windows-specific findings included an uninitialized optional tunnel reader during normal shutdown, the first byte of the Windows lock file being exclusively locked, a need to isolate the demo launcher from the parent's Windows process job so the lifeline can clean up, and checking `win.isMinimized() || !win.isVisible()` in addition to `!win.isFocused()` on focus loss. The minimize test checked page blur and status within 300 ms.
- This pass did not run Linux Chromium/Electron or Linux `examples/won.service`, macOS, a live TLS proxy or tunnel, physical capture or HID equipment, a real session engine, a physical touchscreen, physical shortcut presses, a real OS lock or suspend, or packaged builds. Re-run both original Chromium suites on Linux before merge if desired. Device tests require separate local supervision and independent physical verification.

### Capture-host M5 checks at `8292d50`

- **Static M5 checks.** Two YAML parsers agreed on the workflow. It passed validation against the [GitHub workflow schema](https://www.schemastore.org/github-workflow.json). The four matrix entries, pinned action inputs and test commands were checked. The user unit was parsed locally and its launch arguments matched the CLI's loopback and fake-device defaults.
- **Windows rerun for M5** used the existing project environment on Windows x64, CPython 3.13.14 and Node 24.23.0. **84 server tests discovered, 80 passed, four skipped** (three Linux/pidfd launcher tests and the optional external transport). **All 14 Node tests**, the offline example, `pip check` and CLI help passed. The no-tunnel regression exercised cleanup with simulated signals, listener and connection file. The prior focused CLI, session, safety and offline host run passed 52 of 55 with the three Linux skips.
- **Prior Linux verification** used Linux x86-64 and CPython 3.14.4 in a fresh project environment after the no-tunnel cleanup fix. **84 server tests discovered, 83 passed, one optional external transport skipped**. Linux launcher tests including start/rotate/status/stop and the offline tunnel lifecycle passed. The offline example, `pip check` and CLI help passed. **Node 14/14**, backend Chromium **11/11** and fixture Chromium **11/11** passed using an existing external Playwright/Chromium runtime. Fake start/status/pair/API/stream checks passed. Normal stop and supervisor exit both returned 0. The connection file was removed and no listener, process or runtime file remained.
- **Pending verification.** Review the first GitHub Actions run and test the [user unit and operational procedures](docs/DEPLOYMENT.md) on Linux. Repeat the browser checks with a clean Linux browser setup and run the fake suite and browser checks on macOS. Real devices, neutral delivery, watchdog timing, external engine integration, supervised private routing and public tunnel connectivity remain unverified. Physical checks require separate authorization and local supervision.

### Earlier runs

- M3 on Windows x64, CPython 3.13.14. Server discovery passed 65 of 69 tests. Three Linux launcher tests and the optional external transport test skipped. All nine Node logic tests, the offline host example and the dependency check passed. The Chromium checks were extended but could not run here. Both runners reported `ModuleNotFoundError: No module named 'playwright'` and the project browser runtime was absent.
- M2 on Windows x64, CPython 3.13.14, fresh environment. Server discovery passed 44 of 48 tests and skipped three Linux launcher tests and the optional external transport test. The session suite exercised both bridge links with in-memory ports and simulated a failed write. Chromium passed ten backend and eleven fixture checks. Node passed seven logic tests.
- The earlier manual-control baseline passed 28 server tests on Linux x86-64 with CPython 3.11–3.14, plus a separate in-memory transport check, eight backend Chromium checks, seven Node tests and eleven fixture checks.
- Fake holds and memory-port writes verify software ordering and attempted release. They cannot establish physical neutral state, driver timing or watchdog operation.
