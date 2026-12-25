# Architecture specification v3 — operator conveniences and desktop operator app on the M3 capture host

> **Post-merge alignment.** Merge `157a412` incorporated the capture host at `0d1121b`.
> Manual input, special keys and typing require explicit host enablement, fresh capture and fresh video on the controller's stream.
> These rules supersede the paused-input examples below. Video loss cancels typing and requires a new grant after recovery.

Status: design only. This document changes no behavior. It is aligned to `main` at commit `a721010`, which contains M1 (manual console), M2 (session control) and M3 (manual takeover, host release reporting). It replaces revisions 1 and 2 of this specification, which were written on a branch that was never merged.

Companion documents: [OPENSOURCE_RESEARCH.md](OPENSOURCE_RESEARCH.md) (why these patterns), [DESIGN_REVIEW.md](DESIGN_REVIEW.md) (historical review of revision 1), and the contracts already on `main`: [PROTOCOL.md](PROTOCOL.md), [HOST_INTEGRATION.md](HOST_INTEGRATION.md), [CAPTURE_HOST_HANDOFF.md](CAPTURE_HOST_HANDOFF.md).

**MUST**, **MUST NOT** and **SHOULD** are normative. **Measured** means run for this document on Windows 11 with CPython 3.13.17 and Node 24.23.0 against unmodified `a721010`. **Reasoned** means derived from reading the code and not run. Nothing was measured on Linux, on physical devices, or in Chromium.

## 1. Scope

### 1.1 Topology and the fixed boundary

| Seat | Runs | Connections |
| --- | --- | --- |
| Source display seat | **Nothing from this project. No software, file, agent, driver or service.** | Display output into a capture device. USB keyboard and mouse input from a physical HID bridge. |
| Capture host | The console service, the session engine adapter, the capture device and the HID bridge | Loopback HTTP service. Optional tunnel or local HTTPS proxy. |
| Operator laptop | A Chromium browser, or the desktop operator app in `desktop/` | HTTPS or loopback HTTP to the capture host |

**S-0.** Nothing in this specification installs, copies or runs anything on the source display seat, and nothing may be added later that does. Every feature below acts through the two existing physical paths only.

### 1.2 What version 3 adds

1. Three additive hardening changes on the server: a non-blocking log writer, an explicit reverse-proxy mode, and a parent-death lifeline (§3.1–§3.3).
2. One additive wire primitive: a host-paced `key_sequence`, advertised by the host and optional for every client (§3.4).
3. A convenience layer in the web console on top of the unchanged M3 interface (§4).
4. A hardened Electron desktop operator app that loads the capture host's own console (§5).
5. A test plan that proves the existing suite is untouched and still passes (§6), and handoff notes for the capture-host session (§7).

Items 1 and 3 cover parts of roadmap M5 ("review proxy trust") and M6 (reconnect experience, stream presets, metrics, troubleshooting). They do not mark either milestone as done.

Version 3 does **not** change the session state machine, the engine contract, capture, the HID sinks, any existing wire message, any existing HTTP route, or any existing test. It adds no video transport, no persistence on the capture host, and no way to load a real session engine from the command line.

### 1.3 What changed between the earlier revision 2 and `a721010`, and how version 3 resolves it

Revision 2 designed its own session stack before M2 and M3 existed. `main` then implemented the same goals differently. **Wherever the two differ, `main` wins and the revision 2 design is dropped.** Only the parts of revision 2 that `main` does not have are kept, and they are reshaped to fit.

| Topic | Revision 2 (dropped unless noted) | `a721010` | Version 3 |
| --- | --- | --- | --- |
| Session code | `server/session/` package with a manager task, lanes and ports | `server/session.py` and `server/engine.py`; transitions run on the relay thread | Uses `main` unchanged |
| Session command | `session_command` with a string `command_id`; `session_state` broadcast | `session` with a positive integer `id`; `session_ack`; snapshot carried in `hello`, `state` and `/api/state` | Uses `main` unchanged |
| Session snapshot | Extra members such as `input_authority`, `allowed`, `start_blockers` | Exactly `state`, `pending`, `last_error`, `seq`, `updated_ms` | Unchanged; nothing is added inside it |
| Engine output | Epoch-stamped lease, `InputPort`, engine lane, conditional arming | The engine owns its output behind the adapter; the console releases at each boundary; `examples/local_host.py` shows a grant-based coordinator | Uses `main` unchanged |
| Capability discovery | Client `hello` lists `features`; host answers with the intersection | Client `hello` is exactly `client` and `version`; any other member is a protocol error (measured, §7.2 H-8) | Host-advertised only: `features` in `/api/state` and in the host's `hello` (§2.5) |
| Release during a session | `release_all` refused with `input_locked`; double Esc for emergency | `release_all` interrupts the session and answers `released` | Uses `main` unchanged |
| Loss of the supervisor | Separate `supervision_ms` of 1500 ms during a session | One `deadman_ms` (800 ms) for manual input and sessions | Uses `main`; noted as discussion item D2 |
| Start precondition | `no_live_view`: the controller's own stream must be live | `capture_ready()` only | Uses `main`; noted as discussion item D1 with a measurement |
| Manual takeover | Implicit authority change | `takeover`, only from stable `paused` | Uses `main` unchanged |
| Emergency acknowledgement | `status`, `release`, `duplicate` | `ok`, `reason`, `joined`, `release_status`, `session` | Uses `main`; the app's confirmation rule is rewritten for it (§5.6) |
| Host summary | `host` capability object, `transports` list | `modes` and `release_status` | Uses `main`; adds only `features` and `sequence` at top level |
| Command line | `--fake-engine`, `--no-engine`, `--supervision-ms`, `--public-host`, `--lifeline-stdin` | Always the fake engine | Adds only `--public-host` and `--lifeline-stdin` |
| Panel wording | "End session" instead of "Stop" | "Stop" with "Confirm stop" | Uses `main` unchanged |
| Log writer | `server/logs.py` | Synchronous stream handler | **Kept**: added, with identical lines (§3.1) |
| Key sequences | Negotiated feature | Absent | **Kept**: additive, host-advertised (§3.4) |
| Console conveniences, desktop app | Specified against the revision 2 protocol | Absent | **Kept**: re-specified against the M3 protocol and interface (§4, §5) |

## 2. Preservation contract

Everything in §2.1–§2.4 is frozen. An implementation of this specification that changes any of it is wrong, even if all tests pass.

### 2.1 Python contracts

| Contract | Frozen form |
| --- | --- |
| Console constructor | `Console(sink, source=Synthetic, deadman_ms=800, *, engine=None)` — signature unchanged, no new parameter |
| Console attributes | `app`, `auth`, `public_host`, `capture`, `relay`, `modes`, `sockets`, `streams`, `errors`, `closing`; methods `start(app)`, `shutdown(app)`, `rotate()`, `disconnect(token=None)`, `summary(token)` |
| Capture | `Sample(seq, at, pixels)`; `Capture(factory)` with `viewers`, `latest`, `failed`, `idle`, `lock`, `thread`, `factory`, `join`, `leave`, `ready`, `jpeg`, `start`, `stop`, `keep_alive`, `stats` |
| Engine | `SessionEngine` protocol (`start`, `pause`, `resume`, `stop`, `emergency_release`, `status`), `EngineStatus(state, heartbeat)`, `FakeEngine`, `EngineRun`, `TIMEOUT` |
| Session | `Session(engine, capture_ready, release)`, `TRANSITIONS`, `COMMANDS`, `snapshot`, `manual_allowed`, `request`, `tick`, `interrupt_and_release`, `verify_stopped`, `shutdown` |
| Relay | `Relay(sink, deadman_ms=800, *, engine=None, capture_ready=...)` stays callable as `Relay(sink)` and `Relay(None)`; `start`, `stop`, `call`; `sink`, `deadman_ms` (read on every iteration, tests change it while running), `owner`, `held`, `release_status`, `failed`, `keys`, `buttons`, `session`, `_thread`; `Peer()` with `revoked`, `release_status`, `last_ack` |
| Relay behavior | The relay thread is the only caller of the sink. Sink methods are looked up on every call (tests patch `sink.tick`, `sink.release`, `sink.button` while running). Internal command tuples keep their shapes: `("hello",)`, `("heartbeat", t)`, `("ping", t)`, `("release_all",)`, `("detach",)`, `("session", command, id)`, `("key", name, down)`, `("button", index, down, point)`, `("absolute", x, y)`, `("relative", dx, dy)`, `("wheel", delta)` |
| Files not edited at all | `server/session.py`, `server/engine.py`, `server/capture.py`, `server/devices.py`, `examples/local_host.py`, `web/pair.html`, every file in `server/tests/`, and `tests_browser/audit.py`, `logic.test.cjs`, `mock_host.py`, `run.sh` |
| Command line | Every existing flag, default, error message and exit code. `arguments([])` still yields host `127.0.0.1`, port `8788`, HID `fake`, no UVC. The lock file keeps exactly `pid`, `host`, `port`, `tunnel`, `capture`, `hid`. `run/connection.txt` keeps its two lines. |
| Logs | Every existing event name, and the line format `{"level":"<LEVEL>","event":"<event>"}` with exactly those two members. Standard output stays empty when it is not a terminal. |

### 2.2 Wire contracts

Client to host, unchanged: `hello` (exactly `{"type":"hello","client":"adjust","version":1}`), `heartbeat`, `ping`, `release_all`, `session` (`command` one of `start`, `pause`, `resume`, `stop`, `takeover`, `emergency_release`; `id` a positive integer below 2^53), `key`, `mouse_button`, `mouse_move`, `wheel`. Strict parsing stays: an unknown type or an unexpected member is a protocol error that releases input and closes the socket.

Host to client, unchanged: `hello` (`version`, `ok`, `controller`, `modes`, `release_status`, `limits`, `deadman_ms`, `session`), `state` (`controller`, `release_status`, `session`, `capture_fps`, `frame_age_ms`, `stream_fps`, `held_keys`, `held_buttons`), `session_ack`, `pong`, `released`, `error`.

Behavior that clients rely on and that stays exactly as it is:

| Rule | Value on `a721010` |
| --- | --- |
| Session states | `idle`, `starting`, `running`, `paused`, `stopping`, `stopped`, `fault` |
| Manual input | Accepted only in stable `idle` or `stopped` with no pending command; otherwise `error` with code `session_active` |
| `takeover` | Only from stable `paused`; `takeover_requires_pause` while `running`; otherwise `invalid_transition` |
| `release_all` | Always releases. During a session it also interrupts the session. Answered with `released`, reason `manual` |
| `emergency_release` | Always admitted for the controller, whatever is pending and whatever `id` came before. Acknowledged at once with `ok: true`; the session then passes through `stopping` to `stopped` or `fault` |
| `release_status` | `unknown`, `pending`, `sent`, `failed`. Once `failed`, it stays `failed` until the process restarts |
| Viewer commands | `session` gets `session_ack` with `ok: false`, reason `read_only` (this acknowledgement has no `release_status` member). Any other input gets `error` with code `read_only` |
| Command identifiers | Must increase on one socket; a new socket starts again. Repeating the last `id` with the same command returns the stored acknowledgement |
| HTTP | Routes `/`, `/assets/app.js`, `/assets/style.css`, `/api/pair`, `/api/logout`, `/api/state`, `/stream.mjpg`, `/ws`; every status code, header and limit; the `oradjs` cookie and its attributes |
| `/api/state` | Existing members keep their names, types and meaning. `session` has exactly five members, `modes` exactly `capture`, `manual`, `engine`, and `held` exactly `keys`, `mouse_buttons` |

### 2.3 Web contracts

| Contract | Frozen form |
| --- | --- |
| Element identifiers | Every `id` in `web/index.html` on `a721010` keeps its element type, role and position relative to its siblings |
| Session controls | `.session-controls` contains exactly the six existing buttons. No new control is placed inside it |
| Visible texts used by tests and by the app | `Controller`, `Read-only`, `Offline`; `Stop` and `Confirm stop`; `Start accepted.`, `Start rejected`, `Manual takeover accepted.`, `Emergency release accepted`; `Input paused`; `Last host release sent`; `Host sent release`; `Capture <c> · Manual <m> · Engine <e>` in `#host-modes`; `data-state` on `#session-state` |
| Script exports | `web/app.js` under Node exports exactly `presets`, `retryDelay`, `framePoint`, `wheelNotches`, `browserShortcut`, `inputPolicy`, `releaseLabel`, with unchanged behavior |
| Presets | `low`, `medium`, `high` keep their values, `medium` stays the default, and the stream address stays `/stream.mjpg?width=<w>&fps=<f>&quality=<q>` in that order. Every preset has an even positive width, 1–25 fps and quality 40–90 |
| First message | The first frame on every socket is the unchanged client `hello` |
| Viewer traffic | A read-only page sends only `hello`, `heartbeat` and `ping` |
| Storage and addresses | The page writes no cookie, `localStorage`, `sessionStorage` or other browser storage. Every request goes to the page's own origin or is a `data:` address. No address carries a fragment, and only `/stream.mjpg` carries a query |
| Layout | No horizontal overflow at widths of 320, 390, 1024 and 1280 pixels |
| Focus rules | Esc, the header STOP, window blur, a hidden page and page unload release input exactly as today. After any of them, only a deliberate operator gesture enables input again |

### 2.4 Files that change, and how

Only additive edits are allowed in these existing files. "Additive" means: existing lines keep their behavior; new branches are reached only by new inputs.

| File | Additive change |
| --- | --- |
| `server/__main__.py` | Flags `--public-host`, `--lifeline-stdin`; `configure_logs()` installs the new handler |
| `server/app.py` | Asset route accepts four more file names; `features` and `sequence` in `summary()` and in the host `hello`; `proxy` attribute; two new replies in `conversation()` |
| `server/auth.py` | Optional `proxy=False` argument on `Pairing.limited` and `Pairing.pair` |
| `server/protocol.py` | One new accepted message type |
| `server/relay.py` | Optional `clock` argument, one loop iteration as a method, sequence handling, one new `Peer` field |
| `web/app.js` | Two more presets, the `ConsoleCore` object, sequence replies, deferred loading of the new scripts |
| `web/index.html`, `web/style.css` | New hidden containers and two `<option>` elements; new rules |

New files: `server/logs.py`, `server/sequence.py`, `server/tests/test_logs.py`, `server/tests/test_key_sequence.py`, `server/tests/test_proxy_lifeline.py`, `server/tests/browser_extras.py`, `scripts/test_browser_extras.sh`, `web/keys.js`, `web/hud.js`, `web/diag.js`, `web/bridge.js`, `tests_browser/extras.test.cjs`, and everything under `desktop/`.

### 2.5 Extension rules

These rules are how version 3 stays additive. Later work SHOULD follow them too.

- **E-1 Host-advertised features.** A host announces optional capabilities in a top-level `features` array of strings, in `/api/state` and in its `hello`. The client `hello` never changes. A host without the member has no optional features.
- **E-2 Ask before sending.** A client MUST NOT send a new message type unless the `hello` it received on that socket lists the feature. A client that never sends new types is served exactly as on `a721010`.
- **E-3 No unsolicited new types.** A host sends a new message type only on a socket that used the feature. A client written for `a721010` therefore never receives one.
- **E-4 New data at top level.** New members go at the top level of `/api/state` and `hello`. Nothing is added inside `session`, `modes`, `held`, `controller`, `stream`, `capture`, `connections` or `limits`.
- **E-5 Log tokens.** New log events are fixed lowercase tokens with no data.
- **E-6 Nothing stored in the page.** Preferences live in the desktop app's profile or last for one page load.

### 2.6 Status of the design-review findings on `a721010`

The review audited revision 1 before M2 and M3 existed. This table is the current status of every finding.

| Finding | Status on `a721010` | Version 3 |
| --- | --- | --- |
| B1 engine code shares the interpreter with the relay | **Still applies** (reasoned). An adapter that computes in-process delays relay iterations | No change. Recommendation R1 in §7.3 |
| B2 `InputPort` can block the relay | Not applicable. `main` has no engine input port; adapter calls run on an `EngineRun` worker thread | — |
| B3 arming can undo a cut | Resolved differently. The engine holds no console lease; an interrupt cancels the run and joins its thread before state is published | — |
| B4 commands starve heartbeats | Resolved. Commands return at once; completion arrives in `state` | — |
| B5 emergency can wedge or mis-confirm | Resolved. Emergency ignores identifier conflicts, a retry releases again, and `release_status` is reported separately | The app's confirmation rule uses both (§5.6) |
| B6 "released" while the engine holds input | Resolved differently. `release_all` interrupts the session | — |
| B7 3000 ms supervision limit | Not applicable. One 800 ms deadman covers sessions | Sequence edges never renew the deadman (K-2). Single or dual limit is discussion item D2 |
| B8 a blocked log stream freezes control | **Still applies, measured** (§7.2 H-1) | **Fixed now**, additively (§3.1) |
| B9 a session can start with nobody watching | **Still applies, measured** (§7.2 H-5) | No change; a server-side check would alter M3 admission. Discussion item D1 |
| B10a `CF-Connecting-IP` gating | Applies to the proxy design | **Fixed now**: ignored only in proxy mode; default and tunnel behavior untouched (§3.2) |
| B10b–f | Not applicable; they concern revision 1 text | — |
| I1 sequence timing on Windows | Applies to `key_sequence` | **Applied** (§3.4): duration rule, minimum delays, client timeout |
| I2 pointer movement aborts a combo | Applies to `key_sequence` | **Applied**: pointer movement is dropped, not an abort |
| I3 state ordering | Resolved. Each connection sends its own `state`; clients ignore lower `seq` | — |
| I4 overlapping adapter calls | Resolved. One `EngineRun` worker serializes them | — |
| I5 event table not total | Not applicable | — |
| I6 shared pairing bucket locks out the local operator | Applies to proxy mode; a related case exists in tunnel mode today (measured, §7.2 H-2) | **Fixed now** for proxy mode (§3.2). Tunnel mode unchanged; discussion item D5 |
| I7 `--lifeline-stdin` crash at exit | Applies to the new flag | **Fixed now**: descriptor read only (§3.3) |
| I8 internal names that tests need | Applies; the list for `a721010` is §2.1 | **Applied** |
| I9 relay timing testable without real time | Applies | **Applied**: clock and iteration seam (§3.5) |
| I10 Electron setup, self-check, request channels, demo code, tunnel profiles | Applies to `desktop/` | **Applied** (§5.1, §5.3, §5.4, §5.9) |
| I11 misleading emergency button | Applies | **Applied** (§5.6) |
| I12 screen lock | Applies | **Applied**: default `lock_action` is `pause` (§5.7) |
| I13 demo launcher environment | Applies | **Applied** (§5.9) |
| I14 page details | Naming point is moot (labels on `main` stay). Shared global scope applies | **Applied**: one namespace object per new file (§4.1) |
| I15 scope | Applied: no transport abstraction, no fallback combo path, no engine text on the wire | — |
| I16 documentation and runners | Partly applies | New suites get their own documented commands (§6) |
| Q-A viewer emergency release | Decided on `main` for now: viewers get `read_only`, and `test_auth_viewers_and_broadcast` asserts it | Followed as is; confirmation asked in D3 |
| Q-B supervision limit | Superseded by the single deadman | D2 |
| Q-C engine connection | Decided on `main`: adapter injected by a trusted host application | — |
| Q-D controller's view lost during a session | Open | D1 |
| Q-E ship the app with M2 | Moot; M2 and M3 are on `main` | — |
| Q-F license | **Still open** | Must be decided before any app build is distributed (§7.3) |

## 3. Server additions

### 3.1 Non-blocking log writer — `server/logs.py`

**Problem (measured on `a721010`, §7.2 H-1).** Log lines are written synchronously by whichever thread logs. When the reader of standard error stops, the relay thread blocks inside its log call, control fails closed, and the next logged HTTP event blocks the event loop.

**Contract.**

1. `configure_logs()` keeps its name, its effect on logger levels and propagation, and its line format. It installs `logs.Handler` instead of `logging.StreamHandler`.
2. `Handler.emit` formats the record in the calling thread and calls `put_nowait` on a queue of 1024 lines. It never blocks, never raises and never writes. When the queue is full the line is discarded and a counter is incremented.
3. One daemon thread named `log-writer` takes lines from the queue and writes them with **`os.write(2, data)`**, looping on partial writes. It MUST NOT use `sys.stderr` or any buffered stream. Measured: a daemon thread blocked in `sys.stderr.write` on a full pipe prevents interpreter exit (no exit after 6 s); the same thread blocked in `os.write` lets the process exit with code 0.
4. After discarding lines, the writer emits exactly one `{"level":"WARNING","event":"log_dropped"}` line before the next line it writes.
5. A write error (closed or invalid descriptor) stops the writer for good. Later lines are discarded silently.
6. `Handler.drain(timeout=1.0)` stops the writer after the queue is empty or the timeout passes. It is registered with `atexit`. Lines logged before exit, such as `stopped` and `failed_<Type>`, therefore still appear when standard error is being read.
7. Order of lines is the order of `emit` calls. Each line is written with one `os.write` call when the descriptor accepts it.

Nothing else changes: same events, same two members per line, same destination.

### 3.2 Reverse-proxy mode — `--public-host`

For a capture host reached through a local HTTPS front (an overlay network's serve feature, or a TLS reverse proxy on the capture host). The service still binds to loopback only.

**Command line.** `--public-host NAME`, Linux only, action `start` only, mutually exclusive with `--tunnel`. `NAME` is lowercased and MUST satisfy all of:

- at most 253 characters and at least two labels separated by dots;
- every label matches `[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?`;
- the last label contains at least one letter and does not match `0x[0-9a-f]+`.

This rejects every numeric address form (`10.0.0.5`, `127.1`, `0x7f.1`, bracketed IPv6), single-label names such as `localhost`, ports, schemes and paths. The proxy MUST listen on port 443, because the service compares the `Host` header with `NAME` exactly. On a rejected value the parser exits with its usual error status.

**Effect.** `console.public_host = NAME` and the new attribute `console.proxy = True` are set before the connection file is written. The connection file shows `https://NAME`. The lock file is unchanged.

**Trust rules.**

| Rule | Behavior |
| --- | --- |
| Forwarded HTTPS | Unchanged `secure()`: trusted only when the peer is loopback **and** the request has exactly one `X-Forwarded-Proto` header with the value `https`. Two values, or any other value, make the request insecure, and a request for `NAME` that is not secure is refused with 403 |
| Origin | Unchanged `authorized_origin()`: `https://NAME` for `/ws` and for every non-GET request |
| Pairing rate limit | `Pairing.limited(request, public_host, proxy=False)` and `Pairing.pair(request, public_host, proxy=False)`. When `proxy` is true and the request is for `NAME` from a loopback peer, the source key is the constant `proxy`. `CF-Connecting-IP`, `X-Forwarded-For`, `Forwarded` and `X-Real-IP` are never read in proxy mode |
| Direct loopback requests | Keep their own source key, so attempts through the proxy cannot lock out the operator at the capture host (I6) |
| Default and tunnel mode | `proxy` is false and the code path is the one on `a721010`, including `CF-Connecting-IP` handling (B10a). `test_tunnel_origin_and_source_limits` and `test_lockout` pass unmodified |

Consequence: everyone behind the proxy shares five pairing attempts per minute. That is intended; the proxy is one trust boundary, and the code is twelve characters from a 32-symbol alphabet.

**What the proxy operator must configure** (documented in `SECURITY.md` when implemented): connect to the service over loopback; **set**, not append, `X-Forwarded-Proto: https`; pass `Host` unchanged; pass WebSocket upgrades; do not buffer or cache `/stream.mjpg`; do not serve the name over plain HTTP. A proxy that appends lets a client-supplied header create two values, and the service then fails closed.

### 3.3 Parent-death lifeline — `--lifeline-stdin`

For a local demo host started by the desktop app. Allowed on every platform with action `start`.

1. With the flag, a daemon thread named `lifeline` runs `while os.read(0, 1): pass`, treats `OSError` like end of input, and then calls `loop.call_soon_threadsafe(stopped.set)`. A closed event loop at that point is ignored. The process then stops through the same path as SIGTERM.
2. The thread MUST read the descriptor with `os.read`. It MUST NOT touch `sys.stdin`: a daemon thread blocked in `sys.stdin` crashes the interpreter at exit on Windows (measured in the review: exit code 3221225477 and a plain-text fatal error that breaks the log format).
3. Bytes read are discarded. Standard input never carries commands.
4. Without the flag, standard input is never read.

### 3.4 Host-paced key sequences — `key_sequence`

A key combination or a short run of typed characters whose timing is decided on the capture host, not on the network path. It is manual input: the same authority, the same states and the same release rules as a key typed by the controller.

#### 3.4.1 Advertisement

A host that implements this section and has a HID sink adds two top-level members to `/api/state` and to its `hello`:

```json
"features": ["key_sequence"],
"sequence": {"steps": 32, "keys": 4,
             "hold_min_ms": 16, "hold_max_ms": 250, "hold_default_ms": 30,
             "gap_min_ms": 16, "gap_max_ms": 250, "gap_default_ms": 16,
             "stagger_ms": 8, "duration_ms": 4000}
```

With no sink (`manual` mode `off`) the host sends `"features": []` and no `sequence` member. `Console.features` holds the list. A host on `a721010` sends neither member; clients treat that as an empty list.

#### 3.4.2 Message

```json
{"type": "key_sequence", "id": 7,
 "steps": [["ControlLeft", "AltLeft", "Delete"]],
 "hold_ms": 50, "gap_ms": 16}
```

Validated in `parse()`. Any violation is a protocol error with code `invalid`, except an unknown key code, which is `unsupported_key` as for `key`.

| Member | Rule |
| --- | --- |
| Members | `id` and `steps` required; `hold_ms` and `gap_ms` optional; nothing else |
| `id` | Integer (not boolean), 0 < `id` < 2^53. A correlation value only; it is echoed, not ordered |
| `steps` | Array of 1–32 steps. Each step is an array of 1–4 key codes from the existing key table, with no key repeated inside a step |
| `hold_ms`, `gap_ms` | Integers from 16 to 250. Defaults 30 and 16 |
| Duration | `duration_ms = Σ over steps of (hold_ms + gap_ms + 16 × (keys in step − 1))` MUST be at most 4000 |

`parse()` returns `("key_sequence", id, steps, hold_ms, gap_ms)` with key codes already mapped to key names.

#### 3.4.3 Admission

Decided on the relay thread, in this order:

| Condition | Answer |
| --- | --- |
| Sender is not the controller | `error`, code `read_only` (existing path) |
| `session.manual_allowed` is false | `error`, code `session_active` (existing path) |
| A sequence is running, or its result has not been delivered yet | `sequence_ack` with `ok: false`, reason `busy` |
| Any key or button is held | `sequence_ack` with `ok: false`, reason `input_held` |
| Otherwise | `sequence_ack` with `ok: true` and `duration_ms`; the first edge runs in the same loop iteration |

#### 3.4.4 Execution

Each step presses its keys in the listed order and releases them in reverse order. Every edge is one `sink.key(name, down)` call. The delay before an edge counts from the moment the previous edge was actually executed:

| Edge | Minimum delay after the previous edge |
| --- | --- |
| First press of the sequence | 0 |
| Next press in the same step | 8 ms |
| First release of a step | `hold_ms` |
| Next release in the same step | 8 ms |
| First press of the next step | `gap_ms` |
| Completion | `gap_ms` after the last release |

- All delays are **minimums**. An edge runs on the first loop iteration at or after its due time, so it can be late by up to one loop period (5 ms timeout; about 14–16 ms on Windows, measured in §7.2 H-6) plus the sink write. Lateness is never recovered by shortening a later delay.
- At most **one edge per loop iteration**. The relay thread never sleeps for a sequence; the queue wait is shortened to the time until the next edge when that is less than 5 ms.
- The **stall rule** is checked immediately before every edge. If the iteration is already 110 ms old, the controller is released with reason `deadman` exactly as for a late tick, and the edge is not executed.
- Keys pressed by a sequence are counted in `relay.keys` and `relay.held`, so `/api/state` and `state` report them.
- The real duration is at most the nominal `duration_ms` plus one loop period per edge. Clients wait `2 × duration_ms + 2000 ms` for the result. With the limits above, that covers every permitted sequence while the loop period stays below 17 ms (reasoned from the formula; the measured period is 14–16 ms). On a slower loop the client can give up first. That is safe: the client drops its socket and the host releases.

#### 3.4.5 Ending and aborting

| Event during a sequence | Effect | `sequence_done` |
| --- | --- | --- |
| All edges executed and the final gap elapsed | Nothing is written; `release_status` is untouched | `ok: true` |
| Controller sends `key`, `mouse_button` or `wheel` | Neutral release through the existing `_release()`. The triggering message is discarded and answered as accepted. It never reaches the sink | `ok: false`, reason `input` |
| Controller sends `mouse_move` | The movement is discarded. **No abort** (I2) | — |
| Controller sends another `key_sequence` | `busy`; the running sequence continues | — |
| `release_all` | Existing release, existing `released` answer | `ok: false`, reason `released` |
| `session` `emergency_release`, or an accepted `start` | Existing release inside the session code | `ok: false`, reason `released` |
| `session` `pause`, `resume`, `stop`, `takeover` | Rejected with `invalid_transition` as today; nothing is released; the sequence continues | — |
| Deadman, tick stall, disconnect, sign-out, code rotation, shutdown | Existing release and existing answers | Sent only if the socket is still open: `ok: false`, reason `released` |
| The sink raises on an edge | Existing fault path: the relay fails closed, the client gets `error` with code `unavailable`, the socket closes | None |

Mechanism: the first statement of `Relay._release()` ends any running sequence. Every release path on `a721010` already goes through `_release()`, including the ones inside `Session`, so no path can be missed. One `sequence_aborted` INFO line is logged per aborted sequence.

#### 3.4.6 Replies

Sent only to the socket that sent the `key_sequence`.

```json
{"type": "sequence_ack", "id": 7, "ok": true, "duration_ms": 98}
{"type": "sequence_ack", "id": 7, "ok": false, "reason": "busy"}
{"type": "sequence_done", "id": 7, "ok": true, "steps_done": 1}
{"type": "sequence_done", "id": 7, "ok": false, "reason": "input", "steps_done": 0}
```

`steps_done` counts steps whose last release was executed. `sequence_ack` is the reply to the command. `sequence_done` is placed by the relay thread in the new field `Peer.sequence_done` and sent by that connection's own loop on its next pass (at most about 50 ms later). When `release_all` aborts a sequence the client receives `released` first and `sequence_done` second; clients MUST accept either order.

#### 3.4.7 Invariants

- **K-1** The relay thread stays the only caller of the sink. Sequence code never sleeps and never calls the sink from another thread.
- **K-2** Sequence edges never write `Relay._last`. A controller that stops sending heartbeats is released after `deadman_ms`, however far the sequence has got (B7).
- **K-3** A sequence exists only while `session.manual_allowed` is true. An accepted `start` releases, and so ends the sequence, before `starting` is published. Engine output and sequence output can never interleave.
- **K-4** After a sequence ends, by completion or abort, no key it pressed is held.
- **K-5** At most one sequence exists per relay.
- **K-6** The host receives key codes only. Text never reaches the host.
- **K-7** No HTTP route triggers input.
- **K-8** Nominal duration is at most 4000 ms and is checked before admission.
- **K-9** A sequence is never retried, queued or resumed by the host or by a client.

### 3.5 Relay seams for testing (I9)

- `Relay(sink, deadman_ms=800, *, engine=None, capture_ready=lambda: False, clock=None)`. `clock` defaults to `time.monotonic`. Every existing call site keeps working.
- The body of the loop becomes `Relay._iterate(previous) -> previous`, one iteration with the statement order of `a721010`, plus the sequence step placed after command dispatch and before `sink.tick()`. `_run()` keeps opening the sink, verifying the engine, signalling readiness and tearing down exactly as today, including resolving the in-flight request with `unavailable` after an exception.
- The scheduler is a pure class in `server/sequence.py`: `duration(steps, hold_ms, gap_ms)`, the `SEQUENCE` limits, and `Sequence(id, steps, hold_ms, gap_ms, now)` with `due`, `steps_done` and `next(now)`, which returns one edge, completion, or nothing. It reads no clock and performs no I/O.
- A non-default `clock` is for tests that never start a session. `Session` reads real time itself, and mixing the two would corrupt its deadlines. Production code MUST use the default.

### 3.6 `server/app.py` changes in one place

1. Asset route pattern: `app[.]js|style[.]css|keys[.]js|hud[.]js|diag[.]js|bridge[.]js`. Every other name still gets 404.
2. `summary()` and the host `hello` gain `features`, and `sequence` when advertised.
3. `pair()` passes `proxy=self.proxy`.
4. In `conversation()`: after the revocation and silence checks at the top of the loop, a pending `peer.sequence_done` is sent as `sequence_done` and cleared. After `relay.call`, a dictionary result for `key_sequence` is sent as `sequence_ack`. No other line changes.

## 4. Web console convenience layer

The M3 interface stays as it is: same elements, same texts, same behavior, same tests. The layer below is added next to it and can be absent without any effect on it.

### 4.1 Files and loading

| File | Global it defines | Content |
| --- | --- | --- |
| `web/app.js` (existing) | `ConsoleCore`, created inside `workstation()` | The narrow seam in §4.2, two more presets, the loader |
| `web/keys.js` | `ConsoleKeys` | Combo bar and paste helper |
| `web/hud.js` | `ConsoleHud` | Telemetry overlay, viewport modes, alerts |
| `web/diag.js` | `ConsoleDiag` | Redacted diagnostics snapshot |
| `web/bridge.js` | `ConsoleBridge` | Hook for the desktop app |

Rules:

1. **One namespace object per new file** (I14). Classic scripts share one global scope, and `app.js` already declares names such as `byId` there. Each new file is `"use strict";` followed by a single declaration `const ConsoleX = (() => { ... })();` and the Node guard `if (typeof module === "object") module.exports = ConsoleX;`. It declares nothing else at top level.
2. **Loaded only on hosts that declare `features`.** After `connect()` has parsed `/api/state`, and only if that response has a `features` array, `app.js` appends the four scripts to `document.head` once per page load. On a host without the member (the `tests_browser` fixture, or a page copied to an older host) no extra request is made and the page behaves exactly like `a721010`.
3. **Independent.** Each file works if any other is missing or fails to load. Each finds `ConsoleCore` on `window`; without it (pairing page) it does nothing.
4. **Hidden by default.** `index.html` gains containers that carry the `hidden` attribute: `#extras` after `.tools` inside `main`, `#hud` and `#alert-chip` inside `#surface`, and `<dialog id="paste">`. A script reveals only its own controls. `#hud` and `#alert-chip` have `pointer-events: none`, so pointer events still reach `#surface`.
5. **No M3 element is rewritten.** The new scripts write only into their own containers. In particular they never set `#notice`, `#error`, `#session-note` or `#input-state`.
6. Everything obeys §2.3: no storage, same-origin requests only, no inline script or style markup (sizes are set through CSSOM properties, which the existing content security policy allows).

### 4.2 The `ConsoleCore` seam in `app.js`

A frozen object. It is the only way the new files reach console state, and it exposes no raw send.

| Member | Contract |
| --- | --- |
| `version` | `1` |
| `state()` | A new plain object each call: `link` (`connecting`, `connected`, `reconnecting`, `disconnected`, `pairing_required`), `controller`, `session` (copy of the five members, or `null`), `release_status`, `modes` (or `null`), `features`, `sequence` (limits or `null`), `manual` (the value of the existing `ready()`), `input` (`off`, `paused`, `live` — the three states behind `#input-state`), `video` (`waiting`, `ready`, `stale`), `frame` (`width`, `height` of the displayed image), `stats` (`capture_fps`, `stream_fps`, `frame_age_ms`, `rtt_ms`, `held_keys`, `held_buttons` as last reported by the host, `null` when unknown), `summary` (allowlisted copy of the last `/api/state`: `capture`, `stream`, `errors`, `deadman_ms`, `connections`), `local` (`keys`, `buttons`, `pointer`, `quality`, `sequencing`), `can` (`emergency_release`, `pause`, `takeover`), `reconnects` |
| `subscribe(fn)` | Calls `fn()` after every handled message, every connection change and every refresh of the controls. Returns an unsubscribe function. An exception in `fn` is caught and ignored |
| `command(name)` | `name` is `pause`, `takeover` or `emergency_release`. Honoured only if the matching panel button is enabled at that moment (`can[name]`); it then runs the same code as a click on that button. Returns a promise that resolves, never rejects: with the matching `session_ack` as `{ok, reason, joined, release_status, session}`; or `{ok: false, reason}` with `not_controller`, `offline`, `unavailable`, `timeout` (the existing 2500 ms timer, which also drops the connection as today), or `superseded` (a newer command replaced it) |
| `release()` | Same as the header STOP |
| `pauseInput()` | Same as the existing non-forced release: pauses live input and sends `release_all` only if input was live. Never interrupts a session |
| `sequence(steps, options)` | §4.3. Present always; resolves `{ok: false, reason: "unsupported"}` when the host `hello` did not list `key_sequence` |
| `setQuality(name)`, `setPointer(mode)` | Same as using `#quality`, `#abs` or `#rel`. Return `false` for an unknown value |

`start`, `resume` and the orderly `stop` are deliberately not available through the seam. They stay operator actions on the page.

Changes inside `app.js` that the seam needs, all additive: remember the last round-trip time and host-reported counts; resolve the command promise in `acknowledge()` and in `drop()`; handle `sequence_ack` and `sequence_done` in `receive()`; add `&& !sequencing` to `canSend()`; reset the sequence counter in `drop()`.

### 4.3 Sequences from the page

`ConsoleCore.sequence(steps, {hold_ms, gap_ms})` resolves with `{ok, reason, steps_done}` and never rejects.

Preconditions, checked in this order; the first failure resolves at once and nothing is sent:

| Check | Reason |
| --- | --- |
| The host `hello` on this socket listed `key_sequence` | `unsupported` |
| `state().manual` is true: controller, connected, session `idle` or `stopped` with nothing pending, `release_status` `sent`, no command or release awaiting an answer, video ready and not stale | `unavailable` |
| The document is visible and the window has focus | `unfocused` |
| No key or button is held locally | `input_held` |
| No sequence is in flight | `busy` |
| The steps pass the same validation as §3.4.2, using the advertised limits | `invalid` |

Then the page sends one `key_sequence` with the next identifier of this socket and marks `sequencing`. While `sequencing`, `canSend()` is false: the page forwards no key, button, wheel or pointer event, so the operator cannot abort a sequence by accident. Esc and STOP work as always and abort it on the host.

| Outcome | Resolution |
| --- | --- |
| `sequence_ack` with `ok: false` | `{ok: false, reason}` |
| `sequence_done` | Its `ok`, `reason`, `steps_done` |
| `error` with code `session_active` | `{ok: false, reason: "session_active"}`; the existing handler still runs |
| Any other `error` | `{ok: false, reason: "rejected"}`; the existing handler still runs |
| Connection dropped | `{ok: false, reason: "offline"}` |
| No `sequence_done` within `2 × duration_ms + 2000 ms` | The page drops the connection through the existing `lost()` path, so the host releases, and resolves `{ok: false, reason: "timeout"}` |

Live input (`Input live`) is not switched off by a sequence. It is only gated while the sequence runs.

### 4.4 Special key combo bar (`keys.js`)

Six buttons in `#combo-bar` inside `#extras`:

| Button label | Steps | `hold_ms` |
| --- | --- | --- |
| `Ctrl+Alt+Del` | `[["ControlLeft", "AltLeft", "Delete"]]` | 50 |
| `Alt+Tab` | `[["AltLeft", "Tab"]]` | 50 |
| `Win` (tooltip `Win / Meta`) | `[["MetaLeft"]]` | 50 |
| `Ctrl+Shift+Esc` | `[["ControlLeft", "ShiftLeft", "Escape"]]` | 50 |
| `PrtSc` (tooltip `PrintScreen`) | `[["PrintScreen"]]` | 50 |
| `Esc` | `[["Escape"]]` | 50 |

- The bar is shown only to the controller of a host whose `hello` lists `key_sequence`. For a viewer, or on a host with manual input off, it stays hidden.
- Buttons are enabled exactly when `state().manual` is true, nothing is held locally and no sequence is in flight.
- `mousedown` on a button calls `preventDefault()`, as the existing `#arm` and `#stop` buttons do. Focus therefore stays on `#surface` and no blur release is sent.
- **There is no fallback path.** A combo is never emulated with client-timed `key` messages: that would put the hold time back on the network path, and `Esc` cannot be sent that way at all because the page reserves it for release. Single keys in the table go through `key_sequence` too, so there is one code path.
- The result is shown in `#extras-status` (`role="status"`): `Sent Ctrl+Alt+Del`, or `Not sent: ` followed by a fixed text for the reason.

### 4.5 Guarded ASCII paste helper (`keys.js`)

Types short text on the source display seat as key presses. The host never receives text (K-6).

1. **Entry.** `Paste text…` in `#extras` calls `ConsoleCore.pauseInput()` and opens `<dialog id="paste">` with a `<textarea>` (`maxlength` 1024, no autocomplete, no spellcheck). The operator pastes with the operating system shortcut. The page never calls the clipboard API.
2. **Accepted characters.** Printable ASCII `0x20`–`0x7E`, line feed (typed as `Enter`) and tab (typed as `Tab`). `\r\n` and a lone `\r` become one line feed. Anything else makes the text unsendable: the preview names the position of the first unsupported character and the send button is disabled. Nothing is dropped or transliterated silently.
3. **Length cap.** 1024 characters after normalization.
4. **Preview.** Character count, line count, estimated typing time, and the fixed notes "Assumes a US keyboard layout and Caps Lock off on the source display" and "Esc or STOP cancels".
5. **Conversion.** `ConsoleKeys.textToSteps(text)` is a pure function over a fixed US layout table. Each character is one step: `[code]`, or `["ShiftLeft", code]` for shifted characters. Timing is the host default (30 ms hold, 16 ms gap), which is about 46 ms per plain character and 62 ms per shifted one.
6. **Chunks.** `ConsoleKeys.chunks(steps, limits)` cuts greedily into runs of at most `sequence.steps` steps and at most `sequence.duration_ms` nominal duration.
7. **Sending.** `Type on source display` closes the dialog, clears the textarea, and sends the chunks one at a time through `ConsoleCore.sequence()`, waiting for each result (stop-and-wait, at most 32 steps in flight). Before every chunk `state().manual` must still be true. Progress is shown as `Typing 96 / 480` with a `Cancel` button that calls `ConsoleCore.release()`.
8. **Abort.** Any result other than `ok: true` ends the paste for good. That covers Esc, STOP, `Cancel`, window blur, a hidden page, page unload, a dropped connection, loss of the controller role, a session starting, stale video and a timeout, because each of them either releases on the host or fails the precondition. The page shows `Stopped after N of M characters`. It never resumes and never re-sends a chunk (K-9).
9. **Availability.** The button is shown only to the controller of a host that lists `key_sequence`, and enabled only while `state().manual` is true.
10. **Privacy.** The text exists only in the textarea and, after conversion, as key codes in memory until the paste ends. It is cleared on send, cancel, dialog close and page unload. It never appears in logs, diagnostics or bridge status.

### 4.6 Telemetry overlay, viewport, presets and alerts (`hud.js`)

**Overlay.** `#hud` sits over a corner of `#surface`, toggled by `#hud-toggle` (`aria-pressed`, default off). It shows, from `ConsoleCore.state()`:

| Item | Source | Display |
| --- | --- | --- |
| Role | `link`, `controller` | `Controller`, `Read-only`, `Offline` |
| Session | `session.state`, `session.pending` | State name; `→ <pending>` while a command is pending |
| Host release | `release_status` | A badge with exactly `unknown`, `pending`, `sent` or `failed`. Never the words "released" or "safe" |
| Modes | `modes` | Three badges: capture, manual, engine |
| Capture FPS, Stream FPS, Frame age, RTT | `stats` | Same formatting as the footer; `—` when unknown |
| Held keys, held buttons | `stats.held_keys`, `stats.held_buttons` | Host-reported counts |
| Input | `input` | `off`, `paused`, `live` |

**Viewport.** `#view-mode` offers `Fit` (default), `1:1` and `Fill`. `ConsoleHud.viewBox(mode, surfaceWidth, surfaceHeight, frameWidth, frameHeight)` is a pure function:

| Mode | Scale | Result |
| --- | --- | --- |
| `fit` | — | `null`: the M3 style applies unchanged |
| `actual` (`1:1`) | `min(1, sw / fw, sh / fh)` | Actual pixels when the frame fits, otherwise the same size as `Fit`. Never enlarged, never cropped |
| `fill` | `max(sw / fw, sh / fh)` | Covers the surface; the overflow is cropped equally on both sides |

For `actual` and `fill` the script sets the rounded width and height as custom properties on `#surface` and adds a class; the style sheet centers `#screen` with exactly that box. Because the image box then has the frame's own aspect ratio, the unchanged `framePoint()` maps pointer positions exactly in every mode. In `Fill` the cropped margins cannot be reached with the absolute pointer; the control's tooltip says so. The box is recomputed when the frame size, the surface size or the mode changes. Changing the mode calls `ConsoleCore.pauseInput()` first.

**Presets.** `presets` gains `saver` (640 px, 8 fps, 50%) and `sharp` (1920 px, 12 fps, 90%), appended after `high`, with matching `<option>` elements after the existing three. `medium` stays selected.

**Alerts.** One condition is shown at a time, in this priority:

| Alert | Condition |
| --- | --- |
| `fault` | `session.state` is `fault`, or `release_status` is `failed` |
| `offline` | `link` is not `connected` |
| `stale` | `video` is `stale`, or `waiting` for more than 10 s while connected |

Visual: `#alert-chip` (`role="alert"`) shows `FAULT`, `OFFLINE` or `STALE VIDEO`, and `#surface` gets a matching class with a colored inset border. The chip is independent of the overlay toggle. Audible: optional, `#alert-sound` (default off); two short tones from a Web Audio oscillator on each transition into an alert, never repeating. Sound is only ever enabled by the operator's own click, which also satisfies the browser's autoplay rule.

### 4.7 Redacted diagnostics snapshot (`diag.js`)

`ConsoleDiag.snapshot()` builds a new object **from an allowlist**. It never copies an object wholesale. Every string in the result comes from a fixed set of tokens; a value outside its set becomes `"other"`. Every number must be finite.

```json
{"kind": "remote-console-diagnostics", "schema": 1, "created_ms": 0,
 "client": {"shell": "browser", "viewport": [1280, 800], "visible": true, "focused": true,
            "fullscreen": false, "pointer": "abs", "view": "fit", "quality": "medium", "hud": false},
 "link": {"state": "connected", "controller": true, "rtt_ms": 12, "reconnects": 0},
 "host": {"version": 1, "modes": {"capture": "synthetic", "manual": "fake", "engine": "fake"},
          "features": ["key_sequence"], "deadman_ms": 800, "release_status": "sent", "errors": 0,
          "viewers": 1, "controllers": 1},
 "session": {"state": "idle", "pending": null, "last_error": null, "seq": 0},
 "capture": {"width": 1280, "height": 720, "fps": 30.0, "frame_age_ms": 12},
 "stream": {"width": 1280, "height": 720, "fps": 20.0, "quality": 75},
 "held": {"keys": 0, "buttons": 0},
 "alert": "none",
 "events": [{"t_ms": 0, "event": "link_connected"}]}
```

`events` holds the last 50 state transitions as fixed tokens (link, role, session state, release status, alert) with millisecond offsets.

**Never included:** the origin, host name, address or port; the pairing code; cookies or tokens; key codes, pasted text or pointer positions; frames, screenshots or image data; the user agent string; profile names.

In a browser, `#diag-export` downloads the snapshot through a `data:` address with a `download` attribute. Inside the desktop app the button is hidden and the app exports through the bridge (§5.8).

### 4.8 Console-to-desktop bridge hook (`bridge.js`)

The hook does nothing at all unless `window.operatorShell` is an object with `version === 1`. Only the desktop app's preload script creates that object, so in a browser the file sets no timer and no listener, and `ConsoleBridge.active` is `false`.

The page-facing interface the app exposes:

| Member | Direction | Use |
| --- | --- | --- |
| `operatorShell.version` | — | `1` |
| `operatorShell.publish(status)` | Page to app, one-way | Status heartbeat |
| `operatorShell.subscribe(handler)` | App to page | `handler(command)` for each command |
| `operatorShell.reply(result)` | Page to app, one-way | Answer to one command |

**Heartbeat.** The page publishes a status every 500 ms and immediately when `link`, `controller`, `session.state`, `session.pending`, `release_status` or `alert` changes. That is at least once per second with margin. Every member is always present; an unknown value is `null`.

```json
{"v": 1, "n": 41, "link": "connected", "controller": true,
 "session": {"state": "running", "pending": null, "last_error": null, "seq": 9},
 "release_status": "sent",
 "modes": {"capture": "uvc", "manual": "physical", "engine": "local"},
 "features": ["key_sequence"],
 "capture_fps": 30.0, "stream_fps": 20.0, "frame_age_ms": 14, "rtt_ms": 11,
 "held_keys": 0, "held_buttons": 0,
 "input": "off", "video": "ready", "alert": "none",
 "can": {"emergency_release": true, "pause": true, "takeover": false}}
```

`n` increases by one per publish within a page load.

**Commands.** Each command is `{"v": 1, "id": <integer>, "name": <string>, "args": <object, optional>}` and gets exactly one reply `{"v": 1, "id": <same>, "ok": <boolean>, ...}`.

| `name` | Action | Reply |
| --- | --- | --- |
| `emergency_release` | `ConsoleCore.command("emergency_release")` | The resolved value: `ok`, `reason`, `joined`, `release_status`, and `session` reduced to `state`, `pending`, `last_error`, `seq` |
| `pause` | `ConsoleCore.command("pause")` | Same shape |
| `takeover` | `ConsoleCore.command("takeover")` | Same shape |
| `display_prefs` | `args` may hold `quality` (a preset name), `view` (`fit`, `actual`, `fill`), `hud` (boolean), `sound` (boolean), `pointer` (`abs`, `rel`). Each valid member is applied through the same handler as its on-page control; invalid members are ignored | `ok: true`, `applied: [names]` |
| `export_diagnostics` | `ConsoleDiag.snapshot()` | `ok: true`, `snapshot` |
| Anything else | Nothing | `ok: false`, `reason: "unsupported"` |

That is the whole vocabulary. Each command is either the safe direction (stop, pause, hand back), display-only, or read-only. The bridge cannot enable input, type, start or resume a session, pair, navigate or run code. The page sends no commands to the app.

## 5. Desktop operator app (`desktop/`)

A Windows 11 app, portable to Linux and macOS, that loads the capture host's own console page in a locked-down view and adds what a browser tab cannot: saved hosts, an always-available STOP, a tray icon, a global shortcut, screen-lock handling and a local demo host. It contains no second console implementation and speaks no protocol of its own: **every command to the capture host is sent by the host's own page**, so the app works with any host that serves the M3 console, including an unmodified `a721010` host (§5.10).

### 5.1 Layout, versions, commands

```
desktop/
  package.json  package-lock.json
  main.js                    entry: self-check, windows, tray, shortcuts, channel registry
  src/security.js            web preference factory, session lock-down, self-check
  src/scheme.js              app:// handler for local pages
  src/profiles.js            pure: validation and normalization
  src/store.js               atomic JSON file in the user data directory
  src/status.js              pure: status validation and freshness
  src/stop.js                pure: emergency STOP state machine and its texts
  src/reconnect.js           pure: probe result and backoff policy
  src/demo.js                demo host child process
  src/demo-parse.js          pure: connection file parser, environment builder
  src/diagnostics.js         pure: allowlist merge
  src/preload-shell.js       preload for local pages
  src/preload-console.js     preload for the console view: bridge and legacy adapter
  ui/shell.html  shell.js  shell.css
  tests/*.test.cjs           unit tests and security lint (node:test)
  tests/e2e/*.spec.cjs       end-to-end tests with the real Electron binary
```

- `electron` is pinned to exactly **45.8.2**, and `playwright-core` to exactly 1.66.1, both as development dependencies. There are no runtime dependencies and no version ranges.
- Scripts: `"setup": "install-electron"`, `"start": "electron ."`, `"test": "node --test \"tests/*.test.cjs\""`, `"test:e2e": "node --test \"tests/e2e/*.spec.cjs\""`. There is no `postinstall` script and **no `ensure-electron.js`** (I10): Electron 45 has no install script and ships the `install-electron` command for this purpose.
- On Windows: `npm.cmd ci`, `npm.cmd run setup`, `npm.cmd test`, `npm.cmd start`.
- Packaging is not part of this round. When it is added, the build MUST set these fuses: run-as-Node off, `NODE_OPTIONS` off, inspect arguments off, load only from the archive, archive integrity validation on, no extra privileges for `file:`.

### 5.2 Process model and views

One main window holds two views:

| View | Content | Session |
| --- | --- | --- |
| Shell view | Local pages from `app://shell/`: the strip (status, STOP) and the profile manager | In-memory partition with all network access cancelled |
| Console view | The capture host's page at the profile's origin | A new in-memory partition for each connection |

Facts the rest of §5 depends on:

1. **Background throttling is disabled for the console view.** Otherwise a minimized window sends heartbeats once per second and loses the controller role to the 800 ms deadman. With throttling disabled, Chromium also keeps reporting the page as visible, so the app never relies on page visibility.
2. **The M3 focus rule still applies inside the app.** When the console page loses focus it sends `release_all`, and on `a721010` that also stops a running session. Focus moves whenever the operator clicks the strip, opens the tray menu or switches to another program. Therefore, while this app is the controller and a session is `starting`, `running`, `paused` or `stopping`, the strip offers only status and STOP, and other controls are reachable through window accelerators, which do not move focus. Whether the focus rule should differ inside the app is discussion item D4.
3. **Assumption A-1, verified by test T-E9:** when the window loses focus, the page receives `blur` and reports `input` other than `live` within 300 ms. If a live status is still seen 300 ms after a window `blur`, `minimize` or `hide`, the app sends `emergency_release` as in §5.6.

### 5.3 Security invariants

- **D-1 One factory.** Every web contents is created with preferences from `security.js`: `contextIsolation: true`, `nodeIntegration: false`, `nodeIntegrationInWorker: false`, `nodeIntegrationInSubFrames: false`, `sandbox: true`, `webSecurity: true`, `allowRunningInsecureContent: false`, `webviewTag: false`, `experimentalFeatures: false`, `navigateOnDragDrop: false`, `spellcheck: false`, and `devTools` only when the app is not packaged. `enableBlinkFeatures` is never set.
- **D-2 Self-check.** On every `web-contents-created` the app reads the effective preferences and exits if they differ from D-1. Preferences that are `null` (DevTools) are accepted only when the app is not packaged (I10).
- **D-3 Custom local scheme.** Local pages load only from `app://shell/`, registered as standard and secure, and mapped to a fixed list of files in `desktop/ui/`. Nothing is loaded from `file:`. Local pages are served with `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'`.
- **D-4 Sessions in memory only.** No partition name starts with `persist:`. Closing a connection clears its partition and destroys its view. Cookies never reach disk, so a restart always requires pairing again.
- **D-5 Navigation.** In the console view, `will-navigate`, `will-redirect` and `will-frame-navigate` allow only the profile's exact origin. `setWindowOpenHandler` always denies. `will-attach-webview` is always prevented. The shell view may only load `app://shell/`.
- **D-6 Requests.** `webRequest.onBeforeRequest` on a console partition allows HTTP(S) and WebSocket requests to the profile's exact origin and `data:` addresses, plus `devtools:` when not packaged. Everything else is cancelled.
- **D-7 Permissions.** The request and check handlers grant only `pointerLock` and `fullscreen`, and only to the main frame of the console view at the profile origin. Device, HID, serial, USB, media, display-capture, clipboard-read and notification requests are denied.
- **D-8 Certificates.** No certificate error is ever overridden: no `certificate-error` handler, no custom verify procedure, no command-line switch.
- **D-9 Channels.** All channels are declared in one table (§5.11). Each handler checks that the sender is the main frame of the expected view and that its origin matches. A request channel (`invoke`) that fails this check **rejects with a generic error**; a one-way message is dropped. Payloads are validated by type, set membership and length. No channel accepts a path, an address to open, a command line or code.
- **D-10 Forbidden interfaces.** Never used anywhere in `desktop/`: `shell.openExternal`, `shell.openPath`, `executeJavaScript`, `eval`, `new Function`, `<webview>`, the remote module, `capturePage`, `desktopCapturer`, HTTP protocol interception, or security-relevant command-line switches. The lint in §6.4 enforces this.
- **D-11 Downloads.** Every `will-download` on a console partition is cancelled. Diagnostics leave the app only through §5.8.
- **D-12 Single instance.** A second launch focuses the first.
- **D-13 Untrusted page.** The console page is remote content. Everything it publishes is validated in the preload and again in the main process, and is used only for display and for the decisions in §5.6. A hostile page can at worst show false status, falsely confirm a command, change display preferences and supply a diagnostics object that the app re-filters. It cannot reach files, processes or other hosts.

### 5.4 Host profiles

Stored in `profiles.json` in the app's user data directory, written atomically:

```json
{"schema": 1, "last": "9f2c61d04b7a8e35",
 "profiles": [{"id": "9f2c61d04b7a8e35", "nickname": "Bench host",
               "url": "https://console.example.net", "transport": "tailscale",
               "quality": "medium", "view": "fit", "hud": false, "sound": false,
               "pointer": "abs", "lock_action": "pause"}]}
```

| Member | Rule |
| --- | --- |
| `nickname` | 1–40 characters, no control characters |
| `url` | Stored as an origin only. `https:` with any host name, or `http:` with `127.0.0.1`, `[::1]` or `localhost`. No user name, password, path other than `/`, query or fragment |
| `transport` | A label only: `tailscale`, `lan_https`, `local`, `other`. It changes no behavior |
| `quality`, `view`, `hud`, `sound`, `pointer` | The values of §4; sent to the page as `display_prefs` after each connection |
| `lock_action` | `pause` (default), `stop` or `disconnect` (§5.7) |
| Limit | 32 profiles |

- **Never stored:** pairing codes, cookies, tokens, screen content, or any history beyond `last`. The file has no member that could hold them, and the validator drops unknown members on load and on save.
- **Temporary tunnel addresses are refused.** A host name equal to or ending in `.trycloudflare.com` cannot be saved; the manager says "Temporary tunnel addresses are not saved." Such an address can be opened once, kept in memory for that connection only, with automatic reconnection off. Reason: the name can later belong to someone else, whose page would ask the operator for a pairing code (I10).
- **Reachability probe.** While the profile list is visible, each profile is probed at most every 30 s: one `GET /` from the main process in a separate in-memory session with no credentials, redirects refused, a 3 s timeout and the body discarded. Result: `reachable` (status 200 with an HTML content type), `unreachable`, `tls_error` or `unexpected`. The probe does not touch the pairing rate limit.
- **Pairing** happens in the console view on the host's own pairing page. The app never sees the code, except in the demo (§5.9).

### 5.5 Connecting and reconnecting

1. **Connect:** create a partition and a console view, apply D-5 to D-7 for the profile origin, load the origin, and wait for status.
2. **Roles:** the host decides. The app never asks for control; the page's own `Reconnect` button does that.
3. **Reconnect inside the page:** the page already retries its socket and stream with backoff. The app does not interfere.
4. **Reconnect by the app:** on a failed load, a crashed or unresponsive renderer, or 10 s without status while the probe says `unreachable`, the app reloads the origin with delays of 1, 2, 4, 8 and then 15 s, and at once when a probe turns `reachable`. It continues until the operator cancels.
5. **Always back with input paused.** A reload closes the old socket, so the host releases input and ends any session on disconnect. The fresh page starts with input paused, as every M3 page does, and no bridge command can enable input. The app never restarts or resumes a session; the operator does that on the page.
6. If the cookie is no longer valid the host serves its pairing page and the strip shows `Pairing required`.

### 5.6 Emergency STOP

Three controls, one action: the **STOP** button on the strip, the tray menu item, and a global shortcut (default `Control+Alt+Shift+Escape`). If the shortcut cannot be registered, the strip shows `Global shortcut unavailable` until it can.

**Status freshness (I11).** The main process keeps the last valid status and its arrival time on a monotonic clock.

| Condition | Strip and tray | STOP |
| --- | --- | --- |
| Status newer than 3 s, `controller: true` | Role, session state, release badge | Enabled: full flow below |
| Status newer than 3 s, `controller: false` | Role `Read-only` | **Disabled, with the text "This app is not in control"** on the button, in the tray item, and in a 3 s notice when the shortcut is pressed. Nothing is sent and the view stays open |
| No valid status for 3 s | `Status unknown`; the window **leaves fullscreen** so the strip is visible | Enabled as `Close console view`: runs the fallback directly |
| No console view | `Not connected` | Disabled |

**Flow when this app is the controller.**

1. Send bridge command `emergency_release`. Strip: `Stopping…`.
2. Wait at most **1000 ms** for the reply.
3. **Host release confirmed** only if the reply has `ok: true` **and** `release_status` is `sent`. The reply is the page's matching `session_ack`, matched by identifier inside the page.
4. Anything else is a **failure**: `ok: false`, `release_status` of `failed`, `pending` or `unknown`, no reply within 1000 ms, a crashed renderer, or a second press of STOP while waiting. On failure the app runs the **fallback**: it destroys the console view. The socket closes (measured in the review: within 4–6 ms even when the page is stuck in a loop), and the host releases input and ends the session on disconnect.

**What the strip says.** The app reports what the host said and nothing more.

| Situation | Text |
| --- | --- |
| Step 3 succeeded, session `stopping` | `Host release sent` · `Engine stop pending…` |
| Then status shows `stopped` | `Host release sent` · `Engine stopped` |
| Then status shows `fault` | `Host release sent` · `Engine stop NOT confirmed` and the host's reason |
| Fallback ran | `Console view closed. Host release NOT confirmed. Check the capture host.` with a `Reconnect` button |
| Always, beneath a successful result | `The capture host reported sending a neutral HID report. This app cannot observe the source display.` |

The app MUST NOT say that the source display seat is neutral, safe or released, in any state. It has no way to observe that. The words `safe` and `released` do not appear in any STOP text, and a test checks it.

### 5.7 Operating-system hooks

| Event | Action when this app is the controller |
| --- | --- |
| Screen lock, with `lock_action: "pause"` (default, I12) | If `can.pause`, send `pause`; if there is no `ok: true` reply within 1000 ms and the session is still `starting` or `running`, send `emergency_release` and continue as in §5.6 |
| Screen lock, with `stop` | `emergency_release` as in §5.6 |
| Screen lock, with `disconnect` | Destroy the console view |
| Suspend | `emergency_release`, without waiting |
| Quit, window close | `emergency_release` with the 1000 ms wait, then destroy the view |
| Unlock, resume | Nothing automatic |

Locking usually moves focus first, so the page's own `release_all` has often already stopped the session when `pause` arrives, and the host then answers `invalid_transition`. Both orders end with input released. `pause` is the gentlest request that is still safe if the focus event does not arrive.

### 5.8 Window ergonomics and diagnostics

- **Fullscreen.** A window accelerator (`F11`) or the page's own button. The strip hides after 2 s and returns when the pointer rests at the top edge, when `alert` is not `none`, and when status is unknown. The global shortcut and Esc keep working while it is hidden.
- **Compact monitor.** An accelerator switches the window to a small always-on-top size and back, keeping the same console view and connection. It is for watching: because of the focus rule (§5.2), a controller's session ends when the operator works in another program. It is fully useful in the read-only role and on an idle host.
- **Display preferences.** Changed through accelerators or the profile, sent as `display_prefs`.
- **Diagnostics export.** The app sends `export_diagnostics`, filters the returned snapshot through the same allowlist again, and adds an `app` section: app version, Electron and Chromium versions, platform, architecture, packaged flag, the profile's `transport`, `quality` and `view`, status age, the last ten STOP outcomes as tokens, and the last 50 demo host log events. No nickname, no address, no screenshot. **One save dialog at a time:** a second request while one is open focuses the open dialog.

### 5.9 Local demo launcher

Runs this repository's own server with fake devices on the operator laptop, so the app can be tried with no capture host. Available only when the app runs from a checkout that contains `server/__main__.py`.

1. **Command:** `<repo>/.venv/Scripts/python.exe` on Windows or `<repo>/.venv/bin/python` elsewhere, with `-B -m server start --host 127.0.0.1 --port 0 --fake-capture --fake-hid --lifeline-stdin`, working directory `<repo>`. The interpreter is never searched for on `PATH`.
2. **Environment, exactly** (I13): on Windows `SystemRoot`, `TEMP` and `TMP` copied from the app's environment (without `SystemRoot` Python cannot open sockets); on every platform `PYTHONDONTWRITEBYTECODE=1`, `OPENCV_LOG_LEVEL=SILENT`, `OPENBLAS_NUM_THREADS=1`, the three variables the repository's start scripts set. Nothing else is inherited.
3. **Standard streams:** input is a pipe the app keeps open and never writes to (the lifeline); output is ignored; **error output is read continuously for the whole life of the child** (B8). Each line is parsed as JSON with `level` and `event`; other lines are ignored; the last 50 events are kept.
4. **Ready:** on the `ready` event the app reads `<repo>/run/connection.txt`, splitting lines on `\r?\n` (the file has CRLF endings on Windows). It accepts only `URL http://127.0.0.1:<port>` and `Pairing code <12 characters from the pairing alphabet>`. Anything else, or 15 s without `ready`, stops the child and reports a failure.
5. **`demoCode()` is bound to the demo view itself** (I10). The code is kept in memory only. The `demo:code` channel answers only when the sender is the main frame of the one console view created for this demo, its origin is the demo origin, and the child is alive. The console preload then fills and submits the pairing form once. Any other sender gets the generic rejection.
6. **Stop:** close the lifeline pipe, wait 3 s, then terminate, wait 2 s, then kill. The same on quit. If the app itself is killed, the pipe closes and the child stops by itself.
7. The demo appears as a built-in entry, `Local demo (fake devices)`, that is not written to `profiles.json`. The event `already_running` is shown as "A local host is already running".

### 5.10 Hosts without the bridge hook

A capture host on `a721010` serves the M3 page without `bridge.js`. If the page has not published a status 2 s after it finished loading, the console preload starts its **page adapter**. The adapter uses only contracts frozen in §2. It stops for good as soon as the page publishes a status of its own. On the pairing page, where `/api/state` answers 401, it reports `link: "pairing_required"`.

| Need | How the adapter gets it |
| --- | --- |
| Status, every 750 ms | A same-origin `GET /api/state` from the preload, exactly as the page itself does at connect: `session`, `release_status`, `modes`, `capture.fps`, `stream.fps`, `capture.frame_age_ms`, `held`. `rtt_ms` is the duration of that request. `features` is `[]` |
| Role | The text of `#role` equals `Controller` |
| `can` | Whether `#session-emergency`, `#session-pause`, `#session-takeover` exist and are enabled |
| `emergency_release` | Click `#session-emergency` if enabled, otherwise `#stop` if enabled, otherwise reply `not_controller` |
| `pause`, `takeover` | Click the matching button if enabled, otherwise reply `unavailable` |
| `display_prefs`, `export_diagnostics` | Reply `unsupported`; the app hides those controls |

Confirmation is weaker and is labeled as such. After the click the adapter polls `/api/state` every 100 ms for up to 1000 ms. If `release_status` is `sent`, `held` is zero and the session is `idle`, `stopping`, `stopped` or `fault`, the strip shows `Host state after STOP: release sent (observed, not acknowledged)` followed by the engine line of §5.6. Otherwise the fallback runs. Assumption A-2, verified by test T-E12: a sandboxed preload can make that same-origin request with the view's cookie.

### 5.11 Channels

| Channel | Sender | Kind | Payload |
| --- | --- | --- | --- |
| `profiles:list`, `profiles:save`, `profiles:delete`, `profiles:probe` | Shell view | Request | Profile fields of §5.4 |
| `connect:open`, `connect:close` | Shell view | Request | A profile `id`, or an origin for a one-time connection |
| `stop:press` | Shell view | One-way | None |
| `window:set` | Shell view | Request | `fullscreen`, `compact` as booleans |
| `diag:export` | Shell view | Request | None |
| `demo:start`, `demo:stop` | Shell view | Request | None |
| `status:update`, `stop:state`, `connect:state`, `demo:state` | Main to shell view | One-way | Validated display data |
| `console:status` | Console view | One-way | Status of §4.8 |
| `console:reply` | Console view | One-way | Reply of §4.8 |
| `console:command` | Main to console view | One-way | Command of §4.8 |
| `demo:code` | Console view | Request | None; answers under §5.9 item 5 only |

## 6. Test plan

### 6.1 Zero-regression gate

Run before and after every phase of §8. The gate fails if any file listed as frozen in §2.1 differs from `a721010`.

| # | Command | Required result | Status on `a721010` here |
| --- | --- | --- | --- |
| G-1 | `git diff --exit-code a721010 -- server/session.py server/engine.py server/capture.py server/devices.py examples web/pair.html server/tests/test_app.py server/tests/test_cli.py server/tests/test_devices.py server/tests/test_session.py server/tests/test_safety.py server/tests/test_local_host.py server/tests/browser.py tests_browser/audit.py tests_browser/logic.test.cjs tests_browser/mock_host.py tests_browser/run.sh` | No output | — |
| G-2 | `python -B -m unittest discover -s server/tests` | The 69 existing tests from `test_app`, `test_cli`, `test_devices`, `test_session`, `test_safety` and `test_local_host` pass; only the 4 existing skips on Windows | **Measured: 69 run, 4 skipped, OK** |
| G-3 | `python -B -m examples.local_host` | Prints its success line, exit code 0 | **Measured: pass** |
| G-4 | `node --test tests_browser/logic.test.cjs` | 9 tests pass | **Measured: 9 pass** |
| G-5 | `scripts/test_browser.sh` (runs `server.tests.browser`) | Every `PASS` line, including "no page or console errors" | Not run: no Chromium runtime here |
| G-6 | `tests_browser/run.sh` (runs `tests_browser/audit.py`) | Every `PASS` line | Not run: no Chromium runtime here |
| G-7 | `pip check` | No broken requirements | **Measured: pass** |

G-5 and G-6 MUST be run on the Linux capture host or in CI before any phase is merged.

### 6.2 New server tests

**`server/tests/test_logs.py`**

| # | Test |
| --- | --- |
| T-L1 | Lines equal the old formatter's output byte for byte; 100 records keep their order |
| T-L2 | With an unread pipe as destination, 5000 log calls return in under 1 s in total, none takes longer than 50 ms, and lines are counted as dropped |
| T-L3 | After the reader drains, exactly one `log_dropped` line precedes later lines; every line is JSON with exactly `level` and `event` |
| T-L4 | A process whose writer thread is blocked on a full pipe still exits with code 0 within 3 s |
| T-L5 | A closed destination never raises |
| T-L6 | **B8 regression.** Real server process, error output piped and never read after `ready`: 1000 paced `release_all` commands are all answered with `released`, and `/api/pair` and `/api/state` still answer afterwards |

**`server/tests/test_key_sequence.py`**

| # | Test |
| --- | --- |
| T-K1 | `duration()` vectors: one key at 30/16 is 46; three keys at 50/16 is 98; 32 single keys at 30/16 is 1472; 32 four-key steps at 30/16 is 3008 |
| T-K2 | `parse()` table: identifier missing, boolean, 0 and 2^53; 0 and 33 steps; empty step; five keys; a key repeated in a step; unknown code (`unsupported_key`); hold and gap at 15 and 251; non-integer values; an extra member; nominal 4000 accepted and 4001 rejected |
| T-K3 | Scheduler on integer time: edge order, reverse-order release, every minimum delay, a late call shifting all later edges, completion after the final gap, `steps_done` |
| T-K4 | Simulated clock: edges reach the fake sink in order, `relay.held` follows, the result is `ok`, and no release is written on normal completion |
| T-K5 | Never more than one edge per iteration |
| T-K6 | **Deadman independence (K-2).** Heartbeats stop during a sequence: the controller is released at `deadman_ms`, the sink is neutral, and `_last` was never written by an edge |
| T-K7 | A 110 ms stall before an edge releases with `deadman`; the edge is not executed |
| T-K8 | `key`, `mouse_button` and `wheel` each abort: one release, the trigger never reaches the sink, result reason `input` |
| T-K9 | `mouse_move` in both modes is dropped and the sequence completes |
| T-K10 | `release_all` aborts with reason `released` and is answered as before |
| T-K11 | Admission: viewer `read_only`; second sequence `busy`; held key `input_held`; undelivered result `busy` |
| T-K12 | A sink that raises on an edge fails the relay closed exactly like a manual edge |
| T-K13 | Real time with the fake engine: `session_active` in `starting`, `running`, `paused`, `stopping` and `fault`; an accepted `start` aborts before `starting` is published; `emergency_release` aborts |
| T-K14 | `/api/state` and `hello` carry `features` and `sequence`; `session`, `modes` and `held` keep their exact member sets; with no sink `features` is empty |
| T-K15 | Over a real socket: acknowledgement then result; viewer and session answers; a malformed message closes the socket as before; a disconnect mid-sequence leaves nothing held |
| T-K16 | A scripted M3 conversation that never sends `key_sequence` receives only the message types of `a721010` |

**`server/tests/test_proxy_lifeline.py`**

| # | Test |
| --- | --- |
| T-P1 | `--public-host` table: accepts `console.example.net`, `host.example-net.ts.net`, `bench.lan`, and lowercases; rejects `10.0.0.5`, `127.1`, `0x7f.1`, `[::1]`, `localhost`, `example`, a label starting with a hyphen, a 64-character label, a 254-character name, a port, a scheme |
| T-P2 | Refused together with `--tunnel`, and on platforms other than Linux |
| T-P3 | **I6.** Five failed proxied attempts, the sixth proxied attempt gets 429, then a correct direct loopback attempt gets 200. Forged `CF-Connecting-IP` and `X-Forwarded-For` create no new bucket |
| T-P4 | With `proxy` false, 512 distinct sources and the old two-argument call behave exactly as on `a721010` |
| T-P5 | Two `X-Forwarded-Proto` values, the value `http`, and a non-loopback peer are each refused |
| T-P6 | `Origin: https://NAME` is accepted for `/ws` and POST; `http://NAME` is refused |
| T-F1 | With `--lifeline-stdin`, closing the pipe stops the server with exit code 0 within 3 s; all error output is JSON; the last event is `stopped`; the connection file is gone |
| T-F2 | A process whose lifeline thread is still blocked in `os.read` exits with code 0 and writes nothing to error output |
| T-F3 | Without the flag, an input that is already at end of file does not stop the server |

### 6.3 New web tests

**`tests_browser/extras.test.cjs`** — run with `node --test "tests_browser/*.test.cjs"`, which also runs the unchanged `logic.test.cjs`.

| # | Test |
| --- | --- |
| T-W1 | `textToSteps` for all 95 printable characters, line feed and tab; CR handling; the position of the first unsupported character; the 1024 cap |
| T-W2 | `chunks` never exceeds 32 steps or 4000 ms; the duration function matches the vectors of T-K1 |
| T-W3 | Every key code in the combo table and the layout table is in a fixed copy of the host key list |
| T-W4 | `viewBox` for the three modes; with each result, `framePoint` maps the center to (0.5, 0.5) and the corners to the corners |
| T-W5 | `ConsoleDiag.snapshot` fed with planted markers (an address, a code-like string, a cookie-like string, unknown members) returns none of them |
| T-W6 | The bridge status builder returns exactly the member set of §4.8; `display_prefs` ignores invalid members; unknown commands answer `unsupported` |
| T-W7 | The M3 exports of `app.js` are still exactly the seven of §2.3 |

**`server/tests/browser_extras.py`** — Chromium against the real server with fake devices, started by `scripts/test_browser_extras.sh`.

| # | Test |
| --- | --- |
| T-X1 | The four scripts are requested when `/api/state` has `features`; with the member removed, none is requested and the page matches M3 |
| T-X2 | `Ctrl+Alt+Del` produces six fake-sink edges in order with the hold respected; nothing is held afterwards; focus stays on the surface and no `release_all` is sent |
| T-X3 | Pasting `Hello, World!` and a line feed produces the expected edges; the textarea is empty afterwards |
| T-X4 | Esc during a paste, and window blur during a paste, each stop it: sink neutral, no further chunk |
| T-X5 | For a viewer, and during a session, the combo bar and paste are unavailable and no `key_sequence` is sent |
| T-X6 | In `Fit`, `1:1` and `Fill`, at two window sizes, a click on the image center reaches the sink as (0.5, 0.5); no horizontal overflow at 320, 390, 1024 and 1280 pixels with the layer visible |
| T-X7 | Overlay values and the four release badge texts; the alert chip on an engine fault and on a dropped connection |
| T-X8 | The exported snapshot contains neither the origin, the pairing code nor a cookie value |
| T-X9 | No cookie, `localStorage` or `sessionStorage` writes; no console errors; only same-origin and `data:` addresses |
| T-X10 | In a browser `ConsoleBridge.active` is `false` |

### 6.4 Desktop tests

**Unit, `desktop/tests/*.test.cjs`**

| # | Test |
| --- | --- |
| T-D1 | Profile validation: tunnel addresses refused; credentials, paths, queries, fragments and non-loopback `http:` refused; nickname and count limits; unknown members dropped; the saved file has no member outside the schema |
| T-D2 | Status validation and freshness: an invalid status counts as none; 3 s without one gives `unknown` and a leave-fullscreen signal |
| T-D3 | STOP machine: confirmed path; each failure cause leads to the fallback; the 1000 ms limit; disabled with exactly "This app is not in control" for a viewer; a second press runs the fallback; no STOP text contains `safe` or `released` |
| T-D4 | Reconnect delays 1, 2, 4, 8, 15, 15 s, and an immediate attempt on `reachable` |
| T-D5 | Connection file parser with CRLF and LF, a wrong address, a wrong code; environment builder returns exactly the variables of §5.9 per platform |
| T-D6 | Diagnostics merge drops everything outside the allowlist |
| T-D7 | Every channel payload validator accepts its valid form and rejects wrong types, extra members and oversize values |

**Security lint, `desktop/tests/lint-security.test.cjs`**

| # | Test |
| --- | --- |
| T-S1 | No file under `desktop/` (outside tests and dependencies) contains `enableBlinkFeatures`, `openExternal`, `openPath`, `executeJavaScript`, `eval(`, `new Function`, `capturePage`, `desktopCapturer`, `setCertificateVerifyProc`, `certificate-error`, `ignore-certificate-errors`, `persist:`, `registerFileProtocol`, `file://`, `webviewTag: true`, `nodeIntegration: true`, `contextIsolation: false`, `sandbox: false` or `webSecurity: false` |
| T-S2 | Every window or view is created with preferences from the factory |
| T-S3 | Every channel name used with `ipcMain` or `ipcRenderer` is in the table of §5.11, and every request handler calls the sender check |
| T-S4 | `package.json`: exact versions, `"setup": "install-electron"`, no `postinstall`, and no file named `ensure-electron.js` |

**End to end with the real Electron binary on Windows 11, `desktop/tests/e2e/*.spec.cjs`**

| # | Test |
| --- | --- |
| T-E1 | The app starts, the self-check passes, and the console page sees neither `require` nor `process` |
| T-E2 | Demo launcher: the child starts, pairing completes, role is `Controller`, video is visible; the child stays responsive after 60 s of periodic STOP presses with its error output drained |
| T-E3 | STOP during a fake session: `Host release sent`, then `Engine stopped`; the fake sink is neutral |
| T-E4 | With replies suppressed by a test-only switch (honoured only when not packaged), the view is destroyed after 1000 ms and the host reports no controller and nothing held |
| T-E5 | A second window in the read-only role: STOP is disabled with the exact text and the shortcut sends nothing |
| T-E6 | With page timers frozen by a test-only switch, status becomes `unknown` after 3 s and fullscreen ends |
| T-E7 | `window.open`, navigation to another origin, a camera request, a clipboard read and a request to another origin are all refused |
| T-E8 | A tunnel address cannot be saved; after a paired session `profiles.json` holds no code or cookie; after a restart the host asks for pairing again |
| T-E9 | **A-1.** Window blur makes the page report input not live within 300 ms, and a running fake session stops |
| T-E10 | A simulated screen lock sends `pause` to a running session |
| T-E11 | Quitting the app stops the demo child within 5 s; killing the app process stops it within 5 s through the lifeline |
| T-E12 | **A-2.** Against a host started from a clean checkout of `a721010`: the adapter publishes status, STOP works through the page's own button, and the strip uses the "observed" wording |
| T-E13 | Opening DevTools in a development run does not trip the self-check |
| T-E14 | Two export requests show one dialog; the saved file passes the redaction scan of T-W5 |

### 6.5 Not verified in this document

Chromium suites G-5 and G-6; anything on Linux, macOS or physical devices; every Electron behavior in §5 (the Electron facts in the research document were measured in an earlier pass with version 45.8.2 and not repeated); assumptions A-1 and A-2.

## 7. Handoff notes and questions for the capture-host session

### 7.1 Compatibility guarantee

1. This branch is `a721010` plus three documents. No code file differs.
2. An implementation of this specification edits no file in the frozen list of §2.1 and passes gate §6.1 unchanged.
3. A client written for `a721010` sees no difference on a version 3 host: same messages, same members, same order, same timing. New members appear only at the top level of `hello` and `/api/state`, and new message types are sent only in answer to `key_sequence` (E-1 to E-4).
4. A version 3 client and the desktop app work with an `a721010` host: they send nothing new unless the host advertises it, and the app falls back to the page adapter (§5.10).
5. A host application that builds `Console(sink, source, engine=adapter)` needs no change. `key_sequence` is manual input: it is refused with `session_active` in exactly the states in which a manual key is refused, and it calls only `sink.key()` on the relay thread.

### 7.2 Measured findings on `a721010`

All on Windows 11, CPython 3.13.17, with private copies outside the repository. The scripts were temporary and are not part of the repository.

| # | Finding | Measurement |
| --- | --- | --- |
| H-1 | **A blocked log stream takes control down and then freezes HTTP (B8).** | Real server process, error output piped and not read after `ready`. 89 `release_all` commands were confirmed. On the next one the relay thread blocked in its log call, which sits after the sink release in `Relay._clear`. `relay.call` timed out after 1 s and failed the relay closed; the client got `error` with code `unavailable` and the socket closed. `/api/state` then answered 200 with `controller.available: false`. A new pairing attempt then never returned, and `/api/state` stopped answering too, because the event loop blocked on the `pair_<status>` log line. Fixed additively in §3.1 |
| H-2 | **The pairing bucket cap can lock out the local operator in tunnel mode (related to I6).** | `Pairing.limited` on `a721010`: 512 attempts from 512 distinct `CF-Connecting-IP` values were all admitted and left 512 buckets; the next **direct loopback** attempt was then limited, because a new source is refused while 512 buckets exist. Each bucket lives 60 s. Not changed here; see D5 |
| H-3 | Tunnel-host requests without `CF-Connecting-IP` share the loopback bucket. | Five such attempts, then a direct loopback attempt: limited. A real tunnel edge always sets the header, so this matters mainly for a generic proxy, which §3.2 handles with its own bucket |
| H-4 | **Threads blocked in standard streams stop a clean exit.** | A daemon thread blocked in `sys.stderr.write` on a full pipe: the process had not exited after 6 s. The same thread using `os.write(2, …)`: exit code 0. The review measured the input-side equivalent (I7). Both new threads in §3.1 and §3.3 therefore use raw descriptors |
| H-5 | **A session can start, and keep running, with nobody watching (B9).** | `start` with no stream open: `capture_unavailable`, as intended. `start` while only **another** paired browser's stream was open: accepted. `start` 1.3 s after the last stream closed, with zero viewers: accepted, because capture stays ready for about 2 s. Three seconds later the session was still `running` with zero viewers, kept alive by `capture.keep_alive`. See D1 |
| H-6 | Relay loop period on Windows. | 71.0 iterations per second with an idle controller (14.1 ms), consistent with the 15.6 ms timer step measured in the review. The 5 ms queue timeout is not reached on Windows. §3.4.4 allows for it |
| H-7 | Baseline. | 69 tests, 4 skipped, all passed; the example passed; 9 Node tests passed; `pip check` clean |
| H-8 | Strict parsing leaves no room for client-side negotiation. | `parse()` rejects a `hello` with an extra `features` member and rejects a `key_sequence` message, both with `invalid`. Hence rules E-1 and E-2 |

### 7.3 Discussion items — nothing here is changed by version 3

| # | Question | What `a721010` does | Suggestion |
| --- | --- | --- | --- |
| D1 | Should `start` and `resume` require the **controller's own** live view, and what should happen when it disappears during a session? | Any stream satisfies `capture_ready()`, including another browser's, and for about 2 s after the last one closes (H-5) | Require a frame delivered within 2 s on a stream with the controller's session token, with a new rejection reason such as `no_live_view`; and pause after 5 s without one. `Console.summary` already performs that lookup. Not done here because it changes M3 admission, and the existing `SessionSite` tests start sessions with no stream open |
| D2 | One deadman or two? | One `deadman_ms` (800 ms, 250–2000) covers manual input and sessions. That is the stricter choice | Keep it. If sessions in throttled background tabs become a need, add a separate, longer limit for sessions rather than raising the manual one. The desktop app disables throttling and does not need it |
| D3 | May a paired **viewer** trigger an emergency release? | No: `read_only`, asserted by `test_auth_viewers_and_broadcast` | Confirm that this is the intended final policy. All paired browsers share one code and one trust level, and a stop is the safe direction, so allowing it is defensible. The app's disabled button and its text "This app is not in control" assume today's answer and would change with it |
| D4 | Should loss of focus stop a running session when the console runs inside the desktop app? | Yes, everywhere: blur sends `release_all`, which interrupts the session | Keep it for browsers. For the app, where STOP on the strip and the global shortcut stay available, consider letting blur pause only manual input. This needs a host-visible distinction and belongs to the capture-host session |
| D5 | The 512-bucket cap (H-2). | A new source is refused while 512 buckets exist, including the local operator | Exempt direct loopback requests from the cap, or reserve one bucket for them. One condition in `Pairing.limited` |
| R1 | Engine isolation (B1). | The adapter runs in the server process; a blocking or lock-holding call delays the relay thread, and a 110 ms stall releases the controller | Keep real engine work in a separate process and make the adapter a thin, non-blocking proxy to it. `HOST_INTEGRATION.md` already requires that the coordinator never waits on the engine in `tick()` or `release()`; this extends the same idea to computation |
| Q-F | License. | Still undecided (`ROADMAP.md` M5) | Decide before any build of the desktop app is distributed. Electron and Chromium bring their own notices |

### 7.4 Remote route recommendations

In order of preference for the link between the capture host and the operator laptop. The service stays on loopback in all of them.

| Route | Server flag | App profile | Notes |
| --- | --- | --- | --- |
| Mesh VPN with a local HTTPS front on the capture host | `--public-host <name>` | `https://<name>`, label `tailscale` | Preferred. No third party in the data path, a certificate the laptop already trusts, a stable name that can be saved |
| LAN or point-to-point VPN with a local TLS reverse proxy | `--public-host <name>` | `https://<name>`, label `lan_https` | Needs a certificate the laptop trusts; the app never overrides certificate errors |
| SSH local port forward | None | `http://127.0.0.1:<port>`, label `local` | Zero server configuration when both ports match; good for a single operator |
| Temporary HTTPS tunnel | `--tunnel` | One-time connection only | Short supervised sessions only. The address cannot be saved, and the provider can see traffic |

In every route the capture host owner should check: the proxy overwrites `X-Forwarded-Proto`; `/stream.mjpg` is not buffered; idle timeouts exceed 10 s for the socket; and the pairing code is read at the capture host, never sent over the same channel as the address.

### 7.5 Points an implementer must not get wrong

1. **Focus loss stops sessions.** `release_all` is sent on Esc, STOP, blur, a hidden page and unload, and it interrupts a running or paused session. Do not add anything that moves focus away from the console page during a session.
2. **`session_ack` for `emergency_release` arrives before the engine has stopped.** `ok: true` with `release_status: "sent"` means the host wrote a neutral report. The session is then `stopping`. Only a later `stopped` means the engine confirmed; `fault` with `release_failed` or `release_timeout` means it did not.
3. **No acknowledgement arrives when the sink fails.** The client gets `error` with code `unavailable` and a closed socket. Treat error, close and timeout alike as failure.
4. **`release_status: "failed"` is latched** until the process restarts, and `controller.available` is then false. `release_all` does not clear a `fault`; `emergency_release` does when the engine confirms.
5. **A viewer's `session_ack` has no `release_status` member.** Do not read it as "unknown".
6. **Command identifiers** increase per socket and start again on a new socket. Sequence identifiers are separate and only echoed.
7. **A ready socket is closed after 10 s of silence**, and the deadman is 800 ms by default. Heartbeats must not depend on a throttled timer.
8. **The client `hello` is fixed.** One extra member disconnects the client on `a721010`.
9. **`relay.deadman_ms` is read on every iteration**, and sink methods are looked up on every call. Tests change both while the relay runs.
10. **Never sleep on the relay thread.** The fake coordinator in `examples/local_host.py` discards engine edges older than 110 ms, and the relay itself releases after a 110 ms stall.
11. **Never write log lines, or read input, through Python's buffered standard streams from a daemon thread** (H-4).
12. **The page stores nothing.** The existing browser tests assert empty cookies and storage after pairing.
13. **`key_sequence` must never restart the deadman clock** (K-2), and every release must end it (§3.4.5).

### 7.6 What the open-source study contributes

Details and sources are in [OPENSOURCE_RESEARCH.md](OPENSOURCE_RESEARCH.md). The points that shaped this document:

1. Every hardware IP-KVM project studied keeps the controlled machine free of software. That matches rule S-0, and it is why the software remote-desktop and stream-host projects contribute ideas for the operator link only.
2. Exact key timing belongs on the host. The projects that offer shortcuts and text entry pace them on the host, bound them (1024 characters, or 25 s), and let a cancel overtake the work it cancels. `key_sequence` follows that, with one difference: text is converted to key codes on the client, so the host never holds text.
3. Held input is a lease. The most careful project refuses late renewals instead of extending a hold. `main` already has this in its deadman and stall rules; version 3 only makes sure sequences cannot renew the lease.
4. A neutral report on every change of control is common practice. `main` goes further by reporting whether the write happened (`release_status`), and the desktop app builds its wording on exactly that report.
5. MJPEG is the right mandatory baseline: bounded, latest frame wins, and it survives every access path. H.264 over a WebSocket is the first candidate if bandwidth becomes the problem; WebRTC only for LAN or VPN routes.
6. Electron was chosen because it is the only shell that builds on the operator laptop today, ships the engine the console is tested with, and has a checkable hardening list. All hardware IP-KVM code studied is under copyleft licenses except one project, so only patterns were adopted and no code was copied.

## 8. Implementation order

Each phase ends with gate §6.1 plus its own tests. Phases 1 to 3 are independent of the desktop app and can be reviewed and merged on their own.

| Phase | Content | Tests |
| --- | --- | --- |
| 1 | `server/logs.py`; `--lifeline-stdin`; `--public-host` and the `proxy` bucket | T-L, T-P, T-F |
| 2 | `server/sequence.py`; relay seam; `key_sequence` in `protocol.py`, `relay.py`, `app.py`; `PROTOCOL.md` section | T-K |
| 3 | `ConsoleCore`; `keys.js`, `hud.js`, `diag.js`, `bridge.js`; markup and style | T-W, T-X |
| — | **Review checkpoint with the capture-host session**: wire additions, the seam, items D1 to D5 | — |
| 4 | `desktop/`: security core and lint first, then profiles and connection, then STOP, then the demo launcher and ergonomics | T-D, T-S, T-E |
| 5 | Documentation: `PROTOCOL.md`, `SECURITY.md` (proxy mode), `README.md`, `web/README.md`, `VERIFICATION.md`, `ROADMAP.md` | — |
