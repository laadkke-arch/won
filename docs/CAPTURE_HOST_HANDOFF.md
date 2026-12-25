# Capture-host handoff contract

This document defines how the public remote console in this repository combines with a **capture-host local host application** (for example, on a headless Linux host) that runs the local session/routine engine, physical capture and HID I/O.

The remote side is a thin view/control surface: the operator browser and this console server **display capture and send commands**. Capture, session decisions, session-engine logic, local observation, physical input and device configuration run on the **capture host**. The **source display seat** receives only its existing display/HID connections: no software, files, services or installs are placed there.

For the exact Python adapter tables, offline composition example and full acceptance checklist, see [`HOST_INTEGRATION.md`](HOST_INTEGRATION.md) and [`examples/local_host.py`](../examples/local_host.py). All names below are functional roles; keep target names, task mechanics, private data, credentials, raw frames and local calibration/observer settings outside this public repository.

## 1. Responsibility split

| Area | In this repository (`won`) | Capture-host local host application (outside this repo) |
|---|---|---|
| Browser client | Pairing page, live MJPEG view, manual controls, session controls, status, STOP/release | None (operator uses a browser only) |
| Web service | Loopback aiohttp service, pairing auth, sessions, same-origin/Origin checks, rate limits, `/stream.mjpg`, `/ws`, `/api/state`, mode/health display | Launches/supervises the console process, supplies local configuration, enforces loopback/single-instance/private pairing delivery |
| Capture relay | On-demand source factory, immutable sample validation, latest-frame cache, MJPEG encoding, freshness thresholds | Single physical capture owner / shared frame hub; feeds console subscription and local engine/observer from one device open |
| Control relay | Manual input relay, single controller/viewer isolation, STOP/release-all, deadman/watchdog, session state machine, release-status reporting | Shared HID coordinator/sink that owns both physical ports and serializes manual and session-engine output |
| Session engine | `SessionEngine` protocol, `EngineStatus`, state machine, startup verification, heartbeat/deadline safety, fake engine, controls UI | Real local session/routine engine and adapter (lifecycle, fresh heartbeat, bounded calls, emergency cancel) |
| Local observation | Only an optional generic read-only health/readiness summary if needed (no frames, no calibration) | Observer/HUD/detector logic, regions/templates/thresholds, calibration data, local reload policy |
| Operations | Setup/start/status/rotate/stop scripts, fake demo tunnel guidance, aggregate HTTP admission, fixed event codes | Host supervisor, access policy, edge fairness, restricted log retention, independent stop path, supervised hardware checks |

**Never put in this repository:** target/session-engine internals, task logic, local configuration, device paths/credentials, raw frames or recordings, local calibration/ROI/templates, runtime data, binaries, virtual environments or browser runtimes.

## 2. Control and data paths

```text
Operator laptop (browser only)
        │  HTTPS/WSS (loopback on capture host, or supervised private/access-controlled route)
        ▼
Console server on capture host (this repo)
  ├─ pairing/auth + /api/state + /ws session/manual commands
  ├─ capture relay ── source Sample(seq, at, pixels) ── shared capture hub ── one physical capture device
  │                                                 └─ local session engine / local observer (host app)
  ├─ control relay ── shared HID sink/coordinator ── physical HID bridge ── source display seat
  └─ session state machine ── SessionEngine adapter ── local session engine (host app)
```

The console runs on the capture host and owns the network-facing session/pairing layer. The browser selects no adapter, device or local configuration. Remote start/stop commands only reach the local injected adapter; all capture and physical I/O stay local to the capture host.

## 3. Integration points (summary; exact tables in `HOST_INTEGRATION.md`)

### 3.1 Composition

```python
from server.app import Console
from server.capture import Sample
from server.engine import EngineStatus, SessionEngine

console = Console(sink=shared_hid_coordinator, source=shared_capture_factory,
                  deadman_ms=800, engine=local_session_engine)
```

- `sink`: shared HID coordinator instance implementing the sink contract (§3.3).
- `source`: a callable/class taking no arguments; each instance implements the capture source contract (§3.2).
- `deadman_ms`: controller silence deadline (250–2000 ms; an embedding host must validate its own setting).
- `engine`: trusted local object implementing `SessionEngine` (§3.4); omit/`None` for the default `FakeEngine`.
- **CLI modes are separate:** the bundled CLI always uses `FakeEngine` (the fake engine produces no input), but with `--uvc --real-hid` it can still send physical **manual** input. Capture, manual HID and engine modes must be checked/displayed separately; the CLI is not a real automatic session engine.
- A real automatic session requires a trusted host application maintained **outside this repo** to inject the real engine/source/coordinator. The host app must preserve loopback binding, process lock, private pairing-code delivery, rotation, redacted logging and clean shutdown.
- Physical remote access needs a supervised, access-controlled HTTPS/WSS route, such as a VPN with an authenticated proxy or a named tunnel with an identity policy. The code remains reusable until rotation or restart. Every paired viewer can compete for control on reconnect. Keep a single trusted operator group and rotate when access changes. Quick Tunnels are for short supervised fake demos only.
- Configure `http_limit` and `http_timeout` locally. The default 24 handlers include sockets, streams and one reserved logout slot. Follow [protocol limits](PROTOCOL.md#http) and bound connections by identity at the trusted edge.

### 3.2 Capture source contract

`source()` is constructed on demand by the console capture relay. **M3 adapter change:** `read()` must return `server.capture.Sample(seq, at, pixels)`; bare arrays fail closed.

- `seq`: nonnegative integer acquisition sequence from the sole producer; must advance on every new acquisition, even for a static scene.
- `at`: capture-host `time.monotonic()` seconds at actual acquisition; must advance and be within two seconds of now.
- `pixels`: non-empty, read-only (`flags.writeable == False`) BGR `uint8` array `H×W×3`; copy before buffer reuse; never restamp a cached buffer.
- `close()`: promptly detach/release the source/subscription; safe after partial open/failure.

Console behavior: capture opens on viewer demand; an active session retains the subscription while paused; without viewers/active session it closes after about two seconds. `capture_ready` requires a fresh frame (<2 s); start is rejected and an active session faults if freshness is lost. If the host needs frames independently, provide one shared capture hub with separate subscriptions for console, engine and local observer; closing the console subscription must not close other consumers' physical device. Frames stay in memory only; no frame files, history or pixel logs.

Manual input also requires recent host writes to the controller's selected stream. Both acquisition and stream progress must be younger than two seconds. A healthy viewer cannot supply that progress. The host cannot observe actual display progress, so verify motion in the operator browser. Two encoding slots remain occupied until their jobs finish even under HTTP cancellation.

### 3.3 HID sink / shared coordinator contract

All methods are **required** (including `open()`); the relay calls them synchronously from one control thread. Return normally on success; raise on failure. Console does not use a Boolean return value.

```text
open()                      acquire exclusive physical ownership, verify readiness, send neutral reports
key(name, down)             mapped key transition (see server/devices.py KEYS)
button(index, down)         boolean edge: left=0, right=1, middle=2
absolute(x, y)              normalized pointer position
relative(dx, dy)            relative pointer steps (bounded ±127/axis)
wheel(delta)                wheel steps (bounded ±10)
release()                   revoke queued output, idempotently neutralize all holds on both links, raise on failure
tick()                      transport housekeeping/heartbeat; bounded local output drain only
close()                     release/close both links, including after partial open/failure
```

- **Single physical owner:** exactly one component may own the physical capture device and serial HID ports at a time; never open them in both console and engine. The console relay is the only caller of the manual sink; its `release()` is called on start/pause/stop/emergency/fault/disconnect/shutdown.
- **Manual vs session input:** manual keys/buttons/movement/wheel work only in stable `idle`/`stopped`; they are rejected (`session_active`) in `starting`, `running`, `paused`, `stopping` and `fault`. The engine must not receive the relay's sink or open serial ports. A local host provides a single HID coordinator with a separate **revocable session-output API** for the engine adapter: one queue/grant and generation per confirmed running period (new generation after start/resume; invalidated on pause/stop/emergency/fault), edge age/type/bounds checked at execution, release prioritized over queued work, late callbacks cannot use a newer grant. A lock around individual writes is insufficient.
- **Release facts:** the browser/state must separate `release_status` (`pending`/`sent`/`failed`), manual hold bookkeeping, engine state and physical neutral verification. A zeroed manual counter or accepted command does not prove engine output stopped or physical neutral delivery. A failed write disables input, attempts both links and requires local inspection; keep an independent host stop path and firmware watchdog/local disconnect.

### 3.4 Session engine adapter contract

Import the actual `server.engine.EngineStatus` and `SessionEngine` types; a lookalike class fails validation.

```python
@dataclass(frozen=True)
class EngineStatus:
    state: str          # "running", "paused", "stopped"
    heartbeat: float    # host time.monotonic() of the last actual live response

class SessionEngine(Protocol):
    def start(self) -> None: ...
    def pause(self) -> None: ...
    def resume(self) -> None: ...
    def stop(self) -> None: ...
    def emergency_release(self) -> None: ...
    def status(self) -> EngineStatus: ...
```

- Synchronous, bounded calls. Expected transitions: start/resume → `running`, pause → `paused`, stop → `stopped`; `takeover` is a console policy that calls `stop()`. Return after reaching the state.
- `status()` is polled about every 50 ms, including paused. Each report's heartbeat must be a **fresh actual live response** dated at or after the check/command start (`EngineStatus.fresh(timeout, since=...)`); never refresh a cached heartbeat. Transition/heartbeat age over 500 ms, wrong state, invalid type, engine crash/exit or exception triggers interrupt/fault.
- `emergency_release()` can run concurrently with a blocked command/status read; it must be idempotent, interrupt/cancel outstanding work, invalidate local output immediately and report a fresh `stopped` state. Python cannot safely kill an unbounded thread: provide independent local stop/supervision. No engine receives the relay sink or accesses physical HID/capture directly.
- **Startup check:** before arming, the relay opens the sink, requires a fresh `stopped` status from the engine and a successful neutral sink operation. A running, unknown or unconfirmed engine fails startup and triggers an interrupt; fail closed.
- **Deadline semantics:** timeout decisions use recorded completion time versus the original deadline even if polling is delayed; a 500 ms release timeout remains latched through late success until an explicit safe reset. Shutdown errors (relay/capture join timeout, cleanup failure) are propagated to the host supervisor; a local supervisor must be able to isolate a hung process/device independently.

## 4. Session lifecycle and ownership sequence

| Event | Required behavior before accepting more input |
|---|---|
| Startup/restart | Begin disarmed; verify exclusive devices, fresh stopped engine and successful neutral sink operation; fail closed on uncertainty. |
| Manual input | Bind the controller stream with `view_id`, wait for `manual.ready`, explicitly request `enable_input` and check `manual_ack`. On video loss disarm, release and report `manual.last_loss`. Keep the slot under normal deadlines. Verify fresh motion and enable again. STOP, Esc and emergency release work without video. |
| Start (controller only) | Revoke manual authority, discard queued manual work, neutralize; require fresh capture and current controller. Only after confirmed `running` issue a new generation grant. |
| Pause/resume | Invalidate engine output before pause; keep manual reservation (never mix); after confirmed resume issue a new engine generation. |
| Manual takeover | Allowed only from `paused` (running requires Stop or Emergency release; reason `takeover_requires_pause`). Console performs normal stop of engine, blocks input until stopped and final sink release confirmed, then returns to `stopped`; manual input requires explicit re-enable/rearm. |
| Stop | Confirmed normal stop; engine stopped, release completed; manual input only after confirmed safe stop. |
| Emergency release / STOP / Esc | Immediate interrupt of any pending transition, cancel/stop engine and release all inputs; priority over stale/conflicting command IDs; controller slot retained. From `fault`, confirmed emergency release can clear session fault. |
| Controller loss / deadman / auth/logout / disconnect | Interrupt session and release input; controller slot revoked/handover only under single-controller rules. |
| Faults | Capture loss during an active session, HID failure, engine failure or a release timeout latches `fault`. Block manual input and new starts until inspection and confirmed emergency release. A failed sink requires restart. |
| Shutdown | Clear input, interrupt engine, stop capture, close tunnel/sink, remove connection file; propagate unhealthy timeouts to supervisor; independent watchdog/local isolation covers hung drivers. |

## 5. Capture-host handoff checklist

- [ ] Local host entrypoint/service constructs `Console(sink=..., source=..., deadman_ms=..., engine=...)` with the local app; preserves loopback bind, single-instance lock, private pairing delivery, rotate/status/stop, redacted logs and clean shutdown.
- [ ] Single-owner capture hub/source adapter returning `Sample(seq, at, pixels)` with real acquisition metadata; one physical capture open; keeps capture alive while engine/observer needs it; clean failure/shutdown; no frame files/logs.
- [ ] Shared HID coordinator implementing the full sink contract plus generation-scoped local session-output API; one physical serial owner; active-source arbitration; neutral release with priority on every transition/failure; write-failure handling; independent watchdog/local disconnect.
- [ ] Local `SessionEngine` adapter: bounded synchronous transitions, fresh `EngineStatus` heartbeats, concurrent idempotent `emergency_release()`, crash/timeout handling, startup-stopped guarantee, no direct HID/capture access.
- [ ] Local configuration/secrets private and ignored; logs redact credentials, payloads, frames and private device identities; audit events bounded/fixed-code.
- [ ] Fake/memory-port tests through `Console` with a distinct adapter, one fake writer, two input producers and a frame hub: no cross-generation events, no double-open, no automatic rearm, blocked/failed release, late start/resume, delayed polls, controller loss mid-transition, shutdown/cancellation and cleanup.
- [ ] Supervised hardware smoke (only with local authorization, an emergency disconnect and independent neutral verification): pairing/view/stream, manual key/pointer/button/wheel/tick, session start/pause/resume/takeover/stop/emergency, controller loss/network drop, capture loss/stale, HID unplug/write failure, engine kill, host shutdown/restart, neutral state and no leftover processes/tunnel/runtime files.
- [ ] Verify setup, start, status, rotation, stop, access denial, private pairing delivery, rollback and stale-state cleanup on the supervised route.

## 6. Current implementation status and gaps

- Fake tests cover manual and session arbitration, paused takeover, startup and release deadlines, capture metadata, explicit manual enablement, lost video, bounded encoding under cancellation, aggregate admission, audit events and shutdown. See [verification](../VERIFICATION.md) for platform and browser limits.
- Keep the real host application, device coordinator, session engine, observation and configuration local. The bundled CLI always uses `FakeEngine`. M4 can add an optional authenticated read-only health summary.
- Remaining work includes external adapter integration, operator identity and edge policy verification, platform and browser checks, supervised hardware isolation and independent neutral-state proof.

## 7. Guardrails

- Keep all tracked wording generic and role/interface based; never add target names, mechanics, private data or local files.
- Never allow two capture/HID owners; never mix manual and session input; never bypass emergency release, single-controller rules or startup/deadline checks.
- Keep the source display seat free of newly installed software/files; only existing display and physical HID connections.
- Keep observation/calibration outside this repository; software acknowledgements never prove physical neutral input.
