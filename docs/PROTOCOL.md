# Console protocol

All UI assets are local to the capture host. All routes use the same origin. The server checks the request host and requires an exact matching Origin for POST and WebSocket requests. Use a supervised, access-controlled HTTPS/WSS route for remote physical use. Reserve temporary public tunnels for short supervised fake demos.

## HTTP

| Request | Response |
| --- | --- |
| `GET /` | Pairing page before authentication, console after pairing |
| `GET /assets/app.js` and `GET /assets/style.css` | Public local assets |
| `GET /assets/keys.js`, `hud.js`, `diag.js`, `bridge.js` under the same prefix | Optional operator controls |
| `POST /api/pair` | JSON object containing only a string field named `code`. Success returns `{"ok":true}` and a session cookie |
| `GET /api/state` | Authenticated health, telemetry and session snapshot |
| `GET /stream.mjpg` | Authenticated multipart JPEG stream |
| `GET /ws` | Authenticated WebSocket upgrade |
| `POST /api/logout` | Authenticated empty JSON object. Invalidates the session and ends its sockets and streams |

The service accepts JSON bodies up to 1024 bytes. Pairing uses a case-insensitive comparison of ASCII code input. Five attempts per source are allowed in a rolling minute. The `oradjs` cookie has HttpOnly, SameSite Strict and path /, with Secure over HTTPS. Sessions expire after eight hours. Code rotation invalidates all sessions. A missing session returns 401, an origin rejection 403, a malformed request 400, an oversize body 413 and a rate or resource limit 429. Keep credentials out of URLs.

After origin and authentication checks, each request occupies one handler slot until completion or cancellation. This includes the entire lifetime of a stream or WebSocket. `limits.http_limit` defaults to 24 (range 2–256), including one slot reserved for authenticated logout. Allow room for both a socket and a stream per operator. General requests share a token bucket of 60 per second with burst 60 (`http_per_second`). Authenticated logout bypasses that bucket within the total slot limit. Excess requests receive 429 without queuing. Shutdown rejects new requests with 503. Existing control messages, including release, consume no new HTTP admission.

`limits.http_timeout` bounds POST handling and WebSocket upgrade in seconds, default 5 (greater than 0 and at most 30). An expired request can return 408 before response preparation. Set `--http-limit` and `--http-timeout` on the CLI or `http_limit` and `http_timeout` on `Console`. The separate limits of 12 WebSockets and six streams still apply. Enforce connection and per-identity limits at the trusted proxy.

State includes `ok`, `version`, `deadman_ms`, `limits`, `errors` and the following groups.

- `capture` reports width, height, measured fps, frame_age_ms and availability. Frame age can be null before a frame arrives.
- `stream` reports width, height, measured fps and quality for a matching session stream. Idle rates are zero.
- `controller` reports global active and available flags. The WebSocket role applies to each individual connection.
- `manual` reports the current controller's readiness to enable (`ready`), host grant (`armed`), `blocked_reason` and `last_loss`. A viewer can read these flags but cannot act on them. Block reasons are null, `no_controller`, `unavailable`, `session_active`, `capture_unavailable` or `view_unavailable`. A video interruption while armed keeps its reason in `last_loss` through recovery until a successful enable or controller loss.
- `connections` counts viewers and controllers. `held` counts keys and mouse_buttons.
- `modes` identifies capture (`synthetic`, `uvc` or `local`), manual HID (`off`, `fake`, `physical` or `local`) and engine (`fake` or `local`). `local` means a host-supplied adapter. The hello also includes these fields.
- `release_status` reports the latest sink release separately from the engine. Values are `unknown`, `pending`, `sent` and `failed`. The hello, state and controller session acknowledgements also include it. `sent` means the synchronous host write returned successfully. It does not imply that input remains neutral or that the engine stopped.
- `session` contains the capture host's session-control state, distinct from the browser's authentication cookie. See [session control](#session-control).

## Capture relay

The three video settings are optional whole decimal numbers. Width defaults to 1280 and is limited to 320–1920, rounded down to an even number. Height follows the source aspect and is even. Frame rate defaults to 20 and is limited to 1–25. JPEG quality defaults to 75 and is limited to 40–90. Duplicate or unknown query keys are rejected.

For manual control, open the socket first. Use the controller hello's `view_id` as the `view` query parameter on each stream request, including quality changes. This selector only associates stream progress with the current controller. The host requires its matching authenticated cookie. An invalid or mismatched selector returns 400. Streams without `view` can watch and supply host capture for sessions, but cannot satisfy the manual gate. Replacing the selected stream requires fresh progress and explicit re-enablement.

The MIME type is `multipart/x-mixed-replace; boundary=adjust`. Each part starts with `--adjust`, followed by Content-Type image/jpeg, Content-Length, a blank line and the JPEG bytes. Lines end with CRLF. A single capture thread keeps the latest frame. Up to six streams share two dedicated workers. At most two jobs can be submitted, including jobs whose callers disconnected. Other requests wait before choosing a frame. A worker returns its slot on completion. JPEG requests time out after three seconds and discard results at least one second old. Part writes time out after two seconds. An unavailable source can return 503 before streaming. Shutdown stops submissions and waits for capture and outstanding workers with a one-second deadline.

Active sessions retain capture through pause and stream changes. Otherwise capture stops after two seconds without viewers. Losing a stream alone does not revoke the controller slot. Check actual operator video separately.

Each [local capture source](HOST_INTEGRATION.md#capture-source) returns `server.capture.Sample` with a strictly increasing acquisition sequence, original monotonic timestamp and read-only BGR pixels. Only fresh samples advance the stream. Bare arrays, repeated sequence or time, and stale samples fail capture.

## Control relay

Use JSON text messages up to 8 KiB. Send `{"type":"hello","client":"adjust","version":1}` first. The server replies with a hello containing `ok`, `version`, `controller`, `deadman_ms` and `limits`. The first eligible hello wins control. Other sockets can watch and send timing messages. After a controller disconnects, a viewer must reconnect to claim the slot.

| Client type | Additional fields |
| --- | --- |
| `heartbeat` | `t` in client milliseconds, normally sent every 100 ms |
| `ping` | `t` in client milliseconds. The pong echoes it and includes `server_time_ms` |
| `enable_input` | No additional fields. Explicitly request a manual grant after checking live video |
| `key` | `action` of down or up, and a supported KeyboardEvent `code` |
| `mouse_move` | `mode` of abs with normalized `x` and `y` in 0–1, or rel with integer `dx` and `dy` clamped to ±127 |
| `mouse_button` | `button` of left, right or middle and Boolean `down`. Optional `x` and `y` must appear together and position the pointer before the edge |
| `wheel` | Integer `delta` from −10 to 10 |
| `release_all` | No additional fields. Interrupts an active session, clears held input and retains the controller slot |
| `session` | `command` and `id` as specified below |
| `key_sequence` | Optional host-paced manual keys, only if advertised on this socket |

The server emits `state` about twice per second with a per-socket controller flag, capture_fps, stream_fps, frame_age_ms, held_keys and held_buttons. A `released` message carries a reason. An `error` has a code and generic message. Read-only events cannot release another controller's input. Invalid commands can close the connection. Duplicate input edges are ignored. The cap is six simultaneous keys including modifiers.

Only a controller socket's `state` may include the optional boolean `view_ready`. It is true when capture is fresh and the stream selected by that socket's `view_id` is unrevoked and has completed a frame write less than two seconds ago. This applies even while running or paused. Older hosts omit it. Treat absence as unknown. The console uses false to block Start and Resume. The host still decides admission and manual input still requires its own grant. Version 1, hello, HTTP state and the session snapshot are unchanged.

The host measures acquisition age (`frame_age_ms`) and outgoing frame rate (`stream_fps`). Neither measures display delay at the operator. The console skips unchanged absolute pointer positions when no move is queued. Button edges still carry fresh positions in absolute mode.

**Manual client migration within version 1.** Update clients that previously sent edges immediately after hello. Each socket starts disarmed. Wait for a decoded image and a fresh `state` with `manual.ready`. Only after the operator chooses to enable, send `{"type":"enable_input"}` and wait for `manual_ack` with `ok: true` and `manual.armed: true`. On rejection inspect `reason`. A viewer receives `read_only`. Hello and state carry the same `manual` fields as HTTP. A missing grant rejects key, button, move and wheel events with `input_disabled` when otherwise ready.

The relay checks host acquisition age and time since the last successful write to the selected stream at enable, before each edge and on its independent control loop. Both must be under two seconds. Loss of either check while armed disarms first and requests neutral reports, even when the socket continues sending heartbeats. The controller keeps its slot unless a separate fault or revocation occurs. Inspect `release_status` for the write outcome. Recovery never restores the grant. Every release, including session start and STOP, disarms manual input. Neither a fresh stream nor an enable request is required for `release_all` or `emergency_release`. Host writes cannot prove browser rendering.

The control thread owns the sink and checks deadlines independently of HTTP and encoding. A disconnect, protocol error, logout, shutdown or expired session requests release. Controller silence for 800 ms by default revokes control before the release write. Held counters clear only after successful sink release. A blocked write cannot produce `released`. A failed write disables the sink. The `--deadman-ms` range is 250–2000. A delayed tick of at least 110 ms also revokes control once the relay can run again. The transport should use a 40 ms heartbeat and a 120 ms bridge watchdog. Verify the actual device separately.

## Optional host-paced manual keys

The client hello stays exactly `{"type":"hello","client":"adjust","version":1}`. An enhanced host adds top-level `features` to the authenticated state and its hello. Missing means no extensions. With manual HID off, the list is empty and there is no `sequence`. With a sink the host advertises the following members.

```json
{"features":["key_sequence"],"sequence":{"steps":32,"keys":4,"hold_min_ms":16,"hold_max_ms":250,"hold_default_ms":30,"gap_min_ms":16,"gap_max_ms":250,"gap_default_ms":16,"stagger_ms":8,"duration_ms":4000}}
```

Wait for the host hello on **each** socket before sending the new type. Only sockets using this extension receive its replies. Session IDs and snapshots are unchanged.

```json
{"type":"key_sequence","id":7,"steps":[["ControlLeft","AltLeft","Delete"]],"hold_ms":50}
{"type":"sequence_ack","id":7,"ok":true,"duration_ms":98}
{"type":"sequence_done","id":7,"ok":true,"steps_done":1}
```

Use an integer correlation ID from 1 through 2^53−1. It is echoed only. Supply 1–32 steps of 1–4 distinct supported key codes each. Optional integer hold and gap values are 16–250 ms, defaulting to 30 and 16. The sum of `hold_ms + gap_ms + 16 × (keys − 1)` over steps must be at most 4000 ms. Invalid shapes, extra members and bad bounds cause a protocol error. An unknown code gives `unsupported_key`.

Only the controller in stable idle or stopped can send a sequence. Viewers get `read_only`, and other session states give `session_active`. Wait for the same successful `manual_ack` required for individual keys. The host checks fresh acquisition, progress on this controller's selected stream and the current grant before admission. Failures use the ordinary manual `error` codes `capture_unavailable`, `view_unavailable` and `input_disabled`. A running sequence or an undelivered result gives a negative `sequence_ack` with reason `busy`. Existing manual holds give `input_held`.

On acceptance the relay presses in order and releases in reverse, staggering edges by at least 8 ms. The hold precedes the first up edge and the gap follows the last, including the final step. The relay never catches up by shortening a delay. Edges do not renew the deadman.

The relay rechecks video before every scheduled edge, including the first. Video loss or stream replacement disarms input, requests release and aborts with reason `capture_unavailable` or `view_unavailable`. Pointer motion is discarded during execution. A manual key, mouse button or wheel aborts with reason `input`, clears holds and discards the triggering event. Other releases, including accepted start and emergency, abort with reason `released`. A negative `sequence_done` counts fully completed steps. Accept either order relative to `released`. A sink failure closes control through the existing fault path. Continue heartbeats and close the socket on a missing result after `2 × duration_ms + 2000` ms. Never retry or resume a sequence.

## Session control

Use the same authenticated, same-origin `/ws` connection after hello. Only its current controller can issue a session command. Viewers receive state and a `read_only` rejection for commands, including emergency release. No HTTP endpoint changes the engine state directly.

Example request and acknowledgement, one text message each

```json
{"type":"session","command":"start","id":1}
```

```json
{"type":"session_ack","command":"start","id":1,"ok":true,"reason":null,"at_ms":1000,"seq":1,"session":{"state":"starting","pending":"start","last_error":null,"seq":1,"updated_ms":1000}}
```

- Send increasing positive integer IDs below 2^53 per controller connection. Gaps are allowed. The host caches the latest decision, including rejection. Retrying the latest ID and command replays that decision with a fresh snapshot. Reusing the ID for another command returns `id_conflict`. Older IDs return `out_of_order`. Reconnect with a new counter and inspect state before issuing new commands. Never replay a disconnected socket's work.
- **Emergency release always takes priority** for a valid controller message, even with an old or conflicting ID. It never lowers the counter or replaces a different cached command with the same ID. Each retry requests sink release again, including newly held manual input. An emergency acknowledgement with `joined: true` shares an outstanding interrupt. A retry from fault can start a new attempt once the previous interrupt settles. A new attempt with the latest matching ID refreshes its cached decision.
- `ok` means the host accepted the command. Wait for the corresponding stable state with `pending: null` to confirm completion. The acknowledgement's `seq` and `at_ms` describe the decision. Its `session` may already be newer. An ordinary rejection has `ok: false` and a reason, and leaves state unchanged. Unknown commands, invalid IDs, missing, duplicate or extra fields are protocol errors and can disconnect the sender.
- The same `session` object appears in `GET /api/state`, `hello`, `state` and `session_ack`. Its `seq` begins at zero on host startup and increments for each published change. `updated_ms` and `at_ms` use Unix milliseconds. A socket receives the latest snapshot on a sequence change and with normal telemetry. Fast transitions can be coalesced. `last_error` is null or a fixed fault code. Raw adapter messages stay private.

| Command | Required state | In progress | Success |
| --- | --- | --- | --- |
| `start` | `idle` or `stopped` | `starting` | `running` |
| `pause` | `running` | `running` with pending pause | `paused` |
| `resume` | `paused` | `paused` with pending resume | `running` |
| `stop` | `running` or `paused` | `stopping` | `stopped` |
| `takeover` | `paused` only | `stopping` with pending takeover | `stopped` |
| `emergency_release` | Any, including `fault` and pending transitions | `stopping` | `stopped` |

`{"type":"session","command":"takeover","id":4}` uses the existing version 1 envelope and ordering rules. Its `session_ack` echoes `command: "takeover"` and the ID. The host ends the paused session with the adapter's ordinary `stop()`. It requires a fresh stopped report, worker exit and a successful final sink release before publishing `stopped`. The operator must explicitly enable input again. No role changes. A direct takeover from stable `running` returns `takeover_requires_pause`. Use Stop or Emergency release first. A viewer receives `read_only`.

Only emergency release among session commands can interrupt a pending command. Other invalid transitions return `invalid_transition`. Start requires an open control sink and a captured frame younger than two seconds. Capture runs on demand, so open the stream first. Missing, failed or stale capture rejects start with `capture_unavailable`. With no sink the connection is read-only. A failed neutral report disables the sink before the engine can start.

The relay clears manual holds before start, and requests sink release at both admission and completion of pause, stop and takeover. Only stable `idle` and `stopped` permit manual enablement. Elsewhere manual edges return an `error` with code `session_active` and have no effect. The panel's Stop requests a normal engine stop after confirmation. Emergency release requests an immediate interrupt. The existing STOP button and Esc send `release_all` without confirmation and interrupt an active run. Repeating `release_all` requests fresh neutral reports without transferring the slot or clearing a latched fault. Its `released` acknowledgement covers host input release. Inspect `session.state` separately for engine completion. Browser messages and held counts cannot verify physical neutral state.

Controller loss, silence, delayed ticks, authentication loss, protocol failure and server shutdown interrupt the run and release input. Capture loss, an engine failure or a sink fault also stops the run and latches `fault`. Possible codes are `capture_unavailable`, `engine_exit`, `engine_fault`, `engine_timeout`, `release_failed`, `release_timeout` and `hid_fault`. After local inspection, a confirmed `emergency_release` can clear a session fault. A disabled sink requires a host restart.

## Session-engine interface

`Console(sink, source, deadman_ms, engine=...)` accepts a trusted local implementation of `server.engine.SessionEngine`. The CLI and default constructor use `FakeEngine`, which produces no engine input. A real engine requires a separate [capture host application and coordinator](HOST_INTEGRATION.md). The browser cannot select an adapter or supply local configuration. With a sink, startup requires `open()`, a fresh stopped status and successful sink release. Use `server.engine.EngineStatus` with heartbeat times from actual responses at or after the check or command began.

The adapter implements synchronous `start()`, `pause()`, `resume()`, `stop()`, `emergency_release()` and `status()`. A normal command returns after reaching the requested state. Status returns `EngineStatus(state, heartbeat)` with a host-monotonic timestamp in seconds for the last live response. A worker polls every 50 ms, including while paused. Unexpected state, exit, exceptions, a heartbeat age of 500 ms or a transition lasting 500 ms trigger an interrupt. The independent control relay continues HID ticks and checks deadlines.

An interrupt calls the idempotent `emergency_release()` separately so it can cancel a blocked command or status read. The adapter must support this concurrency, terminate outstanding work and report a fresh stopped state. The relay attempts full HID release immediately and requires the old worker to finish before restoring manual control. If confirmation stalls for 500 ms, the session remains in fault even after late completion. Python cannot forcibly stop arbitrary blocked adapter code. Keep adapter calls bounded and provide independent local supervision. No engine receives the HID sink or accesses it directly.

## Physical bridge interface

`HID_V2_SRC` is the parent directory of the Python package named by `HID_V2_PACKAGE`, which defaults to `hid_bridge`. The adapter imports its `hid_v2.py` only when explicitly configured. This executes trusted local Python code. An absent adapter prevents physical mode startup. Fake mode and capture-only mode do not import it.

- The module must implement `KeyboardHidTransport` and `MouseHidTransport`. Each accepts a port and a `serial_factory` keyword, supports context management, and provides `tick()` and idempotent `release_all()`. The bridge attempts both releases even when the first raises. The transport uses 921600 baud, 8N1 and a bounded write timeout.
- Keyboard input uses `key_down(name)` and `key_up(name)`. The adapter uses `_change(KeyBinding(usage=...), down)` for distinct keypad usages. This internal hook requires a compatible implementation. The key-name mapping lives in `server/devices.py`.
- Mouse input uses `move_absolute(x,y)`, `move(dx,dy)`, `button(index,down)` and `wheel(delta)`. Button indices are left 0, right 1 and middle 2. The transport coalesces movement and flushes it before button edges.
- The optional in-memory compatibility test also expects `resolve_key` and the package's `protocol` module with `decode_frame_v2` and `KindV2`. It checks encoded keyboard, relative, absolute and release reports without opening real serial devices.
