# Design review — remote console v2

> **Historical record.** This review audited revision 1 of the earlier specification at commit `2e24d7c`, before the capture host's M2 and M3 work reached `main`. The body below is kept unchanged as an empirical record; section and line references point at that revision, not at the current file.
> The current status of every finding against the M3 baseline (`a721010`) is listed in [ARCHITECTURE_SPEC.md](ARCHITECTURE_SPEC.md) §2.6, and the findings re-measured on that baseline are in its §7.2.

Independent review of [OPENSOURCE_RESEARCH.md](OPENSOURCE_RESEARCH.md) and [ARCHITECTURE_SPEC.md](ARCHITECTURE_SPEC.md) at commit `2e24d7c`, checked against the M1 code, tests and documents in this repository. Line numbers refer to the specification at that commit unless a file is named.

## Verdict

**`REVISE_BEFORE_IMPLEMENTATION`** — 10 blocking findings, 16 important findings.

The overall design is sound and should be kept: one relay thread as the only sink caller, one authority value, a neutral barrier on every change, an epoch-stamped lease, additive wire changes behind feature negotiation, and an app that loads the host's own page. M1 compatibility is well handled and the research document is accurate.

The blocking findings are places where a safety claim is not true as written, or where two normative statements cannot both be satisfied. All of them can be fixed by editing the specification. None needs a redesign, and B1 makes the work smaller.

The five that matter most:

1. **An emergency release can be undone.** Arming the engine is unconditional, so an arm command queued just behind an emergency re-enables engine input after the operator has seen "confirmed" (B3).
2. **Engine code can stop the relay thread.** Result callbacks run on it, a burst of calls disables control until restart, and ordinary busy threads in the same process trip the 110 ms stall rule (B1, B2).
3. **The controller's own commands can cost it the slot.** Waiting for a slow command stops heartbeats and STOP from being read (B4).
4. **The operator can be told "released" when it is not true** (B5, B6).
5. **3000 ms is too long.** Use 1500 ms, and enforce engine liveness on the relay thread (B7).

### Answers to the audit questions

| Question | Answer |
| --- | --- |
| Can any code path block the relay thread near 110 ms? | Yes, four: result callbacks (B2), interpreter-lock contention from in-process engine code (B1), log writes (B8), and slow sink writes. The last is already bounded by the write timeout and the stall re-check. |
| Is 3000 ms of supervisor silence safe? | No. Use 1500 ms by default and 3000 ms as the maximum (B7). |
| Is the relay thread fully isolated from an engine hang? | No. In-process code cannot give that guarantee (B1). |
| Is `FramePort` in M2 clean? | No. It is not needed by M2 and conflicts with the M4 plan. Remove it (B1). |
| Is latching `fault` while allowing manual input right? | Yes. Accept as designed. |
| Is an immediate input cut on `stop` right? | Yes. Accept as designed. |
| Who may trigger `emergency_release`? | Controller only for M2, as the brief says. The roadmap's M3 wording differs and must stay visibly open (Q-A). |
| Is "some stream is open" enough to start? | No. Require the controller's own live stream (B9). |
| Does closing the console view release a hung page's connection? | Yes. Measured: the socket closes in about 5 ms even when the page is stuck in an endless loop. |

### How findings were checked

**Measured** means I ran it on Windows 11 with CPython 3.13.17, Node 24.23.0 and Electron 45.8.2, using copies outside the repository. **Reasoned** means it follows from reading the specification and code, and was not run. Nothing was measured on Linux or on physical devices. The appendix lists the experiments.

---

## Blocking

Each item must be resolved in `ARCHITECTURE_SPEC.md` before implementation starts.

### B1. In-process engine code cannot be isolated from the relay thread

**Where:** §4.10 contract item 1 (line 449), `FramePort` (428–437), §4.12, INV-24, INV-32, Q2, Q3.

**Problem.** The specification says every engine failure ends in a revoked lease. That does not hold for external code in the server process:

- Adapter calls run on the event loop. If one blocks, no loop timer fires, so none of the engine timeouts in §4.6 can expire and `emergency_release` cannot be read. The engine's own threads can keep sending input through `InputPort`, which bypasses the loop. The only remaining bound is the 3000 ms silence limit.
- All Python threads share one interpreter lock, so engine work delays the relay thread directly.

**Evidence (measured, unmodified M1 relay).**

| Load in the same process | Relay loop period | Effect |
| --- | --- | --- |
| None | 15.6 ms median | Normal |
| One busy Python thread | 31 ms median, 96–110 ms maximum | At the edge of the stall rule |
| Two busy Python threads | Up to 175 ms | Controller revoked by the stall rule in 4 of 4 runs |
| One C call holding the lock for 711 ms | No iteration for 711 ms | A held key stayed held for the whole time |

Linux has finer timed waits, so busy threads should hurt less there. A call that holds the lock stalls any platform. During such a stall only the bridge firmware watchdog protects the source display seat.

`FramePort` is also leaky. It hands out arrays shared with the capture thread, "do not retain" cannot be enforced, and `ROADMAP.md` M4 says the engine receives "sanitized triggers/state", not frames.

**Resolution.** M2 only requires an injectable fake engine, so narrow this round:

1. Keep the adapter interface and `FakeEngine`. The fake may run on the event loop because it is this repository's own non-blocking code.
2. Remove from this round: `loader.py`, `--real-engine`, `SESSION_ENGINE_*`, the `external` engine mode, `FramePort`, `FrameView`, `RunContext.frames`, the `capture.py` change, T-H6 and INV-31.
3. Add this rule to §4.10: "An engine that is not part of this repository MUST run in a separate process. Its adapter MUST be able to terminate that process, and MUST do so when `abort()` exceeds its timeout."
4. If the owner needs a real engine in this round, the subprocess adapter is the minimum acceptable form.

### B2. The `InputPort` contract can block or disable the relay

**Where:** `InputPort` (419–426), §4.15 command table (591–597), research A3.

**Problem and evidence (measured, unmodified M1 relay).**

- **Callbacks run on the relay thread.** `concurrent.futures.Future` runs its done-callbacks in the thread that sets the result. A callback that slept for one second ran on `control-relay`, stopped every tick and kept two keys held.
- **A burst disables control until restart.** The shared queue holds 52 entries and M1 treats overflow as a permanent failure (`server/relay.py:49`). 200 un-awaited calls set `relay.failed` and closed the sink.
- **Emergency waits its turn.** The queue is first-in first-out, so an emergency sits behind queued engine input. "Within one relay iteration" is not true.

**Resolution.**

1. Replace the returned `Future` with an `InputTicket` offering only `done()`, `result()` and `wait(timeout)`. It MUST NOT accept callbacks. Results are `ok`, `busy`, `revoked` or `unavailable`.
2. Give the relay two bounded lanes under one condition variable: a control lane for everything M1 sends plus manager commands, and an engine lane of 32 entries. The relay always empties the control lane first.
3. A full engine lane returns `busy` and never sets `failed`. Every barrier empties the engine lane and resolves its entries to `revoked`.

**Tests:** a slow ticket consumer does not delay ticks; 1000 rapid engine calls leave the relay healthy; an emergency behind a full engine lane is the next command executed.

### B3. Arming the engine is unconditional, so a cut can be undone

**Where:** `("authority", target, guard)` (593), contract item 5 (453), `EngineEvents` (439–444), INV-25, INV-27.

**Problem.** The emergency barrier runs outside the manager lock. If `engine.start()` has just returned, the relay queue can hold `emergency` followed by `authority engine`. The relay confirms the release, then arms the engine. The same order after a controller disconnects can arm a lease that the next controller's presence makes usable.

Events have the same gap. They are attached once per server, so a late `finished()` or `heartbeat()` from an earlier run can end a new run or hide its hang.

**Evidence (measured on a literal model of R2, R4 and §4.15).** Emergency returned `confirmed`; the next engine key press returned `ok` and reached the sink.

**Resolution.**

1. `authority` accepts only `manual` and `none`.
2. Add `("arm", expected_epoch, owner)`. It runs the barrier and sets `engine` only if `epoch == expected_epoch`, `guard` is true, `authority` is `none`, and the relay's `owner` is the given peer. Otherwise it changes nothing and returns `revoked`. The manager passes the epoch returned by the barrier that entered `starting`.
3. Every `start` and `resume` creates a new `RunContext`. Its port receives an epoch once, at arming, and is never re-armed.
4. Move events into the context as `run.events` and remove `attach()`. The manager ignores events from any context that is not the current one.

**Tests:** queue `emergency` then `arm`, and `detach`, `hello` from another peer, then `arm`; both must return `revoked` with an untouched sink.

### B4. Commands handled in the socket reader starve heartbeats and STOP

**Where:** §4.3 steps 4–6 and line 194, §4.4 `stop` in `fault`, §4.7 check 4.

**Problem.** M1 reads and handles one message at a time per socket (`server/app.py:266`). The specification lets a command wait up to 500 ms for `engine.status()` and up to 1200 ms for `abort()`. During that wait the same socket's heartbeats are not read, and neither is an `emergency_release`. In `fault` the authority is `manual`, so the 800 ms limit applies and the controller loses its slot while resetting the fault. With the permitted `--deadman-ms 250`, `start` has the same problem.

The text also does not say whether the manager lock is held during engine calls. If it is, `stop` during a slow `start` cannot work.

**Evidence (measured).** Heartbeats sent every 100 ms while one command awaited 1200 ms: the controller was released with `deadman` and lost the slot.

**Resolution.** State this processing model in §4.3 and drop the lock:

1. The reader loop awaits only `ws.receive`, its own sends and `relay.call`.
2. For `emergency_release` the reader awaits the relay barrier itself, then hands the command to the manager. All other commands are handed over at once.
3. The manager is a single task that consumes one queue of commands, relay events, engine events and engine-call completions. Engine calls run in child tasks and never hold up that queue.
4. Acknowledgements return through a per-connection outbox that the connection's own loop sends (see I3).

**Test:** with a 1000 ms `abort()`, resetting a fault keeps the controller, and an emergency sent during a slow `start` is confirmed within 100 ms.

### B5. Emergency handling can wedge a run or confirm a release that did not happen

**Where:** §4.3 steps 3–4 (182–187), `release` member (329), `confirmed` (1033), §7.5.2.

**Problem.**

- A repeated identifier runs the barrier, then "do not execute anything else". If a run is active, it stays in `running` with no lease, no authority and no teardown. Reusing an identifier from another command does the same and answers `rejected`.
- A duplicate returns the stored acknowledgement, including the old `release: confirmed` and old snapshot, even if this release failed.
- The app counts any accepted acknowledgement as `confirmed`. An accepted emergency with `release: "unconfirmed"` would show **Released** and skip the fallback.

**Resolution.**

1. An `emergency_release` from the controller always runs the barrier and always starts or converts teardown when the state is active. The command cache never prevents this, and `command_id_conflict` does not apply to it.
2. Its acknowledgement is always built fresh: current `release`, current `session`, and `duplicate` set if the identifier was seen.
3. For other duplicates, `status` and `reason` come from the cache and `session` is always current.
4. The page and app report `confirmed` only for the matching `command_id` with `status: "accepted"` and `release: "confirmed"`, or for `released` when the host has no `session` feature. `unconfirmed` counts as `failed` and triggers the fallback.

### B6. The host answers "released" while the engine still holds input

**Where:** R7 (545), T-A9 (1266), §6.5, INV-21.

**Problem.** Under engine authority `release_all` writes nothing "but is still answered with `released`". The page shows **All inputs released** on any `released` message (`web/app.js:326`). M1 documents teach operators that Esc releases everything, so pressing Esc during a run would show that text while the engine is still holding keys. This contradicts INV-21.

**Resolution.**

1. Under `engine` authority, `release_all` is answered with `error` / `input_locked` and never with `released`. Under `none` the sink is neutral, so `released` is correct. Update R7 and T-A9.
2. The page does not send `release_all` when authority is not `manual`.
3. A single Esc during a run shows: "The session engine still has input. Press STOP or Esc again to end the run."

### B7. The 3000 ms silence limit is too long, and liveness is checked in the wrong place

**Where:** §4.6 (251–264), R6 (543), `engine_liveness_ms`, Q1.

**Problem.**

- When the network drops without closing the socket, STOP cannot arrive and the app's fallback cannot be seen by the host. The silence limit is then the only bound, and the engine keeps sending input for three seconds with nobody able to stop it.
- The main reason given is a background tab that ticks once per second. That needs just over 1000 ms, not 3000. The app disables throttling and needs less.
- The range allows 10 000 ms, which conflicts with the supervised-use rule in `SECURITY.md`.
- `engine_liveness_ms` is 1500 ms although the engine must beat every 250 ms with no network in between. It is checked on the event loop, so a blocked loop disables it.
- The text never says that engine commands must not restart the controller's silence clock. In M1 every accepted command restarts it (`server/relay.py:86`). An implementer who routes engine input through the same path would let the engine keep itself alive.

**Decision.** Keep two limits, with these values and rules:

| Setting | New value |
| --- | --- |
| `supervision_ms` | Default 1500, maximum 3000, never below `deadman_ms`. If the flag is omitted, use the larger of 1500 and `deadman_ms`, so that M1's valid `--deadman-ms 2000` still starts. |
| `engine_liveness_ms` | 750, enforced on the relay thread from a timestamp written by `heartbeat()`. The manager's check remains for states without a lease. |
| Silence clock | Restarted only by messages from the controller's socket and by a completed barrier, after which nothing is held. Engine, manager and sequence activity never restart it. |

The resulting worst cases are 1650 ms after silent loss of the operator and 900 ms after an engine hang. Update the bounds table and T-A5, T-A6 and T-S15. Add a test that continuous engine input with a silent controller is still cut on time.

### B8. A blocked log stream freezes the relay thread

**Where:** §4.16, §7.5.7 (1116), `server/relay.py:74`.

**Problem.** The relay thread writes log lines synchronously to standard error. If the reader stops draining it, the thread hangs inside the logging call. This weakness exists in M1, but the design adds many relay-side events and introduces a launcher that pipes standard error and reads it until "ready".

**Evidence (measured, unmodified M1 server).** With standard error piped and not read after `ready`, 90 `release_all` commands were confirmed. The next one never was. `/api/state` still reported the controller as available.

**Resolution.**

1. The relay thread and event loop only place log records on a bounded in-memory queue. Records are dropped when it is full. A separate daemon thread writes them, and shutdown waits at most one second for it.
2. The line format does not change.
3. The launcher drains standard error for the whole life of the child.

**Test:** 1000 `release_all` commands are all confirmed with standard error piped and unread.

### B9. A run can start with nobody watching

**Where:** §4.7 check 3 and first consequence (285, 290), Q8.

**Problem.** "Starting blind is refused by construction" is not true. Any viewer's stream satisfies the check, and capture keeps running for two seconds after the last stream closes.

**Evidence (measured).** The check still passed for 2.05 s after the last stream closed. When the manager's hold was taken at the end of that window, capture reopened its source and produced no frame for 1.2 s with a simulated device delay, which would turn an accepted `start` directly into a `capture_stale` fault.

**Resolution.**

1. Insert a check before the current check 3: a stream with the controller's session token has delivered a frame within the last two seconds. `Console.summary` already does this lookup (`server/app.py:170`). The new rejection code is `no_live_view`. Add it to §4.9, `start_blockers` and the page's texts.
2. Apply the same check to `resume`.
3. The manager takes its capture hold before the checks and releases it if the command is rejected.

What should happen if the controller's view disappears during a run is a policy choice (Q-D).

### B10. Normative statements that cannot both be met

| # | Conflict | Resolution |
| --- | --- | --- |
| a | INV-04 says `CF-Connecting-IP` counts "only in tunnel mode". The unmodified test `test_tunnel_origin_and_source_limits` uses the default access mode and requires the header to work. **Measured:** gating on `tunnel` fails that test (429 instead of 200). | "The header is ignored when `access_mode` is `proxy`. Otherwise M1 behavior applies." |
| b | "Any teardown" must finish within `abort_timeout_ms` + 250 ms (275). An operator `stop` may take `stop_timeout_ms` + `abort_timeout_ms` (560). | Two rows: 1250 ms for abort teardown, 4250 ms for operator `stop`. |
| c | `fault` has `manual` authority (168, 563). After a sink failure INV-19 requires `none`. | `input_authority` always reports the relay's real value. After a relay failure it is `none` in every state until restart. |
| d | With no sink or a failed relay nobody can become controller (`server/relay.py:44`, `:79`). So `hid_unavailable`, `unconfirmed` for an absent sink, and resetting a `hid_fault` cannot occur over the wire, yet T-S4 and T-S10 expect them. It is also unclear whether `Console` refuses a fake engine with no sink. | Test these at manager level. The one wire case for `unconfirmed` is a sink that fails during that release; send the acknowledgement before `unavailable` and the close. `hid_fault` clears only by restart, and the page says so. `Console` refuses a fake engine only with a sink that is neither fake nor absent. The command line refuses `--fake-engine` with `--no-hid`. |
| e | §7.7 and §9.2 use `node --test <directory>`. **Measured on Node 24.23.0:** it fails with `MODULE_NOT_FOUND`. | `node --test "tests_browser/*.test.cjs"` and `node --test "tests/*.test.cjs"`. The first form was run and passes 7 tests. |
| f | `EngineError.code`, `failed(code)` and `FakeScript.fail_code` accept many codes, while §4.5 maps every raise and failure to `engine_error`. An engine could report `hid_fault`. | The table wins. Remove `code` from `failed()` and `fail_code`. Only `EngineStatus.reason` carries one of the three readiness codes. |

---

## Important / Recommended

### Before or during server work

**I1. Key-sequence timing is wrong on Windows** (§5.3, 726, 745, 866). The relay loop waits about 15.6 ms on Windows, not "at most 10 ms", and the duration rule ignores the 8 ms between keys. For 32 steps the formula gives 1024 ms and the client gives up at 3024 ms. Measured on a model of the rule: 2176 ms for plain characters, 3144 ms for shifted ones, 5101 ms for four-key steps. A chunk of capital letters would abort. Use:

- `duration = Σ (hold_ms + gap_ms + 16 × (keys in step − 1))`, at most 4000 ms.
- Client timeout: twice the duration plus 2000 ms.
- State that all delays are minimums and that each edge may be one loop period late.
- Wait until the next edge is due if that is sooner than 5 ms, and re-check the stall rule before each edge.
- Consider a 30 ms default hold. NanoKVM paces pasted text at 30 ms per character and PiKVM shortcuts at 50 ms per edge; 16 ms is untested on hardware here.

**I2. Moving the pointer aborts a combo** (747). In absolute mode the operator clicks a combo button and moves back to the display. The first `mouse_move` over it cancels the sequence, which takes about 150 ms on Windows. Drop `mouse_move` during a sequence without aborting. Keys, buttons, wheel and `release_all` still abort. *Reasoned.*

**I3. Define who sends state, and in what order** (§4.8). HTTP and WebSocket snapshots can cross, and `seq` returns to zero when the host restarts.

- Each connection's own loop sends `session_state` when it sees a new `seq`. This gives one writer per socket, combines bursts, and keeps a slow viewer from delaying anyone.
- A client resets its `seq` baseline on every new socket and ignores lower values on the same socket. It uses `/api/state.session` only before the socket opens.
- On the commanding socket, `session_ack` precedes the `session_state` with the same `seq`.

**I4. Adapter calls can overlap** (215–217). `pause` is acknowledged before `engine.pause()` returns, so `resume` can be accepted while it is still running. Allow one adapter call at a time, except `abort()` after cancelling the current one. While `pause()` is pending, reject `resume` with `engine_busy` and leave it out of `allowed`. Skip status polls while another call is pending. Add `close_timeout_ms` of 1000, because `engine.close()` currently has no limit at shutdown.

**I5. The event table is not total** (§4.5). Add rows for: a tick stall under `none` (release, no state change); a refused arm (no change, the pending teardown decides); and a new controller joining and leaving during `stopping` (no change).

**I6. The shared pairing bucket also locks out the local operator** (770, Q14). Proxied requests and direct loopback requests both count as `127.0.0.1`. Measured: five bad codes through the proxy, then the correct code entered on the capture host returned 429. Anyone who can reach the proxy can prevent pairing indefinitely. Use a separate bucket name for proxied requests, and mark `auth.py` as changed. The code itself stays safe from guessing at this rate, and existing sessions are unaffected. Also reject numeric addresses in `--public-host`, and document that the proxy must overwrite `X-Forwarded-Proto`, not append to it.

**I7. `--lifeline-stdin` can crash the server on exit** (771). A daemon thread blocked in `sys.stdin` makes Python abort during shutdown. Measured: exit code 3221225477 and a plain-text fatal error on standard error, which also breaks the log format. Reading the descriptor with `os.read(0, 1)` exits cleanly. Require that, and test an ordinary stop while the pipe is still open.

**I8. The internal surface that unmodified tests need** (§9.7 item 3). Keep these names working:

- `Console`: `app`, `auth`, `relay`, `capture`, `sockets`, `streams`, `errors`, `public_host`, `rotate()`
- `Relay`: `Relay(sink)`, `owner`, `call`, `start`, `stop`, `_thread`
- `Capture`: `viewers`, `latest`, `factory`, `thread`, `join`, `leave`, `jpeg`, `start`, `stop`

The media hub in §5.2 would otherwise break `host.streams`.

**I9. Make relay timing testable without real time.** The current suite is stable: it passed three runs alone and six in parallel. The plan adds many tests with 100 to 150 ms margins on a platform with 15.6 ms waits. Let `Relay` accept a clock and expose one loop iteration as a method. Run T-A1 to T-A11 and T-K1 to T-K5 on a simulated clock, and keep a handful of real-time tests with wide margins.

### Before or during desktop and console work

**I10. Electron setup and self-check.**

- Research §10 says the install step "did not run on this npm version". In fact Electron removed its `postinstall` script in version 42. Version 45 ships an `install-electron` command and downloads on first launch. Use `"setup": "install-electron"`, delete `ensure-electron.js`, and correct the research note and §7.7. Sequence: `npm.cmd ci`, `npm.cmd run setup`, `npm.cmd test`, `npm.cmd start`.
- The start-up self-check would quit the app when a developer opens DevTools. Measured: `web-contents-created` fires for DevTools and its preferences are `null`. Exempt that case only when the app is not packaged.
- "Dropped without a reply" is not possible for request channels such as `console:hello`. Reject them with a generic error and drop only one-way messages.
- Bind `demoCode()` to the demo view itself, not only to its origin. Allow one diagnostics dialog at a time.
- Do not save profiles for temporary tunnel addresses. The name can later belong to someone else, whose page would ask for the pairing code. *Reasoned.*

**I11. The app's emergency button misleads when it is not the controller** (§7.5.2). A viewer's command is refused, so the app falls back to closing its view, on the assumption that the host then releases input and ends the run. That holds only for the controller. Another controller's run continues. When the role is not controller, disable the button and shortcut action and show "This app is not in control". Status also has no expiry, so a hung page leaves the tray showing old state. Require a status message at least once per second, treat three seconds of silence as unknown, and leave fullscreen in that case so that the strip's STOP is visible. *Reasoned.*

**I12. Locking the laptop should pause a run** (1076, Q7). The app keeps sending heartbeats while the screen is locked, so a run continues with nobody able to see it or stop it. The research document rejects unattended input for this reason. Change the default `lock_action` to `pause`.

**I13. Demo launcher details** (§7.5.7). With an empty environment Python cannot open sockets on Windows (measured); it needs `SystemRoot`. List the exact variables: `SystemRoot`, `TEMP`, `TMP` and the three from the scripts. `run/connection.txt` has CRLF line endings on Windows.

**I14. Console page details.** *Reasoned.*

- The header has **STOP** (emergency) and the panel has **Stop** (orderly, with a dialog). Label the panel button **End session**.
- In fullscreen or pointer lock the browser consumes the first Esc, so a double Esc may need three presses. Count leaving either mode as the first press.
- Classic scripts share one global scope, so two files that both declare `const byId` stop the second from loading. Each new file should expose one object only.

### Scope and documentation

**I15. Reduce scope and add a checkpoint.** These parts add risk without serving a requirement:

- `MediaTransport` and `MediaHub` have one implementation. Keep the stream handler where it is and publish only the `transports` list.
- The page's fallback for M1 hosts cannot occur in practice, because the host always serves its own page. Hide features that are missing, and drop the alternative combo path.
- `engine.detail` is the only engine-controlled text on the wire. Remove it, which closes Q19.

Also reorder the phases: server session control, then the session panel, then a **review checkpoint**, and only then key sequences, the rest of the console and the app. That completes the M2 brief before optional work starts.

**I16. Documentation and test-runner gaps.**

- `ROADMAP.md` M3 asks for emergency release "from every authorized view". Do not mark that item done.
- The brief names an `emergency_release` adapter call. State that `abort()` is that call.
- `SECURITY.md` and `README.md` describe manual input only. Extend the authorization and supervision rules to automatic input, and say that permission to view or operate a display does not by itself cover automating it.
- `tests_browser/run.sh` runs only `logic.test.cjs` and is marked unchanged, so the new suites would not run there. `browser_session.py` has no documented command.
- §9.7 item 3 forbids editing test files, while §3 changes `mock_host.py` and `audit.py`. Say that those two may only be extended.

---

## Coverage of the M2 brief

| Requirement in `NEXT_SESSION.md` | Covered | Notes |
| --- | --- | --- |
| Seven states and five commands | Yes | §4.2–4.5; see I5 |
| Command identifiers and idempotence | Yes | Emergency handling needs B5 |
| Acknowledgement or rejection with reason | Yes | Add `no_live_view` (B9) |
| Snapshot in `/api/state`, broadcast on `/ws` | Yes | Ordering needs I3 |
| Only the controller commands, viewers read only | Yes | §4.3, INV-22 |
| Adapter with status, heartbeat, timeout and crash detection | Partly | True for the fake engine; B1 for external code |
| Injectable fake engine | Yes | §4.11 |
| Refuse start without healthy capture, HID or configuration | Partly | B9, B10d |
| Stop and release on each listed failure | Partly | B3, B4 and B7 close the gaps |
| Never mix input sources | Yes | R1–R4, once arming is conditional (B3) |
| Banner, controls, disabled rules, stop confirmation, visible reasons | Yes | See I14 |
| Matrix, authorization, out-of-order, crash, timeout and disconnect tests | Yes | See I9 |
| Browser end-to-end with fake devices | Yes | Linux only; the runner needs I16 |
| Documentation updates | Yes | See I16 |
| No secrets, device paths or target details | Yes | See below |

**M1 compatibility.** The 29 existing tests pass on Windows (4 skipped by design). The version-1 wire format stays compatible because additions are negotiated and M1 clients already handle unknown `error` and `released` codes safely. The risks are B10a and I8.

**Wording and secrets.** Both documents were searched for credentials, tokens, addresses, personal paths, device details and target-specific terms. None were found. Example hosts and identifiers are placeholders. "Game-stream" appears only to describe two public projects.

**Research accuracy.** This was a spot check against upstream sources, not a full audit. It covered the licenses of eight projects, paste pacing and limits, shortcut timing, keep-alive timings, queue size, streamer options, write timeout, socket re-check interval, the One-KVM license mismatch, the Sunshine repository move and the bundled Electron versions. All were correct. The Electron installation note is the only error found (I10).

**Desktop security.** The configuration in §7.3 matches the framework's published checklist on isolation, sandbox, Node integration, navigation, popups, permissions, requests, sender checks, a custom local scheme and fuses. Two checklist items are not named and should join the lint in T-D9: `enableBlinkFeatures` and `shell.openExternal`. A hostile or redirected page can at worst publish false status, falsely confirm a command, change four display preferences and request a save dialog. It cannot reach files, processes or other hosts through the bridge.

---

## Open Questions for the Other Session

These are policy choices for the owner. Each has a recommendation, so none has to delay the specification edits.

| # | Question | Recommendation |
| --- | --- | --- |
| Q-A | May any paired viewer trigger an emergency release during a run? The M2 brief says controller only; roadmap M3 says every authorized view. (Spec Q6) | Controller only in M2. Allow every paired session in M3: they all share one code and one level of trust, and a stop is the safe direction. |
| Q-B | Is 1500 ms the right limit for losing the supervisor during a run? (Spec Q1) | Yes. A stricter owner can set it equal to the 800 ms manual limit, at the cost of runs ending in background tabs. |
| Q-C | How will the real engine connect, and does it need frames or only signals? (Spec Q2, Q3) | A separate process. Decide between frames and sanitized signals together with M4. |
| Q-D | What happens when the controller's own video stops during a run? | Pause after five seconds without a delivered frame. The specification currently lets the run continue. |
| Q-E | Should the desktop app ship together with M2? | After M2 has been reviewed. It roughly doubles the verification work, and the brief does not require it. |
| Q-F | Which license applies to the repository? (Spec Q20) | Decide before distributing any app build. |

I consider the specification's other questions settled as chosen, except Q7 (I12), Q8 (B9), Q14 (I6) and Q19 (I15). Q12, the global shortcut, still needs a check by hand: registration succeeded, but that does not show that the system delivers it.

---

## What the revision needs

1. Apply B1 to B10 to the specification and update the affected invariants and tests.
2. Apply I1 to I9 in the same edit where practical. They touch the same sections.
3. Start implementation with server session control. I10 to I14 can wait until the console and app phases.

With B1 to B10 resolved as written, I would approve implementation without another full review.

## Appendix: experiments

| Finding | Experiment | Result |
| --- | --- | --- |
| Baseline | Existing suite, 3 runs alone and 6 in parallel | 29 run, 4 skipped, all passed |
| B1 | M1 relay with busy threads and with a long C call | Table in B1 |
| B2 | Sleeping done-callback; 200 un-awaited calls | Ran on `control-relay`, no ticks for 600 ms; relay failed permanently |
| B3 | Model of R2, R4 and §4.15: emergency, then arm | Engine write accepted after `confirmed` |
| B4 | M1 server with one command awaiting 1200 ms | Controller released with `deadman` |
| B8 | M1 server, standard error piped and unread | 90 confirmations, then none |
| B9 | M1 capture after the last stream closes | Fresh for 2.05 s; 1.2 s without frames on reopen |
| B10a | Unmodified test with each gating rule | `tunnel` gate fails; `not proxy` gate passes |
| B10e | `node --test` with a directory and with a glob | Directory fails; glob passes |
| I1 | Model of sequence pacing on the M1 loop | 2176, 3144 and 5101 ms against a computed 1024 ms |
| I6 | Five bad proxied attempts, then a correct local one | 429 |
| I7 | Two ways of reading standard input at exit | `sys.stdin` crashes; `os.read` exits cleanly |
| I10 | Electron package contents, upstream change notes, DevTools event | No install script; `null` preferences for DevTools |
| I13 | Python started with an empty environment | Socket error; works with `SystemRoot` |
| Fallback claim (§7.5.2) | Closing the view of a responsive page and of a hung page | Socket closed in 4–6 ms. `closeAllConnections()` alone did not close it |

The experiment scripts were temporary and are not part of the repository.
