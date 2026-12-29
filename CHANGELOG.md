# Changelog

Milestones describe the remote console's capabilities. See [verification](VERIFICATION.md) for test commands and platform-specific evidence.

## M5 — Operations and deployment (current, unreleased)

- Redesigned the [browser console](web/README.md) and [operator app](desktop/README.md) around a larger video stage, fixed session actions, separate input controls, host cards, three status indicators and optional Details. The controller’s optional `view_ready` signal helps block Start and Resume on a stalled stream. Added link and quality guidance, guarded shortcuts, two-step reachability checks, pointer coalescing, reusable HUD nodes and fewer idle page and shell updates. New server, Node, Chromium and Electron checks cover the changes and [performance budgets](VERIFICATION.md).
- Bounded HTTP admission reserves capacity for logout. Encoding work stays bounded through cancellation. Fixed audit events report command outcomes, host releases and cleanup. Shutdown without a tunnel has a regression test.
- Added a [fake-device workflow](.github/workflows/tests.yml) for Ubuntu and Windows, a [deployment runbook](docs/DEPLOYMENT.md) and an optional [systemd user unit](examples/won.service). The unit starts manually with synthetic capture, fake manual input and a fake engine.
- Documented private access, pairing rotation, restricted log retention, stale runtime cleanup and rollback. Chromium remains a [separate check](VERIFICATION.md#optional-browser-tests).

**Local Windows verification** passed 116 server tests with four expected skips, the offline example, 35 browser and 17 desktop Node checks, 44 Chromium checks and 21 Electron tests. See [verification](VERIFICATION.md) for earlier Linux and hosted runs.

**Known limits.** The CLI always uses `FakeEngine`. Physical manual input is possible with the explicit device flags. A real session engine needs a [separate capture host application](docs/CAPTURE_HOST_HANDOFF.md). Physical release, watchdog behavior, remote routes and macOS remain unverified. The repository owner retains the license decision.

## M3 — Paused takeover and capture host integration

- A controller can end a paused session and explicitly re-enable manual input after confirmed stop and release. The browser distinguishes host release from engine state and shows all three device and engine modes.
- Manual input requires fresh capture and progress on the controller's selected stream. Video loss disarms input and requests release.
- **Adapter migration.** Sources must return `Sample(seq, at, pixels)` with original acquisition metadata. Bare arrays fail closed. Startup checks for a stopped engine and a neutral write. The [offline example](examples/local_host.py) demonstrates a shared writer and expiring output grants.

## M2 — Session control

Added controller-only start, pause, resume, stop and emergency release with a fake engine. Viewers can monitor state and sequence. A session reserves input until stop and release complete.

## M1 — Manual console

Added browser pairing, live video, one controller, read-only viewers, manual keyboard and pointer control, STOP and the controller silence deadline.
