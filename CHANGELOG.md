# Changelog

Milestones describe the remote console's capabilities. See [verification](VERIFICATION.md) for test commands and platform-specific evidence.

## Unreleased — saved capture hosts

- The [operator app](desktop/README.md#save-and-connect-to-a-capture-host) now saves temporary HTTPS tunnel addresses with the usual preferences. Korean and English warnings explain that an address may stop working after a tunnel restart. Confirm it with the operator, use **Edit** if it changed, then choose **Connect**.
- Failed temporary tunnel loads return to the saved card for manual reconnection. **Open once without saving** remains available. Each fresh connection still requires pairing on the host page. Profiles keep the existing format and exclude codes and cookies.
- Fixed a timing issue that could label a saved host as a one-time connection when the window opened.

## Unreleased — background session continuity

- Web console focus loss, window switching and brief minimization release manual input and pointer capture but no longer send `release_all` when no manual input is active, so an active host session keeps its controller slot and runs. Explicit Stop/Emergency, page close, disconnect and connection loss still interrupt.
- Electron operator shell no longer presses STOP on blur/minimize for a running session; the console view already runs with `backgroundThrottling: false`.
- New regression test covers manual release on blur plus a running session surviving blur/hidden; updated the Electron E2E expectation. Configure host `deadman_ms` up to 2000 ms for short browser background throttling.

## M5 — Operations and deployment (current, unreleased)

- Added automatic Korean display and live **EN** / **한국어** switching on the pairing page, browser console and desktop app. The language choice stays local and in memory. Diagnostic files and remote input keep their existing formats.
- Redesigned the [browser console](web/README.md) and [operator app](desktop/README.md) around a larger video stage, fixed session actions, separate input controls, host cards, three status indicators and optional Details. The controller’s optional `view_ready` signal helps block Start and Resume on a stalled stream. Added link and quality guidance, guarded shortcuts, two-step reachability checks, pointer coalescing, reusable HUD nodes and fewer idle page and shell updates. New server, Node, Chromium and Electron checks cover the changes and [performance budgets](VERIFICATION.md).
- Bounded HTTP admission reserves capacity for logout. Encoding work stays bounded through cancellation. Fixed audit events report command outcomes, host releases and cleanup. Shutdown without a tunnel has a regression test.
- Added a [fake-device workflow](.github/workflows/tests.yml) for Ubuntu and Windows, a [deployment runbook](docs/DEPLOYMENT.md) and an optional [systemd user unit](examples/won.service). The unit starts manually with synthetic capture, fake manual input and a fake engine.
- Documented private access, pairing rotation, restricted log retention, stale runtime cleanup and rollback. Chromium remains a [separate check](VERIFICATION.md#optional-browser-tests).

**Local Windows verification** passed 116 server tests with four expected skips, the offline example, 40 web and 17 desktop Node checks, 53 Chromium checks and 24 checks in the Electron suite. See [verification](VERIFICATION.md) for details and earlier Linux and hosted runs.

**Known limits.** The CLI always uses `FakeEngine`. Physical manual input is possible with the explicit device flags. A real session engine needs a [separate capture host application](docs/CAPTURE_HOST_HANDOFF.md). Physical release, watchdog behavior, remote routes and macOS remain unverified. The repository owner retains the license decision.

## M3 — Paused takeover and capture host integration

- A controller can end a paused session and explicitly re-enable manual input after confirmed stop and release. The browser distinguishes host release from engine state and shows all three device and engine modes.
- Manual input requires fresh capture and progress on the controller's selected stream. Video loss disarms input and requests release.
- **Adapter migration.** Sources must return `Sample(seq, at, pixels)` with original acquisition metadata. Bare arrays fail closed. Startup checks for a stopped engine and a neutral write. The [offline example](examples/local_host.py) demonstrates a shared writer and expiring output grants.

## M2 — Session control

Added controller-only start, pause, resume, stop and emergency release with a fake engine. Viewers can monitor state and sequence. A session reserves input until stop and release complete.

## M1 — Manual console

Added browser pairing, live video, one controller, read-only viewers, manual keyboard and pointer control, STOP and the controller silence deadline.
