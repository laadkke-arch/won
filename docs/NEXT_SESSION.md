# Next session — M2 remote session control

This repository is the **remote console only**. The capture host's local session/routine engine, target configuration and local calibration live outside this repository. Keep all tracked wording generic: capture host, source display seat, operator browser, session engine, HID bridge, remote console. Do not add target names, mechanics, private data, credentials, raw frames, local calibration files, binaries, virtual environments or runtime directories.

## Read first
- `README.md`, `SECURITY.md`, `docs/PROTOCOL.md`, `docs/ROADMAP.md`
- Server: `server/app.py`, `server/auth.py`, `server/relay.py`, `server/protocol.py`, `server/__main__.py`, `server/devices.py`, `server/capture.py`
- Client: `web/index.html`, `web/app.js`, `web/style.css`
- Tests: `server/tests/test_app.py`, `test_cli.py`, `test_devices.py`, `server/tests/browser.py`, `tests_browser/`

## Current baseline (M1)
- Pairing-code auth and HttpOnly sessions, loopback server, MJPEG `/stream.mjpg`, WebSocket `/ws`, single controller with viewer isolation, manual keyboard/mouse/button/wheel relay, STOP/release-all, heartbeat/deadman/watchdog, fake capture/HID and optional Linux UVC/external HID v2 adapter.
- Run tests with the project venv: `.venv/bin/python -B -m unittest discover -v -s server/tests` (Linux/macOS) or `.\.venv\Scripts\python.exe -B -m unittest discover -v -s server/tests` (Windows). Browser tests are optional Linux scripts under `tests_browser/`.

## Implement M2 in this session
1. **Session-control state machine** on the server: generic states `idle`, `starting`, `running`, `paused`, `stopping`, `stopped`, `fault`; commands `start`, `pause`, `resume`, `stop`, `emergency_release`; command IDs/idempotence; explicit acknowledgment or rejection reason; state snapshots in `/api/state` and broadcasts over `/ws`; only the active controller can issue commands; viewers receive state read-only.
2. **Session-engine adapter interface** on the capture host: generic start/pause/resume/stop/emergency_release/status calls, liveness heartbeat, timeout and crash detection; injectable **fake engine** for tests. Do not place engine internals or target logic in this repository.
3. **Safety preconditions and cleanup**: reject start without healthy capture/HID or with invalid config; controller disconnect, deadman expiry, capture staleness, HID write failure, engine crash/timeout, server shutdown and emergency release must stop the session and release all inputs. Manual input while a session is active is rejected or routed through an explicit safe rule; never mix input sources.
4. **Web UI**: session status banner, Start/Pause/Resume/Stop/Emergency release controls, disabled rules, confirmation for stop, visible rejection/fault reason; no controls for viewers.
5. **Tests and docs**: state-transition matrix, authorization/idempotence/out-of-order commands, engine crash/timeout, disconnect release, fake-device browser E2E; update `docs/PROTOCOL.md`, `SECURITY.md`, `README.md`, `VERIFICATION.md` and mark M2 progress in `docs/ROADMAP.md` if completed. Keep fake devices default; no real hardware required. Update `tests_browser/` only if adding browser checks.
6. **Do not** push secrets, real device paths, private identifiers or target details. Leave commits coherent and notes in the final report; physical UVC/HID and public tunnel remain separately supervised tests.

## Suggested first command prompt for an agent
```text
Clone https://github.com/laadkke-arch/won and read README.md, SECURITY.md,
docs/PROTOCOL.md, docs/ROADMAP.md and docs/NEXT_SESSION.md.
Implement M2 remote session control (start/pause/resume/stop/emergency release)
with a fake session-engine adapter, server state machine, authenticated commands,
UI controls, safety cleanup and fake-device tests. Keep the repository generic:
no target names or mechanics, no engine internals, no source-seat installation,
no private data or frames. Run the full server tests and browser checks where
available, update docs, and report exact commands/results and remaining gaps.
```
