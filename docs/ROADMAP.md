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

### M5 — Operations and security hardening

**Completed in the repository**

- Aggregate HTTP admission reserves a logout slot. Two encoding workers remain bounded through cancellation. Fixed audit events, backpressure tests and the no-tunnel shutdown regression cover failure handling.
- Bounded non-blocking CLI logging (`server/logs.py`), a parent lifeline for the local demo (`--lifeline-stdin`), explicit HTTPS reverse-proxy trust (`--public-host`) with a separate proxy pairing rate-limit bucket, and isolated in-memory desktop views with strict IPC validation.
- Fake tests cover pairing limits, expiry, rotation, origin checks and viewer isolation. The [CI workflow template](ci/tests.yml) defines Ubuntu and Windows runs; publish it as `.github/workflows/tests.yml` with a workflow-scoped credential or the GitHub web UI. [Verification](../VERIFICATION.md) records local results and separate Chromium and desktop commands.
- The [deployment runbook](DEPLOYMENT.md), [systemd user unit](../examples/won.service) and [changelog](../CHANGELOG.md) cover setup, private access, audit retention and redaction, rollback and release history.

**Remaining**

- Review the first hosted CI results. Repeat browser checks with a clean Linux runtime and verify the fake suite on macOS. The license decision remains with the repository owner.
- Integrate the real session engine and shared device owners in the private capture host application. Verify the installed unit, access policy, proxy trust, per-identity limits, retention, restart, rollback and cleanup with fakes.
- Complete separately authorized, supervised [physical acceptance](HOST_INTEGRATION.md#handoff-checklist), including independent neutral-input and watchdog checks. M4 and remaining M6 polish stay optional.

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
examples/won.service    manually started fake-mode systemd user unit
docs/ci/tests.yml       fake-device CI workflow template (publish to .github/workflows/ to enable hosted runs)
docs/
  PROTOCOL.md           API, WebSocket and bridge interfaces
  CAPTURE_HOST_HANDOFF.md  responsibilities and integration boundaries
  HOST_INTEGRATION.md   local adapter contracts and handoff checklist
  DEPLOYMENT.md         installation, operation, recovery and removal
  ROADMAP.md            this plan
  NEXT_SESSION.md       next development steps
CHANGELOG.md            milestone history and known limits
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
