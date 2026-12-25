# Verification

## Server and local demo

Use a fresh project environment as described in the [README](README.md). From the checkout root, run these commands with that environment's Python interpreter.

```sh
python -m pip check
python -B -m unittest discover -v -s server/tests
python -B -m examples.local_host
node --test tests_browser/logic.test.cjs
python -m server --help
python -m server start --fake-capture --fake-hid --port 0
```

Open the printed local URL, pair and check that the synthetic counter changes. Enable input, hold a key and check the count. Select STOP and verify release. Connect a second browser to check the read-only role. Disconnect the controller and reconnect the viewer to take over. End the demo with Ctrl+C. The server should remove the connection file and close the listening socket.

With the fake engine and manual input paused, choose **Start**, **Pause** and **Resume**. Check that the controller and viewer display the same state and increasing sequence. Manual input must remain disabled in both running and paused states. Select **Stop** twice, then start again and select **Emergency release** once. Check **Stopped** and the host release outcome separately. A viewer should see disabled commands throughout.

For takeover, check **Capture synthetic · Manual fake · Engine fake**. Start and verify **Take manual control** is disabled. Pause, then choose **Take manual control** as controller. Wait for **Stopped** and **Last host release sent**. Check **Input paused** and explicitly enable input. Verify that the viewer never gains control. The offline example exercises host startup and cleanup without binding a port.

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
node --test tests_browser/logic.test.cjs
.\.venv\Scripts\python.exe -B tests_browser/audit.py
```

## Tested scope

- Current safety and operations changes on Windows x64, CPython 3.13.14 and Node 24.23.0. **84 server tests discovered, 80 passed, four skipped** (three Linux/pidfd launcher tests and the optional external transport). The focused CLI, session, safety and offline host run passed 52 of 55 with the three Linux skips. **All 14 Node tests**, the offline example and dependency check passed. The no-tunnel regression exercised the real cleanup path with simulated signals, listener and connection file.
- Current safety and operations changes on Linux x86-64, CPython 3.14.4 in a fresh project venv. **84 server tests discovered, 83 passed, one optional external transport skipped**; Linux launcher tests including start/rotate/status/stop and the offline tunnel lifecycle passed. The offline example, `pip check` and CLI help passed. **Node 14/14**, backend Chromium **11/11** and fixture Chromium **11/11** passed by reusing an existing private Playwright/Chromium runtime without copying it into the checkout. Fake-mode start/status/pair/API/stream smoke passed; normal stop returned 0, the supervisor exited 0, the connection file was removed and no listener, process or runtime file remained. This run was on the same public commit after the no-tunnel cleanup fix.
- Repeat the fake suite and browser checks on macOS and re-run them on a clean Linux setup. Playwright/Pillow and the browser runtime are optional and were supplied externally on Linux; they are absent from the Windows checkout. Real devices, neutral delivery, watchdog timing, real external engine integration, supervised private routing and public tunnel connectivity remain unverified. Test physical operation only with separate authorization and local supervision.

### Earlier runs

- M3 on Windows x64, CPython 3.13.14. Server discovery passed 65 of 69 tests. Three Linux launcher tests and the optional external transport test skipped. All nine Node logic tests, the offline host example and the dependency check passed. The Chromium checks were extended but could not run here. Both runners reported `ModuleNotFoundError: No module named 'playwright'` and the project browser runtime was absent.
- M2 on Windows x64, CPython 3.13.14, fresh environment. Server discovery passed 44 of 48 tests and skipped three Linux launcher tests and the optional external transport test. The session suite exercised both bridge links with in-memory ports and simulated a failed write. Chromium passed ten backend and eleven fixture checks. Node passed seven logic tests.
- The earlier manual-control baseline passed 28 server tests on Linux x86-64 with CPython 3.11–3.14, plus a separate in-memory transport check, eight backend Chromium checks, seven Node tests and eleven fixture checks.
