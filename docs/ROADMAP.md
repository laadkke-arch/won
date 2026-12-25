# Roadmap — remote adjustment console

This repository contains **only the remote console**: the capture-host web service, capture/control relays, browser client, scripts, tests and operating documentation. The capture host runs its local session/routine engine and physical I/O adapters; an operator laptop uses a browser; the source display seat receives only existing display/HID connections and no installed software or files.

Keep the repository generic: use roles and interfaces (capture host, source display seat, operator browser, session engine, HID bridge). Do not add target names, task mechanics, private data, credentials, raw frames or local calibration settings.

## Current baseline

- `server/`: aiohttp loopback service. Pairing-code authentication and HttpOnly session cookie; `/api/pair`, `/api/state`, `/api/logout`, `/stream.mjpg`, `/ws`; single controller/viewer roles; heartbeat/deadman release; synthetic capture and fake HID by default; optional Linux UVC capture and external HID v2 adapter via `HID_V2_*` settings.
- `web/`: local static pairing page, live stream, absolute/relative pointer, keyboard/mouse/button/wheel controls, STOP/release-all, viewer isolation, quality presets.
- `scripts/`: host setup/start/status/rotate/stop helpers, optional pinned Cloudflare Quick Tunnel launcher, local fake demo.
- Tests: 28 server tests, backend Chromium checks, Node logic tests, fixture browser checks; fresh Linux venvs on Python 3.11–3.14; Windows/macOS fake-mode instructions (execution unverified).
- Verified limits: physical UVC/HID and public tunnel are untested; Windows/macOS runtime is unverified.

## Milestones

### M1 — Baseline (done)
Remote view + manual keyboard/mouse control + pairing + all-release/deadman safety.

### M2 — Remote session control
Let the authorized remote controller start, pause, resume, stop and emergency-release a capture-host session through the console without changing the source display seat.
- **Server control state machine:** states such as `idle`, `starting`, `running`, `paused`, `stopping`, `stopped`, `fault`; commands `start`, `pause`, `resume`, `stop`, `emergency_release`; command IDs/idempotence; explicit acknowledgment or rejection reason; only the active controller may issue commands; state broadcast and snapshot in `/api/state`.
- **Session-engine adapter:** generic interface on the capture host (in-process service, IPC or subprocess wrapper) with start/stop/timeout, liveness heartbeat, crash/exit detection and an injectable **fake engine** for tests. Keep engine internals outside this repository.
- **Safety preconditions:** capture/HID health and validated local config before start; reject start while already running; controller disconnect, deadman expiry, capture staleness or HID fault must stop and release all inputs; `emergency_release` always wins.
- **Web UI:** status banner and Start/Pause/Resume/Stop/Emergency release controls with disabled-state rules, confirmation for destructive actions and visible fault reasons.
- **Tests:** state-transition matrix, authorization, duplicate/out-of-order commands, engine crash/timeout, controller handover, release-all guarantees and fake-device browser E2E.

### M3 — Manual/automatic arbitration and safety
- Define ownership between manual controls and the running session engine (for example pause-with-release on manual takeover, or explicit input mode); never mix sources.
- Global emergency release available in every state and from every authorized view; release is idempotent and verified at the HID sink.
- Cover stale capture, deadman expiry, HID write failure, engine failure, viewer/controller reconnect and server shutdown.
- Structured local audit events without secrets; preserve single-controller and session-expiry rules.

### M4 — Observation bridge (capture host local)
- Generic observer interface on the capture host for pluggable screen-region/countdown signals; concrete regions, templates and thresholds stay in ignored local configuration.
- Feed sanitized triggers/state to the session engine and expose only health/readiness summaries through authenticated `/api/state`; never save or log frames.
- Validate local observer config; allow reload only while stopped/paused; synthetic-image tests only in the repository.

### M5 — Operations and security hardening
- Validated local configuration (environment/TOML/JSON) for device paths, ports, timeouts, HID adapter settings and session limits; no secrets committed.
- Optional systemd user service templates, health/readiness checks, log rotation/redaction, clean stale-run cleanup and uninstall notes.
- Pairing brute-force throttling/lockout, session TTL, rotation, strict same-origin/WebSocket origin checks, security headers and documented tunnel/VPN trust boundaries.
- CI workflow on Ubuntu running fake-mode tests (and browser tests when available); dependency compatibility matrix; release tags/changelog; confirm repository license with the owner.

### M6 — Optional polish
- Reconnect UX, viewer-only sharing, improved relative-pointer/fullscreen behavior, stream aspect/quality presets, localized labels, metrics counters and operator-friendly troubleshooting.

## Target layout

```text
server/                 web service, capture relay, control relay, devices, auth, protocol
  session/              state machine, session-engine adapter, fake engine, safety arbitration
  tests/                unit and fake-device integration tests
web/                    pairing page, console UI, assets
scripts/                setup/run/status/rotate/stop, tunnel launcher
tests_browser/          browser E2E scripts and fixtures
docs/
  PROTOCOL.md           API, WebSocket and bridge interfaces
  SECURITY.md           trust boundaries and safety limits
  ROADMAP.md            this plan
  DEPLOYMENT.md         host setup, configuration, tunnel and cleanup notes
```

## Non-goals and boundaries

- No software, files or services on the source display seat; only the existing physical HID path.
- The operator laptop needs only a browser; no installation is required for remote operation.
- Do not move session-engine logic, target configuration or local calibration data into this repository.
- Fake devices are the default for tests; physical capture/HID and public tunnels require separate supervised verification.
- Do not commit binaries, virtual environments, runtime directories, browser runtimes, frames, pairing codes, credentials or private host details.

## Suggested next-session start

1. Clone `https://github.com/laadkke-arch/won` and read `README.md`, `SECURITY.md`, `docs/PROTOCOL.md` and this file.
2. Run the fake-device server tests (`.venv/bin/python -B -m unittest discover -v -s server/tests`) and, where available, browser checks.
3. Implement **M2** first with a fake session engine and fake HID/capture: state machine, authenticated commands, UI controls, release-all on disconnect/fault and tests.
4. Proceed to M3 safety/arbitration, then M4 observer bridge and M5 operations/security. Keep all tracked wording generic.
