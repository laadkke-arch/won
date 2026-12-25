# Roadmap — remote adjustment console

This repository contains **only the remote console**: the capture-host web service, capture/control relays, browser client, scripts, tests and operating documentation. The capture host runs its local session/routine engine and physical I/O adapters; an operator laptop uses a browser; the source display seat receives only existing display/HID connections and no installed software or files.

Keep the repository generic: use roles and interfaces (capture host, source display seat, operator browser, session engine, HID bridge). Do not add target names, task mechanics, private data, credentials, raw frames or local calibration settings.

## Current baseline

- `server/`: aiohttp loopback service. Pairing-code authentication and HttpOnly session cookie; `/api/pair`, `/api/state`, `/api/logout`, `/stream.mjpg`, `/ws`; single controller/viewer roles; heartbeat/deadman release; synthetic capture and fake HID by default; optional Linux UVC capture and external HID v2 adapter via `HID_V2_*` settings.
- `web/`: local static pairing page, live stream, absolute/relative pointer, keyboard/mouse/button/wheel controls, STOP/release-all, viewer isolation, quality presets.
- `scripts/`: host setup/start/status/rotate/stop helpers, optional pinned Cloudflare Quick Tunnel launcher, local fake demo.
- M2 adds controller-only session commands, state broadcasts, exclusive input ownership, an injectable adapter interface and a fake engine.
- See [verification](../VERIFICATION.md) for server, Chromium and Node coverage. M2 was tested on Windows with fake devices. Linux and macOS need M2 verification. Physical capture, HID, external engines and public tunnels need separate supervision.

## Milestones

### M1 — Baseline (done)
Remote view + manual keyboard/mouse control + pairing + all-release/deadman safety.

### M2 — Remote session control (done with fake engine)
The controller can start, pause, resume, stop and emergency-release a capture-host session. Viewers can monitor the sequence and state. The [protocol](PROTOCOL.md#session-control) defines acknowledgements, ordering, transitions and release behavior. The relay excludes manual input until a confirmed stop and monitors capture, sink and engine health. Tests include engine timeout, crash, interrupted transitions, controller handover and browser operation. The CLI uses a fake engine.

### M3 — Manual takeover and safety (future)
- Evaluate explicit takeover policies beyond M2's exclusive input reservation. Never mix sources.
- Review emergency permissions and strengthen independent verification of neutral input at the HID sink. Preserve viewer isolation.
- Extend failure tests to concurrent takeover, reconnect and shutdown.
- Structured local audit events without secrets; preserve single-controller and session-expiry rules.

### M4 — Observation bridge (future, capture host local)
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
  session.py            state machine and safety arbitration
  engine.py             session-engine adapter interface and fake engine
  tests/                unit and fake-device integration tests
web/                    pairing page, console UI, assets
scripts/                setup/run/status/rotate/stop, tunnel launcher
tests_browser/          browser E2E scripts and fixtures
docs/
  PROTOCOL.md           API, WebSocket and bridge interfaces
  ROADMAP.md            this plan
  NEXT_SESSION.md       next development steps
SECURITY.md             trust boundaries and safety limits
VERIFICATION.md         test setup and tested scope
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
3. Review [the next steps](NEXT_SESSION.md) before M3. Keep M4 observation and M5 operations work separate.
