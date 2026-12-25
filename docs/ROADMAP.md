# Roadmap — remote console

This repository supplies the remote console, capture and control relays, browser client, optional desktop operator app, scripts, tests and operating documentation. A separate trusted capture host application supplies its local session engine and coordinates device ownership. The source display seat uses existing display and HID connections.

## Current baseline

- The loopback service defaults to synthetic capture and fake HID. Optional Linux modes support UVC and an external HID bridge. The bundled CLI always uses `FakeEngine`.
- [Verification](../VERIFICATION.md) tracks server, Chromium and Node coverage. Use Quick Tunnels only for short supervised fake demos. Physical remote operation needs an access-controlled HTTPS/WSS route, such as a supervised VPN or named tunnel with an identity policy. The code is reusable until rotation or restart. All paired viewers must be trusted to acquire control on reconnect.

## Milestones

### M1 — Baseline (done)
Remote view + manual keyboard/mouse control + pairing + all-release/deadman safety.

### M2 — Remote session control (done with fake engine)
The controller can start, pause, resume, stop and emergency-release a capture-host session. Viewers can monitor the sequence and state. The [protocol](PROTOCOL.md#session-control) defines acknowledgements, ordering, transitions and release behavior. The relay excludes manual input until a confirmed stop and monitors capture, sink and engine health. Tests include engine timeout, crash, interrupted transitions, controller handover and browser operation. The CLI uses a fake engine.

### M3 — Manual takeover and host integration (implemented with fakes)
- The controller can end a paused session with `takeover`. A running session requires Stop or Emergency release for immediate manual handoff. Manual input remains blocked until a confirmed stop and final sink release.
- Emergency retries clear the sink independently of engine completion. Tests cover stale IDs, viewer isolation, failed release, interrupted takeover, reconnect, shutdown and delayed output.
- Startup requires a fresh stopped engine and a neutral sink. The UI separates host release status from engine state and shows capture, manual and engine modes. Capture adapters supply original acquisition metadata. Shutdown timeouts surface as errors.
- The [host contract](HOST_INTEGRATION.md) and [offline example](../examples/local_host.py) show how a local application can share capture and use one HID writer. Real adapter integration and physical neutral-state checks remain local.
- Manual edges now require explicit host enablement, fresh capture and progress on the controller's stream. Video loss disarms and releases while retaining the controller slot under normal deadlines. Recovery requires an operator action.

### M4 — Optional local observation health (future)
- Keep observation and any signals to the engine inside the capture host application. Reuse the sole capture owner. Keep analysis code and configuration outside the console.
- If needed, define a small read-only health interface for readiness, freshness and bounded fault codes. Test it with synthetic status values. Expose at most an authenticated summary. Give it no command or HID authority.

### M5 — Operations and security hardening (in progress)
- Implemented aggregate HTTP admission with a reserved logout slot, two encoding workers bounded through cancellation, fixed audit events and cleanup checks for shutdown without a tunnel.
- Implemented bounded CLI logging, a parent lifeline for the demo, explicit HTTPS proxy trust and a separate proxy pairing bucket. The desktop app uses isolated in-memory views and validates its small set of bridge messages.
- Verify access policy, per-identity fairness, readiness, safe restart and cleanup on the capture host. Require bounded, private retention for any collected events. Keep deployment values and service credentials private.
- Regression-test existing pairing limits, expiry, rotation, origin checks and viewer isolation. Review proxy trust and recovery procedures.
- Run fake-mode CI and browser checks across supported environments. Document dependency compatibility, release changes and license decisions.

### M6 — Operator controls (partial)
- Special keys and text share M3's explicit grant and per-controller video checks. Video loss ends a sequence with no replay. This supersedes the earlier design's allowance for special keys while paused.
- Implemented optional host-paced keys, guarded ASCII typing, viewport and quality presets, telemetry, alerts, redacted diagnostics, desktop profiles, reconnect and STOP controls. See the [v3 design](ARCHITECTURE_SPEC.md) and [operator app guide](../desktop/README.md).
- Further work includes viewer-only sharing, localized labels, Linux and macOS verification, packaging review and a license decision before distribution. The host still admits sessions based on capture freshness and uses the M3 controller deadline.

## Repository layout

```text
server/                 web service, capture relay, control relay, devices, auth, protocol
  session.py            state machine and safety arbitration
  engine.py             session-engine adapter interface and fake engine
  tests/                unit and fake-device integration tests
web/                    pairing page, console UI, assets
desktop/                Electron operator app, profiles, demo launcher and tests
scripts/                setup/run/status/rotate/stop, tunnel launcher
tests_browser/          browser E2E scripts and fixtures
examples/local_host.py  offline host composition with one memory-only writer
docs/
  PROTOCOL.md           API, WebSocket and bridge interfaces
  HOST_INTEGRATION.md   local adapter contracts and handoff checklist
  ROADMAP.md            this plan
  NEXT_SESSION.md       next development steps
SECURITY.md             trust boundaries and safety limits
VERIFICATION.md         test setup and tested scope
```

## Non-goals and boundaries

- Keep session-engine logic, application-specific configuration, local calibration, regions of interest and real device paths outside this repository.
- Use synthetic capture and memory-only input in routine tests.
- Do not commit binaries, virtual environments, runtime directories, browser runtimes, frames, pairing codes, credentials or private host details.

## Suggested next-session start

1. Clone `https://github.com/laadkke-arch/won` and read `README.md`, `SECURITY.md`, `docs/PROTOCOL.md` and this file.
2. Run the fake-device server tests (`.venv/bin/python -B -m unittest discover -v -s server/tests`) and, where available, browser checks.
3. Review [the next steps](NEXT_SESSION.md) and [handoff checklist](HOST_INTEGRATION.md#handoff-checklist) before integrating a local adapter.
