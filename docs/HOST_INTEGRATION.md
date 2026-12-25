# Integrating the console on a capture host

**The bundled CLI always uses `FakeEngine`.** Physical manual input is still possible when explicitly enabled. Check capture, manual HID and engine modes separately in the browser. To use a real session engine, a trusted application maintained outside this repository must create the adapters and inject them on the capture host. Run one host application per device set. Stop any separate CLI instance first.

## Who supplies what

| Component | Responsibility |
| --- | --- |
| Public console | Pairing, origin and session checks, authenticated video, controller selection, manual input relay, session commands, state and deadlines, release requests, browser UI, fake adapters and tests |
| Local host application | Device ownership, validated configuration, source factory, HID coordinator, local `SessionEngine` adapter, process supervision, independent stop and physical verification |
| Operator browser | Request transitions and display acknowledgements, state and faults. Only the controller can send input. A viewer cannot interrupt a session. |
| Source display seat | Existing display and HID connections only. No console installation or files. |

Keep engine internals, application-specific configuration, calibration, regions of interest, private device identifiers and paths, credentials and display content outside the public checkout. The browser cannot load adapters, choose devices or submit engine configuration. Constructor injection keeps those decisions local and lets the same console run with fakes.

## Compose the host

From the checkout root with the project interpreter, run `python -B -m examples.local_host`. The [offline example](../examples/local_host.py) starts and cleans up the actual application lifecycle with synthetic capture, a memory-only sink and a fake adapter. It opens no listener. The [example tests](../server/tests/test_local_host.py) drive both input sources.

Use this construction pattern in the local application. The source is a **factory**. The sink and engine are **instances**.

```python
from server.app import Console
from server.capture import Sample
from server.engine import EngineStatus, SessionEngine

def compose(source_factory, sink, adapter: SessionEngine):
    return Console(sink, source_factory, deadman_ms=800, engine=adapter)
```

The full signature is `Console(sink, source=Synthetic, deadman_ms=800, *, engine=None, http_limit=24, http_timeout=5)`. A `None` sink makes every socket a viewer. Omitting the engine selects `FakeEngine`. Bind any local coordinator to the session before startup. Reserve the selected devices across processes and checkouts before opening them. Serial exclusivity alone cannot guarantee cooperation from other applications. Reject ambiguous identities or partial ownership.

Start the adapter already stopped and discard old work. With a sink, the relay requires `open()`, a fresh stopped engine status from the startup check and a successful sink `release()` before it admits any controller. A running or unconfirmed engine triggers an interrupt and fails startup. Never bypass a failed check by starting another writer.

For a served console, use one `aiohttp.web.AppRunner` for `host.app` as in [the launcher](../server/__main__.py). Preserve `access_log=None`, `handler_cancellation=True` and `auto_decompress=False`. Await `runner.setup()` before attaching a loopback site and `runner.cleanup()` in a `finally` block. The local application must enforce loopback binding, single-instance ownership, private pairing-code delivery, rotation through `await host.rotate()` and clean shutdown. Constructing `Console` alone does not apply the CLI's process lock or bind checks. Preserve the [origin and pairing rules](../SECURITY.md).

For physical operation use a supervised VPN with an authenticated proxy or a named tunnel with an identity policy. Keep HTTPS/WSS on the operator route, allow only the intended group and forward only to loopback. Configure `host.public_host` locally with the exact external host, preserve Origin and overwrite forwarding headers at the trusted hop. Strip untrusted client address headers. Bound connections and enforce fair use per identity in addition to the [HTTP budget](PROTOCOL.md#http). Restrict the reusable code to trusted controllers. A viewer can reconnect for control. Rotate when access changes. Use Quick Tunnels only for short supervised fake demos.

Capture the `adjust` logger's fixed events using a promptly drained, access-restricted destination with bounded retention. Keep the CLI's level/event format and disable request logging, exception dumps and private adapter output. The console stores no audit history.

## One reader and one writer

- **Capture.** Assign one owner to the UVC handle. Either let the console capture thread own it or have one host capture service distribute the latest sample to local consumers and a console subscription. A subscription's `close()` detaches only that subscriber. Never start a second UVC reader for the engine, a preview or a second browser.
- **HID.** Give one coordinator exclusive ownership of both serial links, transport state, heartbeat and release. Only the relay calls sink methods. A host with an existing device service can give the relay a bounded, synchronous proxy to that single writer. Neither the browser nor the engine opens a serial port. A lock around individual writes alone still permits interleaved holds.
- **Arbitration.** The manual relay needs explicit enablement and fresh video in stable `idle` or `stopped`. The engine may submit output only in stable `running`. Both sources are blocked during every pending transition, pause and fault. Disable independent host starts and alternate manual writers. Do not use HTTP telemetry to authorize writes.
- **Queued output.** The example's relay reads `host.relay.session.snapshot` on its own thread in `tick()`. Only the writer can issue or revoke an `OutputGrant`. Each confirmed start or resume gets a new queue and generation equal to the running snapshot's sequence. Bind each producer to its original grant for its whole lifetime. Never look up a replacement grant in a delayed callback. Each edge carries its generation and enqueue time. At execution the writer checks the active generation, age and bounds. `release()` detaches the queue before clearing holds. A late start or resume cannot grant itself access. The example illustrates one synthetic key edge type and adds no required engine methods.
- **Local coordinator.** Serialize grant changes, health checks and writes at the single writer. Invalidate all outstanding work on revocation, including queued pointer movement and buttons. Give release priority over a full queue. Reject expired work, stop on overflow or transport loss and never wait on the engine in `tick()` or `release()`. If using another process, bind generations to that host instance and expire the grant when relay supervision stops. Verify an independent stop path outside the writer thread.

## Python adapter contracts

### Capture source

`source()` takes no arguments and returns an object with synchronous `read()` and `close()`. The capture thread opens it on demand and shares the latest sample across viewers. The factory must support reopening. A session start needs fresh capture, so the operator opens the stream first.

**Adapter change in M3.** `read()` must return `server.capture.Sample(seq, at, pixels)`. Bare arrays fail closed. Preserve the original nonnegative integer acquisition sequence and host-monotonic time in seconds from the sole producer. Both must advance within a subscription, even when the scene is static. Return a nonempty read-only BGR array (`uint8`, height × width × 3). Copy before buffer reuse. A producer that owns its buffer can set `pixels.flags.writeable = False` and return `Sample(sequence, acquired_at, pixels)`. Never assign new timestamps or sequence numbers to a cached sample. Use bounded waits and raise on loss. Repeated, future, invalid or at least two-second-old samples fail capture. A blocked reader also loses freshness. The console cannot detect a producer fabricating metadata or measure upstream buffering.

An active session, including pause, retains the capture subscription when browser streams leave. With no active session the subscription closes after about two seconds without viewers. `close()` must detach promptly on idle, failure or shutdown. Stream loss alone does not revoke the controller. The stock browser requests release on video error or loss of focus. Loss of controller traffic triggers the deadman. Another viewer or a healthy capture timestamp cannot prove the operator is seeing live video. Keep an independent local subscription for any host consumer with a different lifetime.

For manual control the [browser protocol](PROTOCOL.md#control-relay) also checks progress on the stream bound to this controller. Check motion at the operator browser independently. A successful host write can still be buffered. Two dedicated encoding slots remain occupied through actual worker completion, including after disconnect. Treat a capture or encode shutdown timeout as unhealthy.

### HID sink

All methods including `open()` are required. The relay calls them synchronously from one thread. Return normally on success and raise on failure. The console does not inspect a Boolean return value. Set bounded driver timeouts for open, writes, ticks, release and close.

| Method | Contract |
| --- | --- |
| `open()` | Acquire exclusive ownership, verify readiness and send neutral reports. Clean up partial acquisition. |
| `key(name, down)` | Apply a mapped key name from [the device table](../server/devices.py) and a Boolean edge. |
| `button(index, down)` | Apply a Boolean edge for left 0, right 1 or middle 2. |
| `absolute(x, y)` | Position using normalized axes in [0, 1]. |
| `relative(dx, dy)`, `wheel(delta)` | Apply relative steps bounded to ±127 per axis or wheel steps bounded to ±10. |
| `tick()` | Service the transport while a controller is present. Bound any local output drain and keep deadlines independent of video and engine calls. |
| `release()` | Revoke queued output and clear all holds. Attempt both keyboard and mouse neutral reports even if one fails. Repeat safely even with zero manual holds. Propagate any failure. |
| `close()` | Close both links and release ownership, including after a partial open or a failed write. |

A failed sink disables control until host inspection and restart. The default controller silence deadline is 800 ms. An embedding host must validate the CLI's 250–2000 ms range itself. A relay tick delayed by at least 110 ms revokes control when the relay can run again. Verify the expected 40 ms heartbeat and independent 120 ms bridge watchdog separately. Browser heartbeats cannot substitute for a bridge watchdog.

Relay startup and request waits have a one-second limit. A one-second relay or capture join timeout raises a shutdown error. Treat this as unhealthy, isolate the bridge and investigate before restart. Python deadlines cannot interrupt a synchronous driver call, force a second link write past a blocked first one or ensure a hung engine has stopped. The host supervisor must revoke permissions independently of the blocked process.

### Session engine

Implement [`server.engine.SessionEngine`](../server/engine.py). Normal calls run serially on one worker per session. Emergency release runs on a separate thread and can overlap any call, including `status()`. All methods are synchronous.

| Method | Required result |
| --- | --- |
| `start() -> None`, `resume() -> None` | Return when running. Wait for the coordinator's running grant before producing output. |
| `pause() -> None` | Quiesce output and return paused. A later resume uses a fresh output grant. |
| `stop() -> None` | End the session, cancel pending work and return stopped. Takeover calls this same method. |
| `emergency_release() -> None` | Idempotently cancel all work, including blocked calls. Invalidate local output immediately. Return stopped. Never wait on a lock held by a blocked call. |
| `status() -> EngineStatus` | Return `EngineStatus(state, heartbeat)` for `running`, `paused` or `stopped`. The heartbeat is the capture host's `time.monotonic()` value in seconds at the last actual live response. |

After a verified stopped response, return the actual `server.engine.EngineStatus("stopped", last_response_at)` type. Startup and command confirmations need a live response dated at or after the check or command began. Never refresh a cached heartbeat on a status read. The worker checks status immediately after a command and polls about every 50 ms while running or paused. A transition or heartbeat age of 500 ms, a mismatched state, an invalid report or an exception triggers an interrupt. The release worker waits for the prior worker to exit and checks for a fresh stopped status. It may repeat emergency release if a late call changed the state. A 500 ms release timeout latches a fault even if completion arrives later. Python cannot safely kill a stuck adapter thread. Provide a separate local stop and a way to isolate the bridge.

## Transition and release sequence

A `session_ack` reports admission. Check the [session snapshot](PROTOCOL.md#session-control) for the resulting state with `pending: null`. The relay invokes the sink independently of the engine's own cancellation. `release_status` reports the host write separately. Only a successful write clears the relay's manual counters. A zero count says nothing about engine holds or physical delivery.

| Event | Host sequence |
| --- | --- |
| Manual enable | Require the current controller, stable idle or stopped state, fresh capture and a recent write to the selected stream. Wait for `manual_ack` before sending edges. |
| Manual video loss | Disarm and release on missing or two-second-old capture or selected stream progress. Keep the controller slot under normal deadlines. Check `manual.last_loss`, host release and motion before enabling again. STOP and emergency release always bypass the video gate. |
| Start | Check capture and sink, clear manual holds, publish `starting` and call `start()`. Grant engine output only after fresh `running` status. |
| Pause | Revoke output and release, call `pause()`, check `paused` status and release again. Keep manual input blocked. |
| Resume | Keep both sources blocked through `resume()`. Grant a fresh channel after confirmed `running`. |
| Manual takeover | Only a controller in stable `paused` can request `takeover`. Clear input, enter `stopping` and call `stop()`. Wait for fresh `stopped` status, worker exit and a successful final sink release. Publish `stopped`. The operator must explicitly enable manual input. |
| Normal stop | From running or paused, use the same stop and final release sequence. The browser asks for confirmation. Direct takeover while running is rejected. Use Stop or Emergency release first. |
| Emergency release | Cancel pending engine work and launch the interrupt separately. Revoke output and clear the sink immediately, even on retries or stale IDs. Repeat sink release on completion. STOP and Esc send `release_all` and interrupt active work without clearing a latched fault. |
| Fault | Reject manual input and new starts. Check the local cause and verify neutral input. A fresh emergency attempt can clear a session fault after confirmation. A failed sink requires restart. |
| Disconnect, lost authorization or deadline | Revoke controller ownership, interrupt the session and release the sink. A replacement controller receives no manual access during shutdown of the old run. |
| Host shutdown | Stop admission, interrupt and release, wait within the release deadline, then close the sink, sockets and capture. A timeout requires local intervention. Do not start another writer until the original owner is gone. |

## Handoff checklist

1. **Offline first.** Run the [server and Node suites](../VERIFICATION.md) and `python -B -m examples.local_host`. Exercise the local adapter against synthetic capture and a memory sink. Verify no serial or UVC access. If a bridge package is configured, run `python -B -m unittest -v server.tests.test_devices.Devices.test_v2_serial_framing` with in-memory ports. A skip leaves transport compatibility unverified.
2. **Check both directions.** Hold manual input, start, pause, resume, pause and take manual control. Assert clear holds at each boundary, rejected viewer commands and manual events, dropped late output and explicit manual re-enablement. Repeat with a pending stop, disconnect, stale capture, engine timeout, a failed link and duplicate emergency IDs. Test cleanup and restart with one writer.
3. **Prepare locally.** Validate device selection, permissions, exclusive locks, timeouts and adapter versions before enabling control. Keep secrets and configuration in private host storage. Monitor capture freshness, engine heartbeat, controller ownership, failed writes and release timeouts. Log only bounded event codes and timing. Exclude input payloads, display data, adapter exceptions and pairing material from logs and reports.
4. **Separately supervised device check.** Obtain authorization and have a local operator ready to physically isolate the bridge. Start with view-only capture. Check motion and one UVC owner. With the engine disabled, verify exclusive links, neutral startup, individual manual releases and the independent watchdog. Then check engine handoff, stop, emergency release, disconnect and shutdown on a safe setup. Verify neutral state independently at the source display seat and confirm all handles close. Stop at any discrepancy.
5. **Record the limits.** Fake and memory-port tests show ordering, cancellation and attempted reports. Neither a successful write, a browser acknowledgement nor empty relay counters prove physical delivery or neutral state. Keep the integration disabled if release or ownership remains uncertain.
