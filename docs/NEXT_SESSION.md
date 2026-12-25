# Next session — capture host handoff

The remote console supports manual control, session commands, paused takeover and a memory-only host example. M5 adds a [CI workflow template](ci/tests.yml) (publish it as `.github/workflows/tests.yml` via the GitHub web UI or a workflow-scoped credential), [deployment guidance](DEPLOYMENT.md), an optional user unit and a [changelog](../CHANGELOG.md). The next integration belongs in the trusted capture host application outside this repository. The bundled CLI always uses `FakeEngine`, even when manual HID is physical.

## Evidence to carry forward

| Local fake run | Server tests (84 discovered) | Other results |
| --- | --- | --- |
| Windows x64, CPython 3.13.14 | 80 passed, four skipped | 14/14 Node, offline example, dependency check and CLI help passed |
| Linux x86-64, CPython 3.14.4 | 83 passed, one skipped | 14/14 Node, offline example, dependency check, CLI help, launcher lifecycle and clean stop passed. External runtime passed 11/11 backend and 11/11 fixture Chromium checks |

The external transport test skipped on both systems. Three Linux launcher tests also skipped on Windows. [Verification](../VERIFICATION.md) separates these local results from pending hosted CI, clean browser setup, macOS and physical checks.

## Acceptance sequence

1. **Reproduce the baseline.** Review the [operator guide](../README.md), [security limits](../SECURITY.md) and [session protocol](PROTOCOL.md#session-control). Repeat the [CI commands](../VERIFICATION.md#fake-device-ci) and [browser checks](../VERIFICATION.md#optional-browser-tests). Review all four hosted jobs when available. On Linux, try the [user unit](DEPLOYMENT.md#optional-systemd-user-unit) in fake mode. Verify loopback binding, private file modes, rotation, viewer isolation and a clean stop with no listener or connection file.
2. **Compose locally.** Follow the [responsibility split](CAPTURE_HOST_HANDOFF.md) and [adapter contracts](HOST_INTEGRATION.md). Run `python -B -m examples.local_host` and review `server/tests/test_local_host.py`. Stop the CLI before composing `Console(sink, source, engine=adapter)`. Require one capture reader, original `Sample` acquisition metadata, one HID writer and fresh stopped `EngineStatus` at startup.
3. **Exercise the adapter with fakes.** Verify no overlapping manual and engine holds through start, pause, resume and paused takeover. Require a confirmed stop, successful release and explicit re-enablement. Test a stalled controller stream with a healthy viewer, delayed output, failed writes, disconnect and emergency release during a blocked transition. Reject stale grants and confirm independent expiry if the writer stalls.
4. **Rehearse operations.** With fakes, verify the access-controlled HTTPS/WSS route, denial of unapproved identities, per-identity limits, STOP under load, rotation, restricted log retention and rollback. Keep all paired operators in one trusted group. A viewer can reconnect for control. Reserve Quick Tunnels for short supervised fake demos only.
5. **Schedule physical acceptance separately.** Follow the [supervised checklist](DEPLOYMENT.md#supervised-neutral-input-checklist) only with authorization, a local operator and immediate bridge isolation. Independently verify neutral state, watchdog behavior and handle closure. A host write cannot prove delivery. Leave control disabled on any discrepancy.

Keep engine internals, device settings and private evidence on the capture host. Record only generic outcomes and unresolved checks here. [M4 and M6](ROADMAP.md) remain optional. The repository owner decides licensing.
