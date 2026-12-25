# Console protocol

All UI assets are local to the capture host. All routes use the same origin. The server checks the request host and requires an exact matching Origin for POST and WebSocket requests. Use HTTPS and WSS through the optional tunnel.

## HTTP

| Request | Response |
| --- | --- |
| `GET /` | Pairing page before authentication, console after pairing |
| `GET /assets/app.js` and `GET /assets/style.css` | Public local assets |
| `POST /api/pair` | JSON object containing only a string field named `code`. Success returns `{"ok":true}` and a session cookie |
| `GET /api/state` | Authenticated health and telemetry |
| `GET /stream.mjpg` | Authenticated multipart JPEG stream |
| `GET /ws` | Authenticated WebSocket upgrade |
| `POST /api/logout` | Authenticated empty JSON object. Invalidates the session and ends its sockets and streams |

The service accepts JSON bodies up to 1024 bytes. Pairing uses a case-insensitive comparison of ASCII code input. Five attempts per source are allowed in a rolling minute. The `oradjs` cookie has HttpOnly, SameSite Strict and path /, with Secure over HTTPS. Sessions expire after eight hours. Code rotation invalidates all sessions. A missing session returns 401, an origin rejection 403, a malformed request 400, an oversize body 413 and a rate or resource limit 429. Keep credentials out of URLs.

State includes `ok`, `version`, `deadman_ms`, `limits`, `errors` and the following groups.

- `capture` reports width, height, measured fps, frame_age_ms and availability. Frame age can be null before a frame arrives.
- `stream` reports width, height, measured fps and quality for a matching session stream. Idle rates are zero.
- `controller` reports global active and available flags. The WebSocket role applies to each individual connection.
- `connections` counts viewers and controllers. `held` counts keys and mouse_buttons.

## Capture relay

The three optional query parameters are whole decimal numbers. Width defaults to 1280 and is limited to 320–1920, rounded down to an even number. Height follows the source aspect and is even. Frame rate defaults to 20 and is limited to 1–25. JPEG quality defaults to 75 and is limited to 40–90. Duplicate or unknown query keys are rejected.

The MIME type is `multipart/x-mixed-replace; boundary=adjust`. Each part starts with `--adjust`, followed by Content-Type image/jpeg, Content-Length, a blank line and the JPEG bytes. Lines end with CRLF. A single capture thread keeps the latest frame. Up to six streams share two encoding slots. Slow readers skip frames and a blocked write times out. An unavailable source can return 503 before streaming. Capture stops after two seconds without viewers.

## Control relay

Use JSON text messages up to 8 KiB. Send `{"type":"hello","client":"adjust","version":1}` first. The server replies with a hello containing `ok`, `version`, `controller`, `deadman_ms` and `limits`. The first eligible hello wins control. Other sockets can watch and send timing messages. After a controller disconnects, a viewer must reconnect to claim the slot.

| Client type | Additional fields |
| --- | --- |
| `heartbeat` | `t` in client milliseconds, normally sent every 100 ms |
| `ping` | `t` in client milliseconds. The pong echoes it and includes `server_time_ms` |
| `key` | `action` of down or up, and a supported KeyboardEvent `code` |
| `mouse_move` | `mode` of abs with normalized `x` and `y` in 0–1, or rel with integer `dx` and `dy` clamped to ±127 |
| `mouse_button` | `button` of left, right or middle and Boolean `down`. Optional `x` and `y` must appear together and position the pointer before the edge |
| `wheel` | Integer `delta` from −10 to 10 |
| `release_all` | No additional fields. Clears held input and retains the controller slot |

The server emits `state` about twice per second with a per-socket controller flag, capture_fps, stream_fps, frame_age_ms, held_keys and held_buttons. A `released` message carries a reason. An `error` has a code and generic message. Read-only events cannot release another controller's input. Invalid commands can close the connection. Duplicate input edges are ignored. The cap is six simultaneous keys including modifiers.

The control thread owns the sink and checks deadlines independently of HTTP and encoding. A disconnect, protocol error, logout, shutdown or expired session clears held input. Controller silence for 800 ms by default releases and revokes control. The `--deadman-ms` range is 250–2000. A delayed tick of at least 110 ms also revokes control. The transport should use a 40 ms heartbeat and a 120 ms bridge watchdog. Verify the actual device separately.

## Physical bridge interface

`HID_V2_SRC` is the parent directory of the Python package named by `HID_V2_PACKAGE`, which defaults to `hid_bridge`. The adapter imports its `hid_v2.py` only when explicitly configured. This executes trusted local Python code. An absent adapter prevents physical mode startup. Fake mode and capture-only mode do not import it.

- The module must implement `KeyboardHidTransport` and `MouseHidTransport`. Each accepts a port and a `serial_factory` keyword, supports context management, and provides `tick()` and `release_all()`. The target transport uses 921600 baud, 8N1 and a bounded write timeout.
- Keyboard input uses `key_down(name)` and `key_up(name)`. The adapter uses `_change(KeyBinding(usage=...), down)` for distinct keypad usages. This internal hook requires a compatible implementation. The key-name mapping lives in `server/devices.py`.
- Mouse input uses `move_absolute(x,y)`, `move(dx,dy)`, `button(index,down)` and `wheel(delta)`. Button indices are left 0, right 1 and middle 2. The transport coalesces movement and flushes it before button edges.
- The optional in-memory compatibility test also expects `resolve_key` and the package's `protocol` module with `decode_frame_v2` and `KindV2`. It checks encoded keyboard, relative, absolute and release reports without opening real serial devices.
