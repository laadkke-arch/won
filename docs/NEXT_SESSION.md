# Next session — M3 manual takeover and safety

M2 implements remote session control with a generic adapter and a fake engine. The capture host owns the session. The operator browser uses the existing authenticated WebSocket. No software or files are installed on the source display seat.

## Review the current behavior

1. Read [the operator guide](../README.md), [security limits](../SECURITY.md), [session protocol](PROTOCOL.md#session-control) and [roadmap](ROADMAP.md).
2. Review `server/session.py`, `server/engine.py`, `server/relay.py`, `server/app.py` and the session controls in `web/`.
3. Follow [verification](../VERIFICATION.md) to run the server, browser and Node checks with fake devices. Repeat M2 verification on Linux when available.

## Future work

- M2 reserves input throughout a session, including pause. For M3, evaluate a deliberate manual takeover with confirmed neutral input and a single owner at every step. Preserve controller-only commands and viewer isolation.
- Exercise takeover during disconnect, stale capture, late adapter completion, failed HID release and shutdown. Keep the existing immediate STOP and emergency paths independent of normal command completion.
- Review local audit events and independent release verification. Keep all events generic and exclude private data, input payloads and display content.
- Leave M4 observation and M5 operations for separate work. Keep real session-engine internals and host configuration outside this repository. Use synthetic capture and memory-only input for routine tests.
