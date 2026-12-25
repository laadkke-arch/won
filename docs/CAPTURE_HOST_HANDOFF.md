# Capture-host handoff contract

This document defines how the public remote console in this repository combines with a capture-host local host application (for example, on a headless Linux host) that runs the local session/routine engine, physical capture and HID I/O.

The remote side is a thin view/control surface: the operator browser and this console server **send commands and display capture**; capture, session decisions, session-engine logic, local observation, physical input and device configuration run on the **capture host**. The **source display seat** receives only its existing display/HID connections: no software, files, services or installs are placed there.

All names below are functional roles. Keep target names, task mechanics, private data, credentials, raw frames and local calibration/observer settings outside this public repository.

## 1. Responsibility split

| Area | In this repository (`won`) | Capture-host local host application (outside this repo) |
|---|---|---|
| Browser client | Pairing page, live MJPEG view, manual keyboard/mouse controls, session controls, status, STOP/release | None (operator uses a browser only) |
| Web service | Loopback aiohttp service, pairing auth, sessions, same-origin/Origin checks, rate limits, `/stream.mjpg`, `/ws`, `/api/state` | Launches/supervises the console process and supplies local configuration |
| Capture relay | On-demand frame source creation, latest-frame cache, MJPEG encoding, frame freshness (2 s start threshold) | Single physical capture owner / shared frame source adapter; feeds both console and local session engine without opening the device twice |
| Control relay | Manual input relay, single controller/viewer isolation, stop/release-all, deadman/watchdog, session state machine | Shared HID coordinator/sink implementation that owns physical ports and serializes manual and session-engine input |
| Session engine | `SessionEngine` adapter protocol, state machine, lifecycle safety, fake engine, fake-device tests, controls UI | Real local session/routine engine and its adapter (lifecycle, heartbeat, its own local input source routed through the shared coordinator) |
| Local observation | Generic optional health/readiness hook only (no frames or calibration data) | Observer/HUD/detector logic, local regions/templates/thresholds, all calibration data (ignored local files) |
| Operations | Setup/start/status/rotate/stop scripts, optional pinned Quick Tunnel launcher, generic docs and tests | Host service/supervisor, local config, device permissions, logs/redaction, backup/rollback and supervised hardware checks |

**Do not put in this repository:** target/session-engine internals, task logic, local configuration files, device paths/credentials, raw capture or recorded frames, local calibration/ROI/templates, runtime data, binaries, virtual environments or browser runtimes.

## 2. Control and data paths

```text
Operator laptop (browser only)
        │  HTTPS/WSS (loopback on host, or supervised temporary tunnel/VPN)
        ▼
Console server on capture host (this repo)
  ├─ pairing/auth + /api/state + /ws commands
  ├─ capture relay ── capture source adapter ── shared capture hub ── physical capture device
  │                                         └─ local session engine / local observer (host app)
  ├─ control relay ── HID sink/coordinator ── physical HID bridge ── source display seat
  └─ session state machine ── SessionEngine adapter ── local session engine (host app)
```

Remote commands never touch the source display seat directly and never execute target-specific logic in this repository. The console server runs on the capture host; the remote browser receives only capture frames and generic state.

## 3. Python integration points

The host application composes the console in-process on the capture host using the public classes below. There is no remote plugin selection: the browser cannot choose adapters or supply local configuration. The bundled CLI uses only fake/local components and `FakeEngine`.

### 3.1 `Console` composition

```python
from server.app import Console

console = Console(sink=shared_hid_coordinator, source=SharedCaptureSource,
                  deadman_ms=800, engine=LocalSessionEngine(...))
```

- `sink`: an object implementing the HID sink/coordinator contract in §3.3.
- `source`: a callable/class (no constructor arguments) whose instance implements the capture source contract in §3.2.
- `deadman_ms`: controller silence deadline in milliseconds (250–2000; default 800).
- `engine`: trusted local object implementing `SessionEngine` in §3.4. Pass `None`/omit for the default `FakeEngine` used by the bundled demo; a real capture-host host application injects its local engine adapter.
- `Console` creates its own `Capture` relay from `source` and its own `Relay`/session state machine. Arguments and internals stay local and are not sent to the browser.

### 3.2 Capture source contract

`source()` is constructed when the capture relay has viewers (on-demand). The instance must provide:

- `read() -> np.ndarray`: return a non-empty `H×W×3` BGR `uint8` frame; raise `OSError`/another exception on unavailable/failed capture.
- `close() -> None`: release the source. Must be safe to call if capture failed partway through construction or read.

Console behavior to account for in a shared host:

- The capture relay opens the source only while at least one viewer is connected; after the last viewer leaves it closes the source after about two seconds. `capture_ready` requires a fresh frame younger than two seconds; session start is rejected without one and an active session faults if freshness is lost.
- For a real automatic session, the host application must feed the local engine from the **same single-owner capture hub** and keep that hub open while either a viewer or the engine needs frames. A shared source adapter can return frames from that hub without opening the physical capture device itself. Do not open a second UVC/V4L2 handle for the engine.
- Frames stay in memory only. No frame files, frame history or raw pixel logs are written by the console.

### 3.3 HID sink / shared coordinator contract

The console relay owns its `sink` object and calls these methods from its control thread:

```text
open()                      optional; may be called by host before/through wiring
key(name: str, down: bool)  named key transitions (see server/devices.py KEYS)
button(index: int, down: bool)  left=0, right=1, middle=2
absolute(x: float, y: float)    normalized pointer position
relative(dx: int, dy: int)      relative pointer movement
wheel(delta: int)               wheel delta (-10..10 per browser message)
release()                   idempotent neutral release of all keys/buttons on both links
tick()                      periodic transport housekeeping/heartbeat (called by relay loop)
close()                     release/close resources; safe on shutdown/error
```

- `FakeHID` and the external physical `Bridge` in `server/devices.py` are reference implementations of this interface.
- **Single physical owner:** exactly one component may own the physical UVC and serial HID ports at a time. Do not let the console relay and local engine open the same serial ports concurrently.
- **Manual vs session input:** the relay blocks manual keyboard/mouse/pointer messages when a session is in `starting`, `running`, `paused`, `stopping` or `fault`, and clears manual holds before start/pause/stop. In a real host, provide one shared HID coordinator that implements the sink interface for the console relay and exposes a separate local session-input API for the local engine adapter. It must serialize all writes, enforce the active input owner (never mix manual and session input), track held keys/buttons, reject unsafe transitions, and perform idempotent neutral release on every stop/emergency/fault/disconnect/shutdown. A firmware watchdog and local physical disconnect remain the last line of defense.
- A failed write must disable further input, attempt release on both links and close resources; the server will latch `fault` and require local inspection/restart. Software cannot prove physical neutral delivery; keep a local operator able to isolate the bridge.

### 3.4 Session engine adapter contract

The adapter wraps the capture-host local session/routine engine and is injected by the host application. It must implement synchronous methods:

```python
class EngineStatus:
    state: str          # "running", "paused", "stopped" (unexpected states are faults)
    heartbeat: float    # time.monotonic() of the last live response

class SessionEngine(Protocol):
    def start(self) -> None: ...
    def pause(self) -> None: ...
    def resume(self) -> None: ...
    def stop(self) -> None: ...
    def emergency_release(self) -> None: ...
    def status(self) -> EngineStatus: ...
```

Requirements and semantics:

- `start/pause/resume/stop` return after reaching the requested state; they must be bounded and not block indefinitely. Expected transitions: start → `running`; pause → `paused`; resume → `running`; stop → `stopped`.
- `status()` is polled about every 50 ms, including while paused; it must return a fresh host-monotonic heartbeat for a live engine. A transition or status heartbeat older than 500 ms, an unexpected state, engine exit, exception or timeout triggers a fault/interrupt.
- `emergency_release()` may be called concurrently with a blocked command/status read, must interrupt outstanding work, be idempotent, and report a fresh `stopped` state. Python cannot forcibly kill an unbounded thread; the local host must provide independent local supervision/cancellation. No engine receives the console relay's sink or accesses physical HID directly.
- The local engine may produce physical input only through the host application's shared HID coordinator/session-input API described in §3.3; the console relay remains the only caller of the sink interface and blocks manual input for the whole active session. The adapter must not write directly to serial devices or open a second capture device.
- Startup/shutdown: the host application is responsible for creating/starting the console service, injecting adapters, handling signals, stopping the engine and console cleanly, removing stale runtime files and ensuring neutral HID release. On console shutdown the relay interrupts/release and closes the sink; the local host must also stop its engine and coordinator.

## 4. Session lifecycle and ownership sequence

1. **Idle/manual:** console relay owns manual input through `sink`; local engine is stopped/idle; no session input may be emitted.
2. **Start (controller only):** requires healthy control sink, successful neutral report and fresh capture. Relay clears manual holds; engine adapter `start()` reaches running; console enters `running`. Manual messages are rejected (`session_active`).
3. **Pause/resume:** controller-only commands; session reservation remains exclusive; paused engine must still return fresh status; manual input stays blocked.
4. **Manual takeover (planned M3 / see protocol):** only from `paused` by explicit controller command; engine stops and release is confirmed before input returns to `stopped`/manual. Running requires Stop or Emergency release first. Never mix manual and session input.
5. **Stop:** confirmed normal stop; engine reaches `stopped`; neutral release; manual input allowed only after a confirmed safe stop.
6. **Emergency release / STOP / Esc:** immediate interrupt of any pending transition, stop engine and release all keys/buttons; highest priority; controller slot retained. From `fault`, a confirmed emergency release can clear the session fault.
7. **Controller loss / deadman / auth/logout / disconnect:** interrupt session and release input; controller slot is revoked/reassigned under the single-controller rules.
8. **Faults:** stale/missing capture, HID sink fault/write failure, engine crash/exit/exception/timeout, release timeout; latch `fault`, block manual input/new starts until local inspection and emergency release confirmation.
9. **Shutdown:** clear manual/session input, interrupt engine, stop capture, close tunnel/sink, remove connection file; independent device watchdog/local isolation covers hung drivers.

## 5. Capture-host handoff checklist

The local host application delivered on the capture host should provide and verify:

- [ ] Local host entrypoint/service that imports this console package and constructs `Console(sink=..., source=..., deadman_ms=..., engine=...)`; launches loopback service; reads local configuration from ignored files/environment; never changes the source display seat.
- [ ] Single-owner capture hub/source adapter: one physical capture open at a time; supplies the console on-demand relay and the local engine/observer from shared frames; keeps capture alive while either consumer needs it; cleanly closes on failure/shutdown; no frame files/logs.
- [ ] Shared HID coordinator implementing the sink contract + local session-input API: one physical serial owner; active-input-source arbitration; key/button tracking and safety limits; neutral release on every stop/emergency/fault/disconnect/shutdown; write-failure handling; preserves firmware watchdog and local physical disconnect.
- [ ] Local `SessionEngine` adapter wrapping the local routine/session engine: bounded synchronous transitions, fresh `status()` heartbeat, concurrent idempotent `emergency_release()`, crash/timeout detection, no direct HID/capture access.
- [ ] Local config and secrets: device paths, ports, adapter settings, viewer/partner codes and logs kept local/ignored; no credentials or private identifiers committed; logs redact credentials, payloads and frames.
- [ ] Tests: fake/memory-port unit and integration tests of the host adapter/coordinator with `Console` first; all session transitions, takeover/stop/emergency, controller loss/deadman, capture loss/stale, HID write failure, engine crash/hang, server shutdown and release-all.
- [ ] Supervised hardware smoke (only with local authorization and an emergency disconnect): browser pairing/view/stream, manual keys/pointer/buttons/wheel/tick, session start/pause/resume/manual takeover/stop/emergency, controller loss and network drop, capture unplug, HID unplug/write failure, engine kill, host service restart, verify neutral state and no leftover processes/tunnel/runtime files.
- [ ] Operations runbook: setup/start/status/rotate/stop, optional temporary tunnel or private VPN with trust boundaries, pairing-code distribution over a private channel, firewall/loopback binding, rollback/stop and stale-state cleanup.

## 6. Current implementation status and gaps

- **M1/M2 in this repo:** remote view + manual controls + pairing + session state machine with `FakeEngine`, fake defaults, session controls, safety cleanup, tests and docs. Verified with fake devices on Windows/CPython 3.13; Linux/macOS M2 verification pending.
- **Not in this repo:** real capture-host host application, shared capture/HID coordinator, real session-engine adapter, local observation/calibration and target logic. The bundled CLI uses `FakeEngine` and produces no input; do not present it as running a real session engine.
- **Next:** M3 manual takeover/safety and local host integration examples (generic), thin capture-host-local M4 observation/health bridge (no frames/calibration in repo), M5 operations/security hardening (validated config, service templates, CI, tunnel trust boundaries, neutral-release checks).
- **Unverified:** real UVC/HID, external HID bridge, engine adapter, public tunnel and long-running hardware behavior require separate supervised verification. Software acknowledgements cannot prove physical neutral input.

## 7. Guardrails

- Keep all tracked wording generic and roles/interfaces based; never add target names, mechanics, private data or local files.
- Do not open physical devices from two owners; never mix manual and session input; never bypass emergency release or the single-controller rule.
- Keep the source display seat free of newly installed software/files; only existing display and physical HID connections.
- Keep M4 thin and local: no observer regions, digit templates, calibration files or raw frames in this repository.
