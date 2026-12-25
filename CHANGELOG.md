# Changelog

Milestones describe the remote console's capabilities. See [verification](VERIFICATION.md) for test commands and platform-specific evidence.

## M5 — Operations and deployment (current, unreleased)

- Bounded HTTP admission reserves capacity for logout. Encoding work stays bounded through cancellation. Fixed audit events report command outcomes, host releases and cleanup. Shutdown without a tunnel has a regression test.
- Added a [fake-device workflow template](docs/ci/tests.yml) for Ubuntu and Windows (publish it as `.github/workflows/tests.yml` with a workflow-scoped credential or the GitHub web UI), a [deployment runbook](docs/DEPLOYMENT.md) and an optional [systemd user unit](examples/won.service). The unit starts manually with synthetic capture, fake manual input and a fake engine.
- Documented private access, pairing rotation, restricted log retention, stale runtime cleanup and rollback. Chromium remains a [separate check](VERIFICATION.md#optional-browser-tests).

**Recorded local results** for 84 server tests are 80 passed and four skipped on Windows, 83 passed and one skipped on Linux. Both passed the offline example and all 14 Node tests. Linux passed 11 backend and 11 fixture Chromium checks with an external runtime. The first hosted workflow run and an installed unit check are pending.

**Known limits.** The CLI always uses `FakeEngine`. Physical manual input is possible with the explicit device flags. A real session engine needs a [separate capture host application](docs/CAPTURE_HOST_HANDOFF.md). Physical release, watchdog behavior, remote routes and macOS remain unverified. The repository owner retains the license decision.

## M3 — Paused takeover and capture host integration

- A controller can end a paused session and explicitly re-enable manual input after confirmed stop and release. The browser distinguishes host release from engine state and shows all three device and engine modes.
- Manual input requires fresh capture and progress on the controller's selected stream. Video loss disarms input and requests release.
- **Adapter migration.** Sources must return `Sample(seq, at, pixels)` with original acquisition metadata. Bare arrays fail closed. Startup checks for a stopped engine and a neutral write. The [offline example](examples/local_host.py) demonstrates a shared writer and expiring output grants.

## M2 — Session control

Added controller-only start, pause, resume, stop and emergency release with a fake engine. Viewers can monitor state and sequence. A session reserves input until stop and release complete.

## M1 — Manual console

Added browser pairing, live video, one controller, read-only viewers, manual keyboard and pointer control, STOP and the controller silence deadline.
