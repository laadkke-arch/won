# Verification

## Server and local demo

Use a fresh project environment as described in the [README](README.md). From the checkout root, run these commands with that environment's Python interpreter.

```sh
python -m pip check
python -B -m unittest discover -v -s server/tests
python -m server --help
python -m server start --fake-capture --fake-hid --port 0
```

Open the printed local URL, pair and check that the synthetic counter changes. Enable input, hold a key and check the count. Select STOP and verify release. Connect a second browser to check the read-only role. Disconnect the controller and reconnect the viewer to take over. End the demo with Ctrl+C. The server should remove the connection file and close the listening socket.

The automated suite uses ephemeral loopback sites, mock capture failures, synthetic frames, a fake sink and a local tunnel stand-in. Intentional failure cases log `capture_unavailable` and `control_fault`. No test requires a physical input device or a public tunnel. The optional HID compatibility test runs only when `HID_V2_SRC` points to a configured external package. It uses memory-only serial ports. Management script tests require Linux and pidfd support.

## Optional browser tests

The helper scripts target Linux x86-64 with Bash and Python 3.11–3.14. Run `bash scripts/setup.sh` first to create the project environment. The browser setup downloads Playwright, Chromium and test dependencies into the ignored `tests_browser/.runtime/` directory. If shared libraries are missing, its fallback uses Ubuntu package downloads and local extraction with `apt-get` and `dpkg-deb`. It does not install system packages. On other distributions, use a compatible environment with the required libraries already available.

```sh
bash tests_browser/setup.sh
bash scripts/test_browser.sh
bash tests_browser/run.sh
```

The first test command starts the real server implementation with synthetic capture and the fake sink. It checks browser pairing, decoded motion, keyboard, button, pointer and wheel effects, viewer isolation, disconnect release, takeover, STOP, sign-out and teardown. The second runs Node logic tests and Chromium checks against a separate loopback fixture for browser behavior such as reconnects and focus loss.

To reuse an existing browser runtime, set `WON_BROWSER_RUNTIME` to its absolute directory and omit browser setup. The backend browser runner also accepts `WON_PYTHON` as an absolute path to a project Python interpreter with the same Python minor version as the browser environment.

## Tested scope

- Linux x86-64 with CPython 3.11, 3.12, 3.13 and 3.14 passed fresh dependency installation, server discovery and foreground fake startup and shutdown. Each fresh environment passed 28 server tests and skipped the optional external transport test. The configured transport test also passed separately with in-memory ports.
- Linux Chromium passed eight backend checks. The isolated fixture passed seven Node tests and eleven browser checks.
- Pip resolved binary dependencies for Windows x64 and macOS 14 on Intel and Apple Silicon for all four Python versions. Windows and macOS execution remains unverified.
- Physical input, live UVC capture and public tunnel connectivity require separate supervised verification.
