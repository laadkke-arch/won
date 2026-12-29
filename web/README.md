# Remote console in a browser

Use a trusted computer with a current desktop browser, JavaScript, first-party cookies, WebSockets and MJPEG support. A physical keyboard and mouse are recommended. Relative mode needs Pointer Lock. Fullscreen needs browser permission. The layout also fits a narrow display. No workstation installation is needed.

Pairing and the console open in Korean for a Korean browser locale and in English otherwise. Use **EN** or **한국어** at the top to switch the current page without reconnecting. Each new page, including the console after pairing, reads the default again. The switch adds no storage, cookies, URL parameters or network requests. The remote keyboard layout, typing restrictions and diagnostic export stay the same.

## Connect and control

Using the [operator app](../desktop/README.md#save-and-connect-to-a-capture-host)? You can save the address and preferences once, then choose **Connect** on the host card. Verify temporary addresses with the operator before each use. Enter the current pairing code here on the host page for each fresh app connection.

1. Open the HTTPS address provided by the capture host operator, or the loopback URL for a local demo. Use the address on its own. Enter the current pairing code in the form and select **Pair and connect**. Do not put the code in a link or save it in a password manager.
2. Check **Connected**, **Controller** and the moving source display. A **Read-only** tab can watch. The first connected controller keeps its place even while input is paused.
3. Verify motion, choose a pointer mode and a quality preset. Select **Enable input** in absolute mode or **Lock pointer** in relative mode. Wait for the host to accept the request. The mint outline and **Input live** indicate that input is enabled. Keyboard users can tab to the paused display and press Enter.
4. As controller, use **STOP** or press **Esc** to request release of held keys and buttons. The pointer unlocks and this tab pauses. **Last host release sent** records a completed host write. Wait for **Stopped** if a session was active. A pending, failed or unknown release requires checking the host before resuming. Verify the source display and link independently.
5. Open **Connection** to **Disconnect** and give up the controller slot, or **Sign out** to end the browser session. Disconnect keeps the browser paired. Signing out clears the view in other tabs on this origin in browsers supporting BroadcastChannel. At the end of a session, sign out and ask the capture host operator to stop the service.

## Reading the console

The header separates **Connection** (including round trip), **Video** and **Control**. Live means a frame has decoded, capture timing is fresh and the host reports progress when supported. Verify motion on the display. Waiting allows time for a new stream’s first confirmation. Stale or stalled video is dimmed. An offline action bar keeps its space after a session host disconnects.

The action bar sits above the video. Start and Resume share one position. Pause, takeover, Stop and Emergency release each have their own space so a second click on Pause cannot end a session. The readiness check includes the reported engine mode. Only the host can decide whether it can start. Below the picture, manual input has its own state, pointer selection and enable button.

**Details** opens next to the stage or below it on a narrow screen. It shows rates, host frame age, resolution, stream progress, local and host counts, the state sequence, modes and a suggested next step. On enhanced hosts the six newest changes come from the same fixed vocabulary as the redacted diagnostic export. **Focus** hides the dock and Details while keeping status and both stop paths. A fault, stale stream, rejected command or connection change restores the full view.

While manual input is paused, use **F** for fullscreen, **D** for Details, **H** for HUD, **V** to cycle viewports, **Q** to cycle quality and **C** for Focus. D leaves Focus. H and V require the optional tools. Q ignores rapid repeats and stays off while a session starts, runs or stops. Use the quality list for a deliberate change. Shortcuts ignore modified keys, text fields, dialogs and pending releases. After input pauses, leave one second without typing before using them.

## Controls

The **Session** bar shows the latest host state and release result separately. A read-only tab sees updates but cannot send commands. Start with manual input paused and fresh video. The bundled CLI always uses a fake engine that produces no input. A separate trusted capture host application can supply a local engine. The source display seat needs no software.

Check the three modes separately. **Manual physical** means browser input reaches the configured bridge even if the engine is fake. **Local** means a host-supplied component. Ask the capture host operator what it controls before enabling input.

- **Start**, **Pause** and **Resume** request a transition. Check the resulting state after the host accepts the command. Manual input, including pointer mode changes, stays disabled through pause.
- **Take manual control** is available only to the controller after Pause completes. It ends the paused session. Wait for **Stopped**, then choose **Enable input** or **Lock pointer**. This action keeps the controller slot and never automatically enables input. While running, use **Stop** or **Emergency release** first.
- **Stop** changes to **Confirm stop** for five seconds. Select it again to end the session and release input. The confirmation leaves heartbeats running.
- **Emergency release**, **STOP** and **Esc** interrupt a session without confirmation. Changing tabs, minimizing or leaving the window releases any manual input but keeps a running host session connected; an explicit Stop/Emergency, page close, disconnect or connection loss still interrupts it. Wait for **Stopped** and explicitly re-enable manual input if needed.
- A fault keeps input disabled. Check the reason and have the capture host operator verify the devices and session engine. **Emergency release** can clear the fault after a confirmed stop. If the host cannot confirm release, keep input off and contact the operator.

- Absolute mode moves to a position in the displayed frame. Click, drag or use the wheel over the image. Clicks in the black margins are ignored. A drag to a margin stops at the nearest edge.
- Relative mode sends movement while the pointer is locked. Use Esc to regain the local pointer. A browser may require a new click after unlocking. Left, middle and right buttons and vertical scrolling work in either mode.
- Only the focused live display forwards keyboard positions, including distinct left and right modifiers. Held keys send one down and one up transition. Text composition and clipboard contents are not sent. The source keyboard layout determines the resulting characters. Hold at most six keys at once, including modifiers.
- Tab exits capture for keyboard navigation. Esc remains available for release, dialog dismissal and browser exit from fullscreen or pointer lock. Browser and operating-system shortcuts can stay local. Fullscreen keeps STOP visible. Changing quality or leaving the display pauses live input.
- Leaving the window, hiding the tab, losing the connection, or receiving a release from the host pauses manual input. An active host session keeps running while the window is unfocused, covered or briefly minimized and the socket remains connected; keep the host heartbeat deadline (up to 2000 ms) above browser background timer throttling. Reconnecting never replays old inputs. Select **Enable input** or **Lock pointer** again to resume.

| Quality | Requested width | Frame rate | JPEG quality |
| --- | ---: | ---: | ---: |
| Low | 854 px | 12 fps | 60% |
| Medium (default) | 1280 px | 20 fps | 75% |
| High | 1920 px | 25 fps | 85% |
| Saver | 640 px | 8 fps | 50% |
| Sharp | 1920 px | 12 fps | 90% |

The host can limit the delivered resolution or rate. Capture and stream rates and frame age come from the host. RTT measures a WebSocket ping round trip. Held counts reflect this tab. Check visible motion as well as these readings, since the browser can show a delayed image.

## Optional controls

The browser loads the extra scripts only when the capture host advertises a features list. Special keys and typing also require `key_sequence` in this socket's host hello. There is no storage or setup for these controls. A reload resets browser preferences.

- **Special keys** sends one host-paced combination. Wait for **Input live** and release any held keys or buttons first. The remote Esc button types Escape. Your physical Esc remains a local STOP.
- **Paste text…** pauses ordinary forwarding. Paste into the empty dialog with the usual keyboard shortcut. Review the count, lines and estimated duration. Verify live motion before selecting **Enable and type on source display**. This requests a fresh host grant for typing only. Ordinary forwarding stays off and the page requests release when typing ends. Only printable ASCII, tabs and line breaks are supported, up to 1024 characters after newline normalization. The helper assumes a US keyboard and Caps Lock off. Tab moves focus and Enter may submit a form. Never paste sensitive text.
- Typing uses key codes in groups of at most 32 characters, with one group in flight. Cancel, Esc or STOP interrupts typing. A lost connection, blur, hidden page, session start or stale video also stops it. Check the source display for partial input before retrying yourself. The page never automatically retries or resumes a group.
- **Fit** shows the entire frame. **1:1** avoids enlargement. **Fill** crops equally on opposite sides, so absolute pointer input cannot reach cropped margins. Changing the viewport pauses live input.
- **HUD** shows host counts, role, session, the last release status, modes and live timing. Details counts local input. The independent fault, offline and stale-video indicators have optional sound. Enable sound by clicking **Alert sound**. A new alert plays two short tones.
- **Save diagnostics** downloads a redacted JSON snapshot with metrics and up to 50 state transitions. It omits addresses, credentials, input content and frames. Inside the [operator app](../desktop/README.md), use **Diagnostics** on the strip.

## Operating over a distant link

The round-trip indicator changes level after two consecutive samples in the same range (below 150 ms, 150 to under 400 ms, or at least 400 ms). The link hint uses the variation across up to ten samples and the host’s control deadline. A steady connection can still feel slow. When the host sends fewer than 70% of the expected frames for three consecutive reports, Details suggests Low or Saver. The console never changes quality by itself.

**Reconnect** replaces the connection. **Disconnect** keeps pairing. **Sign out** ends pairing across this browser. Each stops a running controller session. Leaving the window or hiding the tab releases manual input, while an active host session remains connected and running; closing or unloading the page still disconnects and stops the session. Background timer throttling can still break a very short heartbeat deadline, so the host may configure up to 2000 ms for supervised backgrounds. Use the [operator app](../desktop/README.md) for long background sessions. After a link interruption, check motion and enable input again explicitly.

## Troubleshooting

- **Pairing failed** — verify the current host address and code. After a rate limit, wait before retrying. If pairing loops, check first-party cookies and JavaScript.
- **Read-only** — STOP and session commands are unavailable to viewers. Disconnect or close the controlling tab, then select **Reconnect for control** to request the slot. If release failed, check the source display and have the host operator inspect and restart the capture host.
- **No video or stale capture** — STOP and Esc still work without video. The host disarms on lost capture or stalled writes to this tab's stream, even if another viewer still receives video. The browser requires an initial decode and fresh timing updates. Verify motion after recovery and enable input again. If the image freezes despite normal readings, stop input and reconnect.
- **Reconnecting** — the browser retries with delays from half a second up to 15 seconds. Check connectivity and whether the host was restarted. Use **Pair again** if the session ended.
- **Pointer lock declined** — check browser permissions or switch to Absolute. If the browser keeps a shortcut, release and check the local and source windows before continuing.
- **Sign-out unconfirmed** — disconnect, clear this site's cookies and site data, close the tabs and contact the capture host operator before leaving the workstation.

## Interface contract

The version 1 handshake, commands and session object are unchanged. On controller state messages, `view_ready: false` blocks Start and Resume even during pause. Absence means unknown. The host’s manual grant remains independent. See the [protocol](../docs/PROTOCOL.md) and [review decisions](../docs/UI_POLISH_REVIEW.md).

| Area | Stable selectors |
| --- | --- |
| Header | `#link`, `#rtt`, `#role`, `#full`, `#help`, `#stop` |
| Session and errors | `#session-panel`, `#session-state`, `#session-note`, `#session-error`, `#release-state`, six buttons in `.session-controls`, `#error` |
| Stage | `#surface`, `#screen`, `#placeholder`, `#hud`, `#alert-chip` |
| Dock | `#input-state`, `#abs`, `#rel`, `#arm`, `#retry`, `#notice`, `#quality`, `#extras` and its controls |
| Details | `#capture`, `#stream`, `#age`, `#keys`, `#buttons`, `#session-seq`, `#host-modes` |
| Pairing and dialogs | `#pair`, `#code`, `#pair-error`, `#guide`, `#close`, `#disconnect`, `#logout`, `#logout-error`, `#paste` and its controls |

Each cached property has one write path. `controls()` derives labels and reasons from a common model. Counts and subscriber notifications remain synchronous. Pure helpers decide presentation, and optional browser APIs are feature-tested. Preferences live only for the page lifetime. The stream image and optional modules own their own nodes. Legacy counters update with Details closed. Other detail fields and the timeline paint on demand. The HUD reuses its text nodes. Status announcements change only with their text, timing values stay outside live regions, and disabled controls expose reasons. The stage has no interactive overlays. Reduced motion is respected.

Pointer motion reuses the image rectangle for at most 250 ms, invalidated on geometry, mode or stream changes and on enable. Button and wheel events read fresh coordinates. An unchanged absolute position is skipped only with no movement pending. Above 2048 buffered bytes only the newest absolute point waits. Buttons and wheel steps flush immediately, relative deltas accumulate, and release discards pending motion.
