# won

An authorized remote console. A capture host serves a view of a source display, relays manual keyboard and mouse input and controls a session engine. The local demo uses synthetic video, in-memory input and a fake session engine. No hardware, external bridge package or tunnel is required for the demo.

Use the [deployment runbook](docs/DEPLOYMENT.md) for a Linux capture host, the [handoff contract](docs/CAPTURE_HOST_HANDOFF.md) and [adapter guide](docs/HOST_INTEGRATION.md) for local integration, and the [changelog](CHANGELOG.md) for release history.

**Verified with fakes.** See [verification](VERIFICATION.md) for the automated Windows runs, browser performance measurements and expected skips. Physical delivery, a real session engine and live remote routing still require separate checks.

## Open the console as an operator

한국어 환경에서는 페어링 화면, 원격 콘솔, 데스크톱 앱이 자동으로 한국어로 열립니다. 상단의 **EN** 또는 **한국어**를 누르면 연결을 유지한 채 표시 언어를 바꿀 수 있습니다.

The browser and desktop app open in Korean when their display language is Korean. Otherwise they open in English. Select **EN** or **한국어** to switch immediately. The choice stays in memory and affects only the local interface.

Use a modern desktop browser or the optional [operator app](desktop/README.md), the current HTTPS address from the capture host operator and a pairing code. If the browser runs on the capture host, you can use the local HTTP address. Loopback addresses always refer to the machine running the browser.

1. Open the address and enter the code in the form. Keep the code out of URLs, command history and recordings.
2. Check the three indicators above the picture. **Connected** describes the link, **Live** describes the video, and **Controller** or **Read-only** tells you who can act. Verify motion yourself. The first eligible connection gets control.
3. Open **Details** to verify the capture, manual input and engine modes. **Manual physical** allows real input even with a fake engine. Check any **local** mode with the host operator.
4. To run the host’s configured session, leave input paused and use **Start** above the video. The line beside it explains what is ready or what to check. Watch the session state change to **Running**.
5. For manual control, wait for idle or stopped and confirmed release. Below the video choose **Absolute** or **Relative**, then **Enable input** or **Lock pointer**. Wait for **Input live**. After video loss, verify motion before enabling again.
6. **STOP** or **Esc** interrupts a running session and requests release of keys and buttons. Check **Last host release sent** and the session state separately. The host cannot confirm physical delivery. If video freezes or release is uncertain, ask the capture host operator to isolate the input device.
7. In **Connection**, **Reconnect** starts a fresh connection, **Disconnect** gives up control and keeps pairing, and **Sign out** ends pairing for this browser. All three stop a running controller session. A viewer can choose **Reconnect for control** when the controller leaves.

See [browser controls](web/README.md) and [security and safety limits](SECURITY.md). The source display seat requires no additional software.

**Pair only operators trusted to control the source display seat.** The code is reusable until rotation or restart. The eight-hour expiry applies to the browser session. Any paired viewer can reconnect and claim the next free controller slot. Rotate the code when access changes.

### Connecting from another network

Use the host operator’s access-controlled HTTPS address with WebSocket support. Review the [deployment steps](docs/DEPLOYMENT.md) and [security limits](SECURITY.md) before connecting. Start with Medium, then try Low or Saver if motion lags. Sharp favors text over frame rate. Details shows link variation and stream speed. Host frame age excludes network delay.

Leaving the window or hiding the tab releases manual input while keeping a running host session connected; closing the page stops the session. A browser can also slow its timers enough to lose control. Reconnection always starts with input paused. For supervised use, the [operator app](desktop/README.md) keeps its timing active and waits one second for STOP confirmation. If that expires it closes the view and reports the unconfirmed release.

### Operator tools

While input is paused, use **F** for fullscreen, **D** for Details, **H** for the HUD, **V** for viewport, **Q** for quality and **C** for Focus. Focus keeps both stop controls and the three indicators in view. H and V need an enhanced host. Q is inactive while the session starts, runs or stops. After input pauses, allow one quiet second before using a shortcut.

The browser needs no installation. On an enhanced capture host, the display toolbar adds Fit, 1:1 and Fill, a telemetry HUD, optional alert tones and a redacted JSON export. Special keys require **Input live**. **Paste text…** pauses ordinary forwarding so you can review up to 1024 ASCII characters. Verify live motion and the keyboard layout before choosing **Enable and type on source display**. The host checks video before every key event. Esc or STOP cancels typing. Input pauses when typing ends.

The [Windows operator app](desktop/README.md) adds saved host profiles, a STOP strip, a tray menu, a global shortcut and a local fake demo. After preparing the Python environment below, use these commands from the checkout root in PowerShell.

```powershell
cd desktop
npm.cmd ci
npm.cmd run setup
npm.cmd start
```

To [save a capture host](desktop/README.md#save-and-connect-to-a-capture-host), enter its HTTPS address and a nickname, choose **Save host**, then select **Connect** on the card. Enter the pairing code separately on the host page. If a temporary tunnel restarts, confirm the current address with the operator and use **Edit** to update it.

Choose **Local demo (fake devices)** with the standalone server stopped. The app can also open an older M3 host. The page adapter labels observed host state separately from an acknowledged command.

## Control a session

The action bar shows session state, the last host release, command feedback and faults. Details shows the state sequence. **Pause** keeps the session and its input reservation. **Resume** continues it. Start and Resume require controller ownership, live video and a confirmed release on reporting hosts. The host makes the final decision.

To switch to manual input, use the control for the current state.

- **Paused** — **Take manual control** ends the session with a normal engine stop. Only the controller can request it.
- **Running** — select **Stop** and then **Confirm stop** within five seconds, or use **Emergency release**.
- **Stopping** — wait for **Stopped** and check the display. An accepted command can still fail. Select **Enable input** or **Lock pointer** to begin manual input. Takeover keeps the existing controller slot.

**Emergency release** requests cancellation without waiting for a stalled engine transition. **STOP** and **Esc** also interrupt active sessions without confirmation. Closing the page or losing control also stops an active session. A fault blocks manual input and new starts. Check the capture host, then use **Emergency release** to retry. A failed HID sink requires a host restart after inspection. A blocked driver can delay any software release.

## Integrate a capture host

**The bundled CLI always uses `FakeEngine`**, including with physical capture or HID. It exercises session transitions without generating engine input. A trusted application outside this repository must supply its own local adapter through `Console(sink, source, engine=adapter)`. Keep one owner for capture and one writer for the HID bridge.

See the [capture-host handoff contract](docs/CAPTURE_HOST_HANDOFF.md), the [local adapter contracts and acceptance checklist](docs/HOST_INTEGRATION.md) and the [offline example](examples/local_host.py). After installing the demo dependencies, run `python -B -m examples.local_host` with the project interpreter. The example uses memory-only devices and opens no listener. Keep engine internals, local configuration, calibration and regions of interest, device paths and credentials private.

## Run a local demo

Use a private checkout with Git and 64-bit CPython 3.11–3.14. From the directory where you want the clone, run these commands.

```sh
git clone https://github.com/laadkke-arch/won.git
cd won
```

### Linux and macOS

```sh
python3 -m venv .venv
.venv/bin/python -m pip install --upgrade pip
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m server start --fake-capture --fake-hid
```

### Windows PowerShell

Choose an installed Python version in the supported range. This example selects 3.13.

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m server start --fake-capture --fake-hid
```

Keep the foreground terminal open. Visit the displayed URL, normally `http://127.0.0.1:8788`, in a browser on the same computer. Pair using the code in that terminal. Check the moving synthetic counter, try Start, Pause, Resume and Stop, then enable input and check held keys and buttons in Details. Open another tab to see the read-only role. Ctrl+C stops the service. Use `--port 0` to find a free port or `--help` for options.

The service generates a fresh code at startup. It prints the connection details only to an interactive terminal and writes them to `run/connection.txt` in the checkout. Keep this file private. A clean shutdown removes it. After a crash, verify the process has stopped before removing stale connection details.

Windows and macOS instructions cover the local fake demo only. Linux is required for the device modes, tunnel launcher and management helpers.

## Linux capture host

Run from the checkout root. The setup helper creates a project-local environment and installs the dependencies. Use a current Linux kernel with pidfd support for the management scripts. The [runbook](docs/DEPLOYMENT.md) covers private settings, the optional [systemd user unit](examples/won.service), log retention, recovery and rollback.

```sh
bash scripts/setup.sh
bash scripts/start.sh --fake-capture --fake-hid
```

Use a second terminal in the same checkout for these actions.

| Action | Command |
| --- | --- |
| Show non-secret status | `bash scripts/status.sh` |
| Rotate the code and end all sessions | `bash scripts/rotate.sh` |
| Stop the supervisor and its tunnel child | `bash scripts/stop.sh` |

The server accepts only loopback binds. The default is `127.0.0.1:8788`. For a different port, append `--port 8877`. Status exits 1 when stopped. Ctrl+C, TERM and HUP initiate shutdown. The host releases input, closes the capture source, stops any managed tunnel and leaves an empty lock file.

The default `--http-limit 24` counts active handlers, including sockets and streams, with one place reserved for authenticated logout. `--http-timeout 5` bounds POSTs and WebSocket upgrades in seconds. See [admission limits](docs/PROTOCOL.md#http) for rate and stream limits. The CLI emits fixed JSON events for roles, session decisions and outcomes, host releases and shutdown. Keep any retained logs private and bounded. See [audit and capacity](SECURITY.md#audit-and-capacity).

### Optional hardware

UVC mode uses the default video device through OpenCV and V4L2. Check permissions and exclusive ownership before opening it.

| Mode | Command |
| --- | --- |
| View-only capture with no controller | `bash scripts/start.sh --uvc --no-hid` |
| Capture with simulated input | `bash scripts/start.sh --uvc --fake-hid` |
| Physical input after configuring both ports and the adapter | `bash scripts/start.sh --uvc --real-hid` |

**Physical input requires an external, trusted HID v2 Python package.** The repository does not include this package or any device firmware. Configure `HID_V2_SRC` locally. Check `HID_V2_PACKAGE`, `HID_V2_KEYBOARD` and `HID_V2_MOUSE` against the host installation. Keep actual paths in private host configuration.

```sh
.venv/bin/python -B -m unittest -v server.tests.test_devices.Devices.test_v2_serial_framing
```

The test uses memory-only ports. Check the [bridge interface](docs/PROTOCOL.md#physical-bridge-interface) and rerun the test after adapter changes. Physical startup opens both ports and sends neutral reports. Use it only with authorized exclusive access to the devices, a local operator and a way to disconnect the bridge. The source display seat receives only physical HID input.

### Remote access for physical use

Use a supervised, access-controlled HTTPS/WSS route to the loopback service, such as a private VPN with an authenticated proxy or a named tunnel with an identity policy. Restrict access to a single trusted operator group. The capture host application must explicitly configure the trusted hostname and proxy hop. Verify the entire route in fake mode, including denial of unapproved users, video progress, release and disconnect. Keep local supervision and independent bridge isolation available throughout physical use.

### Optional Quick Tunnel for a short supervised fake demo only

A Quick Tunnel makes the pairing page public. Keep physical capture and HID disconnected. Read [the tunnel limitations](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) before continuing.

1. Stop the local demo. On Linux x86-64 run `bash scripts/install_cloudflared.sh`. It checks the SHA-256 digest of a [pinned release](https://github.com/cloudflare/cloudflared/releases/tag/2026.12.2) and installs it under the ignored `bin/` directory.
2. Run `bash scripts/run_remote.sh --fake-capture --fake-hid`. The supervisor starts the loopback service, waits for tunnel registration and prints the temporary HTTPS URL and pairing code in the interactive terminal.
3. Give the authorized operator the address and send the code separately over a private channel. Verify motion, STOP, disconnect and sign-out in fake mode. Stop the supervisor with Ctrl+C or `bash scripts/stop.sh`.

Registration alone cannot establish end-to-end availability or continued video delivery. The supervisor trusts only local addresses and the exact host it receives at registration.

### Local HTTPS proxy on Linux

Use `bash scripts/start.sh --public-host console.example.net --fake-capture --fake-hid` with the DNS name of a trusted local HTTPS front on port 443. Keep the service on loopback. Follow the [proxy configuration](SECURITY.md#local-https-proxy) before sharing the address. The proxy and temporary tunnel options are mutually exclusive.

## Roadmap

M1–M3 cover manual control, session transitions and paused takeover. M5 adds operational safeguards, [fake-device CI](.github/workflows/tests.yml) and deployment guidance. See the [roadmap](docs/ROADMAP.md) and [next steps](docs/NEXT_SESSION.md) for capture host acceptance and optional work.

## Test and troubleshoot

Run `.venv/bin/python -B -m unittest discover -v -s server/tests` on Linux or macOS. On Windows use `.\.venv\Scripts\python.exe -B -m unittest discover -v -s server/tests`. The optional transport test skips when no package is configured. Linux-only launcher tests skip elsewhere. See [verification](VERIFICATION.md) for the optional Chromium tests and [protocol details](docs/PROTOCOL.md) for endpoint and safety behavior.

- **Cannot start** — check the selected interpreter, port availability and whether a console is already running in this checkout.
- **Pairing fails** — use the latest code and address, enable first-party cookies and wait a minute after repeated attempts.
- **No image** — check capture permissions and device availability. A busy source can return 503. Try a lower quality preset if video lags.
- **Read-only** — check the active mode. Disconnect the current controller and reconnect the viewer. A transport fault disables input until restart.
- **No tunnel address** — check the binary, outbound connectivity and the 45-second registration timeout. Verify local fake mode first.
