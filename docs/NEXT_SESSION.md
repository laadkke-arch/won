# Next session — capture host handoff

M3 adds controller-only manual takeover from pause and an offline integration example. The bundled CLI always runs `FakeEngine`. A trusted capture host application outside the public repository must inject its own adapter.

## Verify the console

1. Read the [operator guide](../README.md), [security limits](../SECURITY.md), [session protocol](PROTOCOL.md#session-control) and [capture host contract](HOST_INTEGRATION.md).
2. Follow [verification](../VERIFICATION.md) for server and Node tests. Run the updated Chromium checks with Playwright and repeat the fake suite on Linux. Verify viewer isolation and explicit re-enablement after takeover.
3. Run `python -B -m examples.local_host` with the project interpreter. Review `server/session.py`, `server/engine.py`, `server/relay.py` and `server/tests/test_local_host.py` together.

## Integrate locally

- Assign a single capture reader and a single HID writer before composing `Console(sink, source, engine=adapter)`. Migrate bare-array sources to `server.capture.Sample` with original acquisition metadata. Require a fresh stopped `server.engine.EngineStatus` at startup and verify output grants expire independently if a driver stalls.
- Test the local adapter with memory-only devices, including delayed calls, stale output, failed writes and emergency release during takeover. Confirm that the operator can distinguish host write completion from engine stop and physical neutral state.
- Follow the [acceptance checklist](HOST_INTEGRATION.md#handoff-checklist). Physical tests require separate authorization, supervision and an independent way to verify neutral input. Keep device paths, credentials, engine internals, calibration, regions of interest and private settings outside this repository.
- Keep [M4 and M5](ROADMAP.md) separate. M4 can expose a thin local health summary if needed. Observation stays on the capture host. M5 covers operations, redacted audit events and reliability checks.
