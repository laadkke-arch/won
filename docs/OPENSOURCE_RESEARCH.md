# Open-source research — IP-KVM consoles, remote clients and desktop shells

Status: research input for [ARCHITECTURE_SPEC.md](ARCHITECTURE_SPEC.md). Nothing in this file changes behavior on its own. Section references marked "spec" point at version 3 of the specification, which is aligned to the M3 capture host on `main` (commit `a721010`). The independent [design review](DESIGN_REVIEW.md) spot-checked an earlier revision of this document and found one error, the Electron installation note in §10, which is corrected here.

Baseline: `main` at `a721010` already contains session control (M2) and manual takeover with host release reporting (M3). Several patterns below are therefore already present in the code; §5 says which. Version 3 of the specification adds only what is still missing: host-paced key sequences, operator conveniences in the console, a desktop operator app, and three small hardening changes.

This document records what was learned from existing open-source projects, which patterns the remote console adopts, which it rejects, and why. It also holds the video-transport comparison and the desktop-framework decision record.

## 1. Method and confidence

- Sources were read on 2026-12-25 from the default branch of each public repository through the GitHub API. Section 11 lists the files consulted.
- **Verified** means the statement was checked against source or first-party documentation in that pass. **Background** means general knowledge that was not re-checked and should not be treated as a specification.
- No code was copied. Every hardware IP-KVM project studied except one is GPL or AGPL licensed, and this repository's license is still unconfirmed (see ROADMAP M5). The console adopts **patterns only**. Running a separately licensed program as an external sidecar process remains possible later.
- All wording stays generic: capture host, source display seat, operator app, operator browser, session engine, HID bridge, remote console.

## 2. Projects studied

| Project | Role | Language / license (GitHub metadata) | Needs software on the controlled machine |
| --- | --- | --- | --- |
| `pikvm/kvmd` | Hardware IP-KVM daemon | Python / GPL-3.0 | No |
| `pikvm/ustreamer` | V4L2 capture and MJPEG streamer, H.264 sink | C / GPL-3.0 | No |
| `jetkvm/kvm` | Hardware IP-KVM firmware and web app | Go, TypeScript, C / GPL-2.0 | No |
| `sipeed/NanoKVM` | Hardware IP-KVM server and web app | Go, TypeScript / GPL-3.0 | No |
| `tiny-pilot/tinypilot` | Hardware IP-KVM web app | Python, JavaScript / MIT | No |
| `mofeng-git/One-KVM` | IP-KVM for generic boards and capture cards | Rust / AGPL-3.0 (README text says LGPL-3.0) | No |
| `rustdesk/rustdesk` | Software remote desktop | Rust, Flutter / AGPL-3.0 | **Yes** |
| `SunshineStream/Sunshine` (formerly under `LizardByte`) | Game-stream host | C++ / GPL-3.0 | **Yes** |
| `moonlight-stream/moonlight-qt` | Game-stream client | C++ / GPL-3.0 | Client only; needs a host such as Sunshine on the controlled machine |

The first six match this project's topology: the controlled machine sees only a display sink and a USB keyboard and mouse. The last three are studied only for transport, pairing and operator-experience ideas.

## 3. Comparison of the hardware IP-KVM consoles

| Topic | PiKVM (`kvmd` + `ustreamer`) | JetKVM | NanoKVM | TinyPilot | One-KVM |
| --- | --- | --- | --- | --- | --- |
| Video transports | MJPEG over HTTP; H.264 through a WebRTC gateway (`kvmd/apps/janus`, `ustreamer/janus`); H.264 or JPEG frames over an authenticated media WebSocket (`kvmd/apps/media/server.py`) | WebRTC only, H.264 or H.265 chosen from the browser's offer (`webrtc.go`) | Three routes: MJPEG over HTTP, H.264 over WebRTC, "direct" H.264 over HTTP/WebSocket (`server/router/stream.go`) | MJPEG through uStreamer; H.264 over WebRTC (`app/static/js/webrtc-video.js`) | MJPEG, WebRTC (H.264, H.265, VP8, VP9), direct H.264 over WebSocket (README) |
| Backpressure | Media WebSocket keeps a 32-frame queue per client; on overflow it empties the queue and requests a new key frame | Delegated to WebRTC congestion control | Not examined | Delegated to uStreamer or WebRTC | Not examined |
| Stream lifecycle | Streamer starts and stops with the viewer count (`__stream_controller` in `kvmd/apps/kvmd/server.py`) | Per WebRTC session | Per connection | uStreamer service | Capture keep-alive and recovery modules (`src/video`) |
| HID path | Plugins: USB gadget, CH9329 serial, serial MCU, SPI, Bluetooth (`kvmd/plugins/hid/`) | USB gadget (`internal/usbgadget`) | USB gadget | USB gadget files; each write runs in a helper process with a 0.5 s timeout (`app/hid/write.py`) | USB gadget, CH340 + CH9329 serial, Bluetooth |
| Input wire format | WebSocket JSON events (`key`, `mouse_button`, `mouse_move`, `mouse_relative`, `mouse_wheel`) plus compact binary equivalents (`kvmd/apps/kvmd/api/hid.py`) | Binary HID RPC over data channels `hidrpc`, `hidrpc-unreliable-ordered`, `hidrpc-unreliable-nonordered`; JSON-RPC on `rpc` | WebSocket | Socket.IO events `keystroke`, `mouse-event` (`app/socket_api.py`) | WebSocket and data channel (`src/hid`) |
| Stuck-key protection | All HID events cleared whenever a WebSocket is added or removed (`_on_ws_added`, `_on_ws_removed`) | Key-press keep-alive: client refreshes every 50 ms, host auto-releases after about 100 ms, late keep-alives do not extend the hold, keep-alives older than 225 ms are discarded (`hidrpc.go`, `internal/usbgadget/hid_keyboard.go`) | Release of keyboard, relative and absolute mouse reports on control switch (`server/service/hid/release.go`) | Write timeout as above | Input session and watchdog modules (`src/hid/input_session.rs`, `src/watchdog`) |
| Key combos | `POST /hid/events/send_shortcut`: host presses the keys in order, releases them in reverse, 50 ms apart | Host-side keyboard macros with a separate cancel message on its own queue so a cancel is never blocked | Stored shortcuts and a leader key | Client-side | Not examined |
| Text paste to HID | `POST /hid/print`: host converts text through a keymap; default limit 1024 characters; optional slow mode | `TypeText` and macro messages executed on the host | `POST /api/hid/paste`: 30 ms per character, 25 s maximum, layout variants | `POST /api/paste` | Not examined |
| Pointer modes | Absolute and relative; relative deltas can be merged ("squash") | Absolute and relative | Absolute and relative | Absolute | Absolute and relative (relative only over Bluetooth) |
| Roles | Authenticated users | Not examined | Permission tiers for view, control and device (`server/authn`) | Roles; socket auth re-checked at most every 10 s | Not examined |
| Remote access | Reverse proxy, VPN | Vendor cloud signalling over WebRTC; built-in Tailscale, NetBird, WireGuard; mDNS | Built-in Tailscale extension | Reverse proxy | Bundled tunnel extensions; built-in software remote-desktop and VNC services |

Verified items are those with a file reference or "README". Cells marked "Not examined" were not checked and carry no claim.

### 3.1 Notes per project

**PiKVM.** The daemon keeps the web API thin and puts every device behind a plugin with a small interface (`send_key_event`, `send_mouse_move_event`, `clear_events`). Convenience features that need exact timing (shortcuts, text printing) run on the host, not in the browser. The newer media server shows a simple, tunnel-friendly way to carry H.264: binary WebSocket frames, a small bounded queue per client, and a key-frame request after any drop. uStreamer adds two capture-side ideas: forward the device's own MJPEG without re-encoding (`--encoder HW`), and skip frames that are byte-identical to the previous one (`--drop-same-frames`). It can also exit when its parent dies or when no clients remain.

**JetKVM.** The most careful input-safety design of the group. A held key is a lease that the client must keep renewing. The host tolerates small jitter by shortening the extension, refuses late renewals outright, and ignores renewals that arrive after a stall. Its comments tie the numbers to operating-system key-repeat delays. Macro cancellation travels on its own queue. Video is WebRTC only, which gives low latency but needs UDP reachability or a relay.

**NanoKVM.** Offers three video routes side by side and lets the client choose, which is the model for a pluggable transport list. Paste is bounded by time (25 s) as well as by pacing. A dedicated function writes neutral reports for keyboard, relative mouse and absolute mouse when control changes hands.

**TinyPilot.** Notable for defensive engineering around the HID file: a write that can hang is isolated in another process with a timeout, and log helpers mark sensitive values so they stay out of normal logs.

**One-KVM.** Demonstrates the same feature set on generic x86 and ARM boards with USB capture cards and a serial HID chip, which is the hardware class of this project's capture host. Its current mainline is a Rust rewrite; the repository metadata and README disagree about the license, so nothing should be reused without checking.

## 4. Software remote desktop and game streaming

These require an application on the controlled machine. **That is rejected outright for the source display seat**: the owner's hard constraint is zero software, files, agents or services there, and the only connections are display capture and a physical USB HID bridge. They are still useful for the link between the capture host and the operator laptop.

| Project | Verified facts | Transferable idea | Not transferable |
| --- | --- | --- | --- |
| RustDesk | Rust core with a Flutter interface; screen capture and codecs in `libs/scrap`; input injection in `libs/enigo`; a rendezvous and relay server for connection setup (`src/rendezvous_mediator.rs`) | Saved peers with nicknames and per-peer view settings; quick switching between peers | The controlled-side service, screen grabber and input injector |
| Sunshine | Self-hosted stream host for Moonlight clients; hardware encoding on AMD, Intel and Nvidia with a software fallback; a web interface for configuration and client pairing (README) | Pair once through a short code shown on the host, then keep the client bound to that host; hardware encoding on the sender | Capture and encode on the controlled machine |
| Moonlight | Client with H.264, HEVC and AV1 decoding; two pointer styles, capture for relative input and direct control for absolute input (README) | Named pointer modes, an on-screen statistics overlay, explicit shortcuts for leaving capture | The stream protocol itself, which is tied to a host on the controlled machine |

Background, not re-verified: the game-stream protocol uses UDP with forward error correction for video and a separate control channel, and Moonlight exposes latency and decode-time statistics. These reinforce two choices made here: a visible telemetry overlay, and treating UDP-based media as an optional later transport.

## 5. Patterns adopted

| # | Pattern | Seen in | How the console applies it (spec section) |
| --- | --- | --- | --- |
| A1 | Host-side timing for key combos: press in order, hold, release in reverse | PiKVM `send_shortcut`, JetKVM macros | New, additive `key_sequence` message executed on the relay thread (spec §3.4) |
| A2 | Bounded, paced text entry with a hard cap | PiKVM `print` (1024 characters), NanoKVM paste (25 s) | New paste helper built on `key_sequence`: 1024 characters, at most 32 steps in flight, stop-and-wait (spec §3.4, §4.5) |
| A3 | Cancellation that cannot be blocked by the work it cancels | JetKVM cancel queue | Already in M3: `emergency_release` is admitted whatever is pending and whatever command identifier arrived before, and the engine release runs on its own worker thread. New: every release path also ends a running key sequence (spec §3.4) |
| A4 | Held input is a lease that expires without renewal; late renewals do not revive it | JetKVM keep-alive | Already in M1 and M3: heartbeat, one deadman and the tick-stall rule, which M3 also applies while a session runs. New: key-sequence edges never renew the deadman (spec §3.4, K-2) |
| A5 | Write neutral reports on every change of control | NanoKVM `ReleaseAllHIDState`, PiKVM `clear_events` | Already in M3: the console releases at every session boundary and on every change of controller, and reports the outcome as `release_status`. A key-sequence abort uses the same neutral write (spec §3.4) |
| A6 | Several video routes, advertised by the host, chosen by the client | NanoKVM, One-KVM, PiKVM | Not adopted in version 3. MJPEG stays the only transport. §7 keeps the comparison as a proposal for the roadmap |
| A7 | Bounded per-client queue; on overflow drop and resynchronize | PiKVM media server | Already true for MJPEG (latest frame wins). A requirement for any future transport (§7) |
| A8 | Capture runs only while someone needs it | PiKVM stream controller, uStreamer `--slowdown` | Already in M3: capture stops with the last viewer unless a session is active |
| A9 | Device access behind a small plugin interface with a fake implementation | PiKVM HID plugins | Already in M3: the session engine adapter with a deterministic fake, next to the fake and physical HID sinks |
| A10 | Child process exits when its parent disappears | uStreamer `--exit-on-parent-death` | New `--lifeline-stdin` for the local demo host started by the operator app (spec §3.3, §5.9) |
| A11 | Saved hosts with per-host preferences | RustDesk | New multi-host profile manager (spec §5.4) |
| A12 | Live statistics overlay | Moonlight, IP-KVM web interfaces | New telemetry HUD, alerts and redacted export on top of the M3 statistics footer (spec §4.6, §4.7) |
| A13 | Named absolute and relative pointer modes | All | Already in M1; the app stores the choice per profile (spec §5.4) |
| A14 | Sensitive values never reach normal logs | TinyPilot | Already in M1; extended to the diagnostics export through an allowlist (spec §4.7) |
| A15 | Overlay networks as the preferred remote path | JetKVM, NanoKVM | Documented options plus a new, explicit `--public-host` trust setting (spec §3.2, §7.4) |

## 6. Patterns rejected

| # | Pattern | Seen in | Why it is rejected here |
| --- | --- | --- | --- |
| R1 | Any agent, service or file on the controlled machine | RustDesk, Sunshine | Violates the zero-software boundary of the source display seat. Not negotiable. |
| R2 | HTTP endpoints that inject input (`/hid/events/send_key` and similar) | PiKVM, NanoKVM, TinyPilot | Input here belongs to exactly one authenticated controller socket with a heartbeat. A stateless request has no owner and no deadman, and it would be reachable by viewers' sessions. |
| R3 | Sending paste text to the host | PiKVM, NanoKVM, TinyPilot | Text would exist on the host as text and the host would need layout tables. The client converts text to key positions instead; the host only sees validated key codes (spec §3.4, §4.5). |
| R4 | Mouse jiggler and idle-prevention features | PiKVM, One-KVM | Unattended synthetic input contradicts the supervision model. |
| R5 | Virtual media, power control, serial console, web terminal | PiKVM, JetKVM, NanoKVM, One-KVM | Out of scope and a large increase in privilege on the capture host. |
| R6 | Vendor cloud relay or account | JetKVM | Adds a third party to the trust boundary. The existing temporary tunnel and overlay networks cover the need. |
| R7 | WebRTC as the only video path | JetKVM | UDP media cannot traverse the HTTP tunnel used today, and a WebRTC stack would add heavy dependencies that cannot be verified on Windows now. Kept as an optional later transport. |
| R8 | Several simultaneous controllers | Common default | Kept from M1: one controller, others read-only. |
| R9 | Binding the service to the network and relying on a password | Common default | Kept from M1: loopback only, remote access only through an explicit tunnel or local proxy. |
| R10 | Built-in remote-desktop or VNC server on the capture host | One-KVM | A second remote-control surface with its own authentication. |
| R11 | Persistent login in the operator app | RustDesk address book with stored credentials | The operator app stores no pairing code, cookie or token (spec §5.4). |

## 7. Video and transport comparison

The current path: one capture thread reads the UVC device through OpenCV, keeps only the latest frame, and each viewer gets JPEG parts over `multipart/x-mixed-replace`, with at most six streams and two concurrent encoders.

| Transport | Latency behavior | Bandwidth | Works through the HTTP tunnel | Client support | Host cost and new dependencies | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| MJPEG over HTTP multipart (current) | Low and predictable; every frame is independent, slow readers skip to the latest | High: every frame is a full JPEG | Yes | Any browser through an image element | None beyond today's | **Keep as the mandatory baseline** |
| JPEG frames over WebSocket | Same as above with explicit per-frame timestamps | Same | Yes | Needs script decoding | Small | No benefit over the baseline; skip |
| H.264 over WebSocket, decoded with WebCodecs | Low if the sender drops to the next key frame on congestion; TCP head-of-line blocking remains | Several times lower than MJPEG at equal quality | Yes | Chromium browsers and the operator app; `VideoDecoder` was confirmed present in the chosen shell (§10) | Needs an H.264 encoder on the capture host, run as an external process; nothing new on Windows | **First follow-up transport** |
| WebRTC (H.264 over RTP), signalled through a same-origin endpoint | Lowest; built-in congestion control | Low | **No**; needs UDP reachability on a LAN or overlay network, or a relay | All modern browsers | A media gateway sidecar on the capture host, plus address and relay configuration | **Second follow-up, LAN and VPN only** |

Reasons for this order:

1. The baseline already has the two properties that matter most for a control console, bounded memory and latest-frame-wins, and it works on every access path including the temporary tunnel.
2. H.264 over WebSocket reuses the existing cookie, origin and connection-limit rules unchanged and survives every access path. Its cost sits entirely on the Linux capture host.
3. WebRTC gives the best latency but changes the network trust model (new ports, candidate addresses, possibly a relay) and cannot run over the HTTP tunnel.

Version 3 of the specification does not add a transport and does not change `/stream.mjpg`. If a second transport is added later, the recommendation is: the host advertises it through the additive `features` list that version 3 introduces (spec §2.5), clients fall back to MJPEG when it is absent, every transport obeys the same authentication, revocation and stream limits, and every transport uses a bounded latest-wins queue.

A capture-side improvement is noted but not scheduled: when the capture device already produces MJPEG and a viewer asks for native size, the device's own frames could be forwarded without decoding and re-encoding, as uStreamer does. This only reduces viewer cost. How a session engine obtains its input is the capture host's own decision; on `main` it is covered by the `Sample(seq, at, pixels)` contract in `docs/HOST_INTEGRATION.md`.

## 8. Remote access patterns

The service binds to loopback only and trusts exactly one extra host name when told to. Each option below keeps that rule.

| Option | Reachability | TLS terminates at | Third party in the path | Suits WebRTC later | Notes |
| --- | --- | --- | --- | --- | --- |
| SSH local port forward | Anyone with SSH access to the capture host | Not applicable; loopback HTTP inside SSH | None | No | Zero configuration on the service if the local and remote ports match. Good default for a single operator. |
| Overlay network with a local HTTPS front (for example a mesh VPN's serve feature) | Members of the private network | The local front on the capture host | The coordination service, not the data path | Yes | Needs `--public-host` so the service trusts the front's host name. |
| WireGuard or LAN with a local TLS reverse proxy | VPN or LAN peers | The local proxy | None | Yes | Needs `--public-host`, a certificate the operator device trusts, and a proxy that connects over loopback and overwrites `X-Forwarded-Proto` with `https`. |
| Temporary HTTPS tunnel (current `--tunnel`) | Anyone who learns the address | The tunnel provider | The provider sees traffic | No | Keep for short supervised sessions only, as today. |

A direct non-loopback bind is not offered.

## 9. Desktop framework decision record

**Context.** The operator laptop runs Windows 11 with Node 24 and Python 3.13. No Rust toolchain, no C++ build tools and no Linux subsystem are installed. The app must run on Windows today and stay portable to Linux and macOS. It must show the same console the zero-install browser shows, and add what a browser tab cannot: a tray icon, a global emergency shortcut, operating-system lock and focus hooks, an always-on-top window, saved host profiles and a local demo launcher.

| Criterion | Electron | Tauri 2 | PySide6 (Qt WebEngine) | pywebview | Chromium app mode (`--app=URL`) |
| --- | --- | --- | --- | --- | --- |
| Builds on this laptop today | **Yes**, prebuilt binary through npm, no compiler | **No**, needs the Rust toolchain and platform build tools | Yes, large Python wheels | Yes | Nothing to build |
| Rendering engine | Bundled Chromium, identical on every platform | The operating system's web view: three different engines across Windows, macOS and Linux | Bundled Chromium, usually several versions behind | The operating system's web view | Whatever browser is installed |
| Matches the engine the browser console is tested with (Chromium) | Yes | Only on Windows | Approximately | Only on Windows | Yes |
| MJPEG image streams, Pointer Lock, Fullscreen | Yes | Varies by web view | Yes | Varies | Yes |
| Tray, global shortcut, lock and suspend events, always-on-top | All built in | Tray and shortcuts through plugins | Tray built in; global shortcut needs extra native code | No | None |
| Isolation model for remote content | Sandbox, context isolation, preload bridge, permission and navigation hooks, documented checklist | Capability and allowlist model | Web channel bridge; fewer documented hardening guides for remote content | Bridge object exposed to the page | No app-controlled layer at all |
| Language shared with the existing web client | JavaScript | JavaScript plus Rust | Python plus JavaScript | Python plus JavaScript | Not applicable |
| Download and memory footprint | Large (hundreds of megabytes installed) | Small | Large | Small | None |
| Automated end-to-end testing | Mature (Playwright can drive it) | Less mature on Windows | Qt test tools | Limited | Standard browser tooling |

**Decision.** Use **Electron**, pinned to an exact version, with the hardened configuration in the specification (spec §5.3): context isolation on, Node integration off, sandbox on, strict content security policy for local pages, navigation and permission lock-down, sender-validated IPC, in-memory sessions, and production fuses.

**Why.**

1. It is the only candidate that is buildable, runnable and testable on the laptop today while also providing every required native feature without native add-ons.
2. It ships the same engine the browser console is already tested against, so the shell can load the capture host's own console page unchanged. One console implementation serves both the browser and the app, and the server's same-origin and cookie rules stay exactly as they are.
3. Its security guidance is explicit and checkable. The specification turns that checklist into numbered invariants and a self-check that refuses to start on a violation.

**Shape of the app.** The shell loads the capture host's console in a sandboxed view and offers it a narrow message bridge. The alternative, a locally bundled console that calls the host across origins, was rejected: it would need cross-origin requests with credentials, which the server's exact-origin check and `SameSite=Strict` cookie deliberately forbid, and it would create a second console implementation that can drift from the browser one.

**Costs accepted.** A large download; a bundled browser engine that must be updated promptly; unsigned Windows builds show a reputation warning until a signing certificate exists.

**Tauri later.** Tauri becomes attractive if a Rust toolchain is added and footprint matters. The shell is written so the move stays small: pure logic lives in plain modules with no Electron imports, the bridge is a fixed message vocabulary, and the console itself is ordinary web content. The open risk to measure first is behavior of image streams, Pointer Lock and WebCodecs in the non-Chromium web views on macOS and Linux.

**Rejected.** PySide6 lacks a built-in global shortcut and trails Chromium releases. pywebview and Chromium app mode cannot provide the tray, shortcut and lock hooks. All three would still need a second implementation of the bridge.

## 10. Local verification on the operator laptop

Run on Windows 11 with Node 24.23.0, npm 11.21.3 and CPython 3.13.17, in a scratch directory outside the repository.

| Check | Result |
| --- | --- |
| Create a virtual environment, install `requirements.txt`, run `pip check` | Succeeded; no broken requirements |
| `python -B -m unittest discover -s server/tests` on `a721010` | **69 tests ran, all passed, 4 skipped** (Linux-only launcher tests and the optional external transport test). The M1 suite at the time of the first research pass had 29 tests with the same 4 skips. |
| `python -B -m examples.local_host` on `a721010` | Printed its success line and exited with code 0 |
| `node --test tests_browser/logic.test.cjs` on `a721010` | 9 tests passed |
| `npm.cmd install electron@45.8.2` | Exit code 0 and no binary present afterwards. This is by design, not an npm problem: the published package has no install script (the design review traced its removal to Electron 42). It ships an `install-electron` command, which points at the package's `install.js`, and otherwise downloads the binary on first launch. Both facts were confirmed in the registry metadata for 45.8.2, and running `install.js` fetched the binary here. The specification therefore uses `"setup": "install-electron"` (spec §5.1). |
| Launch a hidden window with sandbox, context isolation and no Node integration | Started and exited cleanly. Electron 45.8.2, Chromium 156, bundled Node 24.24.0. The page saw neither `require` nor `process`. |
| Native features | Global shortcut `Control+Alt+Shift+Escape` registered; tray class and programmatic icon creation available; operating-system secret storage reported available. |
| Web features on a loopback HTTP page | Secure context; Pointer Lock, the Keyboard Lock API and `VideoDecoder` (WebCodecs) present. |
| Page visibility with timer throttling disabled | A window that was never shown reported itself visible. The shell must therefore not rely on page visibility to detect that the operator has left (spec §5.2, §5.7). |

Not verified: the two Chromium suites (`server.tests.browser` and `tests_browser/audit.py`), which need a Playwright runtime that this laptop does not have; whether Keyboard Lock actually captures system key combinations inside the shell; packaged installers; and anything on Linux or macOS. The Electron rows were measured during the first research pass and were not repeated for version 3.

Registry versions on the same date: `electron` 45.8.2 (its installer requires Node 22.12 or newer), `electron-builder` 26.18.0, `playwright-core` 1.66.1, `@tauri-apps/cli` 2.13.1.

## 11. Source index

| Repository | Files and documents consulted |
| --- | --- |
| `pikvm/kvmd` | `kvmd/apps/kvmd/api/hid.py`, `kvmd/apps/kvmd/server.py`, `kvmd/plugins/hid/__init__.py` and the plugin directory listing, `kvmd/apps/media/server.py`, directory listing of `kvmd/apps/janus` and `kvmd/keyboard` |
| `pikvm/ustreamer` | `README.md`, `src/ustreamer/options.c`, directory listing of `janus/src` |
| `jetkvm/kvm` | `README.md`, `hidrpc.go`, `internal/hidrpc/hidrpc.go`, `internal/usbgadget/hid_keyboard.go`, `webrtc.go`, repository tree |
| `sipeed/NanoKVM` | `server/router/stream.go`, `server/router/hid.go`, `server/router/ws.go`, `server/service/hid/paste.go`, `server/service/hid/release.go`, server tree |
| `tiny-pilot/tinypilot` | `app/hid/write.py`, `app/socket_api.py`, `app/api.py`, app tree |
| `mofeng-git/One-KVM` | `README.md`, directory listings of `src`, `src/hid`, `src/video`, `src/webrtc`, `src/stream`, `src/watchdog` |
| `rustdesk/rustdesk` | `README.md` |
| `SunshineStream/Sunshine` | `README.md`, `docs` listing |
| `moonlight-stream/moonlight-qt` | `README.md` |
| `electron/electron` | `docs/tutorial/security.md`, `docs/tutorial/sandbox.md`, `docs/tutorial/fuses.md`, `docs/api/structures/web-preferences.md`, `docs/api/power-monitor.md`, `docs/api/session.md`, `docs/api/global-shortcut.md` |
