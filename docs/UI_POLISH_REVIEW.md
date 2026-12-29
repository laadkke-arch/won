# Pre-implementation audit of UI_POLISH_SPEC.md

**Audited** — [UI_POLISH_SPEC.md](UI_POLISH_SPEC.md) at `ad150e6`, against Issue #2, every existing test suite and the safety, security and WAN rules.

**Verdict** — `APPROVE_WITH_NOTES_FOR_IMPLEMENTER`. Implement from the spec plus this file. Where they differ, this file wins. 10 blocking overrides, 14 refinements, 6 decisions. No structural contradiction needs a spec rewrite.

## How this was checked

A scratch copy of the repository received the spec's markup skeleton, layout rules, `app.js` changes and `view_ready`, taken literally. A second copy added overrides B-01 and B-03 to B-08, plus the reason texts of B-02. The `controlSummary`, `#d-guide` and `#notice` parts of B-02 and all refinements were not prototyped. No repository code or test was changed.

| Suite | Baseline | Spec taken literally | With overrides |
| --- | --- | --- | --- |
| Web Node tests | 20 pass | 20 pass | 20 pass |
| `tests_browser/audit.py` | 11 pass | 11 pass | 11 pass |
| `server/tests/browser.py` | 11 pass | 11 pass | 11 pass |
| `server/tests/browser_extras.py` | 10 pass | 10 pass | 10 pass |
| Server unit tests | not run | 116 run, 4 skipped, 0 failed | not rerun, same server code |
| Desktop Node tests | 13 pass | no desktop change prototyped | no desktop change prototyped |

**Not run:** the Electron E2E suite. **Not prototyped:** new Details slots, HUD slots, timeline, the full pairing-page and dialog copy, and all of section 4. Findings on those come from reading.

Each finding is marked **[run]** (reproduced in Chromium or Node) or **[read]** (from code only). All runs used the fake host over loopback.

## Blocking

### B-01 The write cache misses writers and leaves "Confirm stop" stuck [run]

W-2 lists the functions to convert but omits `command()`, `acknowledge()`, `drop()`, the hello branch of `receive()`, `clearVideo()`, `startVideo()` and `image.onload`. That contradicts R-1. With the W-2 list taken literally, the button still read `Confirm stop` with class `confirm` 5.6 s after one click, when the confirm window had expired. The next single click then looks like a confirmation but is not one.

**Fix.** Replace the W-2 list with: every write to a property that any helper writes goes through a helper. This includes:

- `#session-stop` text and `confirm` class in `command()`;
- `#session-note` in `command()`, `acknowledge()` and `showSession(null)`;
- `#rtt` and `#host-modes` in `drop()` and `receive()`;
- `#placeholder` text and `hidden`, now written only by `controls()` from `stageNote()`.

Add to U-5: Stop, let the timer expire, expect `Stop`. Drop, reconnect with the same RTT, expect the RTT to be shown again.

### B-02 A failed host release is reported as "Another tab has control" [run]

When releasing input fails, the relay revokes the controller and stays failed until the host restarts (`server/relay.py`, `_run()` and `call()`; `README.md:159`). Every tab becomes read-only. The spec tests `viewer` first, so the operator reads "Read-only. Another tab has control." This is false. The `release_failed` sentence can never appear, and Reconnect did not restore control. This is the worst failure in the system and it has no correct next step.

**Fix.** A failed release outranks the role everywhere:

- In `startReason` and `resumeReason`, directly after the `offline` line: `if (m.release === "failed") return "release_failed";`
- `release_failed` text: "The host could not confirm releasing input. Check the source display. Control returns after the capture host restarts."
- `#action-reason` shows that text to viewers too. `controlSummary` returns `Release failed` before it returns `watching`.
- `#d-guide` order: Pairing ended, Not connected, **Release failed**, **Session fault**, Read-only, then the rest.
- Do not write the "Another tab may have control…" notice while the release has failed.
- All other viewer copy says "Another tab **may have** control". A host with manual input off has no controller at all.

### B-03 Resume ignores an unconfirmed release [run]

Issue #2 §5 item 4 requires Start **and Resume** to be disabled while release is unconfirmed. The spec keeps the legacy Resume expression, and U-1 would lock that in. With the host reporting `failed` in `paused`, Resume stayed enabled. The real relay also revokes control on failure, so the practical exposure is small, but the criterion is explicit.

**Fix.** Add `(releaseStatus !== undefined && releaseStatus !== "sent")` to `#session-resume.disabled`. Add the matching `release_*` line to `resumeReason` after the state check. U-1 compares Resume with *legacy OR release unconfirmed*. U-6 applies the baseline comparison to Resume only while release is `sent` or absent.

### B-04 "Take manual control" appears where Pause was [run]

Per-state button lists make the buttons move. After Pause was clicked at 1280×800, the pointer rested on **Take manual control**. A second click at the same point ended the session. On a slow link a repeated click is normal, and takeover has no confirmation.

**Fix.** Give each action a fixed slot, in this order: `[Start or Resume] [Pause] [Take manual control] [Stop] [Emergency release]`.

- Start and Resume share slot 1. Unavailable actions use `visibility: hidden`, not `display: none`, so they keep their space and leave the tab order.
- `#session-stop { min-width: 13ch }`, so `Confirm stop` does not move its neighbour.
- At ≤ 720 px use two rows: slots 1 to 3, then Stop and Emergency release.
- Do not add a time-based click guard. The existing suites click directly after a state change.

With this fix the second click did nothing, and the idle stage at 1280×800 was 607 px (budget 590).

### B-05 The error banner pushes Emergency release down by a full button height [run]

`#error` sits above the action bar. When it appeared, Emergency release moved from y = 56 to y = 92, and the button is 36 px tall. A click aimed at it at that moment misses.

**Fix.** Place `#error` after `#session-panel` and before `main`. DOM order becomes top bar, action bar, banner, stage, Details, dock. Update 3.2 and the focus row of 3.11. With this fix the button did not move.

### B-06 Display shortcuts fire while the operator is still typing to the source [run]

Input can stop without the operator noticing, for example on stale video. The next letters are then taken as display shortcuts. In a test sentence of 35 keys with a stall after the eighth, **eight** shortcuts fired: HUD, viewport, Details twice, fullscreen, quality, focus view, HUD. `Shift+F` also fired.

`Q` has a second hazard. While a session runs, one failed replacement request ends it within 0.05 s, through the existing fail-safe in the image error handler (`web/app.js`, `fail()` in `startVideo()`). The quality list already behaves this way today. A single unconfirmed key must not.

**Fix.**

```js
let quietUntil = 0;
// clearInput(), first line, before the flags are reset:
if (active || locking || enableTimer) quietUntil = performance.now() + 1000;
// keydown handler, before displayShortcut():
const quiet = performance.now() < quietUntil;
if (quiet) quietUntil = performance.now() + 1000;      // one second without any key
const live = active || locking || Boolean(enableTimer) || Boolean(typingGrant) ||
  Boolean(sequencing) || Boolean(releaseTimer) || quiet;
```

- `displayShortcut` also rejects `event.shiftKey`.
- Check `byId("paste")?.open` next to `guide.open`. No misfire was seen behind the open dialog. This is a cheap second guard.
- `Q` is ignored while the session is `starting`, `running` or `stopping`. The list stays usable.
- Call `preventDefault()` only when a shortcut acts.
- Extend U-10 and B-9: letters after an involuntary pause, Shift, `releaseTimer`, `Q` while running. New tests must wait out the quiet second.

With this fix the same sentence fired none. Ctrl, Alt, Meta, repeat, `enableTimer`, `locking` and focused fields are already handled correctly by the spec.

### B-07 Every connect flashes "Stalled", and `Q` throws the operator out of focus view [run]

The host reports `view_ready: false` until a stream's first frame is written and the next state message arrives. The spec shows that as a fault:

- On page load the pill read `Stalled` with the greyed frozen look for about 0.45 s.
- With a first frame delayed by 600 ms, each of four preset changes in focus view raised `#error`, restored full chrome and flashed `Stalled`.

**Fix.** Treat "not confirmed yet" as waiting.

- Add `streamSeen`. Clear it in `startVideo()`. Set it when `videoReady && !stale && hostView !== false && !videoBlocked()`.
- Add to the model `settled = streamSeen || more than 2 s since this stream's first decoded frame`.
- Until `settled`: `videoState` returns `Waiting`, `stageNote` shows no stale or stalled text, `.frozen` is off, focus view is not left, and `updateManual()` does not write the "Video missing or stale…" error.
- In `startVideo()`, if `hostView !== undefined`, set `hostView = false`. An old stream's approval must not enable Start for a new one.
- **Gating does not change.** Start and Resume stay disabled through this period, and `#arm` keeps its expression.

With this fix all four preset changes went `Live`, `Waiting`, `Live` inside focus view. A real stall still showed `Stalled` with the frozen look.

### B-08 The action bar disappears when the connection drops [run]

`drop()` calls `showSession(null)`, and 3.4 hides the bar without a snapshot. Issue #2 P0-B requires an **Offline** state with cause and recovery. The stage also jumps on every reconnect.

**Fix.** Once a host has reported a session in this page lifetime, keep `#session-panel` visible. Hide it only for hosts that never report one. Add this row to the 3.4 table:

| State | Shown | `#action-reason` |
| --- | --- | --- |
| offline (`data-state="offline"`) | no buttons, slots reserved | "Not connected to the capture host. Nothing is replayed after reconnecting." |

### B-09 Connection actions do not say they end a running session [run for Reconnect, read for the rest]

Closing the controller's socket interrupts the session (`server/relay.py`, `detach`). Reconnect from the dialog moved a running session to `stopped`. The 3.9 text says only that input stays paused. The rewritten help also drops today's statement that leaving the window stops a running session.

**Fix.** Use these lines:

| Place | Text |
| --- | --- |
| Reconnect | Opens a fresh connection. **A running session stops.** Nothing is replayed and input stays paused. |
| Disconnect | Closes this tab's connection, **stops a running session** and releases input. Pairing is kept. |
| Sign out | Ends pairing for this browser, including other tabs, **and stops a running session**. You will need the code again. |
| Help, *Session* block | Leaving the window, hiding the tab, STOP and Esc also stop a running session. |
| Notice after a deadman release | The host released input after a gap in the control link and stopped any running session. Enable input again when the link is steady. |

### B-10 A second Electron spec file would run in parallel with the frozen one [run for parallelism, read for the conflict]

`npm run test:e2e` is `node --test "tests/e2e/*.spec.cjs"`, and Node runs matching files at the same time. `polish.spec.cjs` and the frozen `operator.spec.cjs` would compete for the host's exclusive lock (`server/__main__.py`, `console.lock`) and the same global STOP shortcut.

**Fix.** Change the script to `node --test --test-concurrency=1 "tests/e2e/*.spec.cjs"` in `desktop/package.json`. No lint rule checks that script. Update the command wherever the docs repeat it.

## Refinements

1. **Reason table is incomplete [read].** `no_session` and `session_starting`, `session_running`, `session_paused`, `session_stopping`, `session_idle`, `session_stopped` have no text, so U-2 fails. Add one `actionReason(m)`: failed release, then viewer, then the fixed text for `starting`, `running`, `stopping`, `fault`; `paused` uses `resumeReason`; `idle` and `stopped` use `startReason`. Every lookup ends in "Not available right now."
2. **B-6 cannot pass as written [run].** `keys.js` reassigns `disabled` and `hidden` on each update, which logged 84 mutation records in 3 idle seconds. Leave `keys.js` untouched and exclude `#extras` from the B-6 observer.
3. **B-8 cannot pass as written [run].** `#paste-open` is visible and disabled during a session without a `title`, and `keys.js` owns it. Put a static `title` in `index.html`: "Available when manual input can be enabled." `#arm` gets its reason as `title` from `app.js`. B-3 and B-8 must use `checkVisibility({visibilityProperty: true})`, because B-04 reserves hidden slots.
4. **`linkHealth` calls a steady slow link unsteady [read].** It compares the worst RTT with the deadman, but the deadman reacts to gaps between heartbeats, not to delay. Use `Math.max(...s) - Math.min(...s) + 100 >= .75 * deadmanMs`, where 100 is the heartbeat period. A constant 700 ms link must read "Steady".
5. **Do not add the `tunnel` transport value [run for the error, read for the exit].** An older build's `store()` throws `Invalid preference` on such a file, and `main.js` then exits. The **whole app** fails to start, not only that profile. Keep `profiles.js` unchanged and map labels onto the existing values (decision 2). Drop the `tunnel` parts of P-1 and 6.4.
6. **Cached rectangle: one small gap [run].** Clicks, releases and wheel steps always read a fresh rectangle, so resize, scroll, fullscreen, Fit/1:1/Fill and Details cannot misplace them. A shift that moves the stage *without resizing it* left hover moves on the old position for about 200 ms. Also observe `header`, `#session-panel` and `#error`. Call `disconnect()` and re-observe on each image replacement. Never put a layout or transform transition on `main`, `#surface` or `#screen`.
7. **Selecting Fill shrinks the stage by 38 px [run].** `#view-warn` wraps the dock to another row. Show it in the `#notice` slot or in reserved space.
8. **Keep bars at a fixed height [read].** `#action-reason`, `#session-note`, `#notice` and `#manual-reason` are one line with ellipsis and a full `title` at ≥ 1100 px. `#rtt` needs `min-width: 8ch`, because `1234 ms` is wider than 6.
9. **Active outline is clipped [read].** The stage is now edge to edge, so use `outline-offset: -2px` on `#surface.active` or the live signal loses its left and right sides.
10. **Focus view hides rejections [read].** `#session-note` and `#action-reason` are hidden there. A rejected or timed-out command must leave focus view. `D` in focus view leaves it and opens Details. "Edge to edge" in B-5 means left, right and bottom.
11. **Fewer announcements [read].** One transition changes four live regions. Remove `role="status"` from `#action-reason`, which buttons already reference with `aria-describedby`, and update 3.11.
12. **Desktop gate [read].** The IPC gate, the 1 Hz idle tick and the reload reset miss no transition: flash messages expire on their own timer, which calls `render()`. Two conditions apply. `leave-full-screen` must call `refresh()` **and** `render()`, because the idle branch skips three of four calls. The shell must never overwrite a gated element locally, because an identical payload is not sent again. Skip the 5 s retry timer if the first shortcut registration succeeds.
13. **Copy [read].** Replace "HID bridge" with "input device" in new primary copy (Issue #2 F). Keep the existing `releaseLabel` strings, which tests assert. T-S1 scans all text under `desktop/`, including HTML, CSS and the README, so name the certificate state `tls_error` there too.
14. **Debounce `Q` by 300 ms [run on loopback].** Fifteen presses in 0.6 s caused no 429 and left one host stream. On a slow link old responses can linger, and the host allows six.

## Decisions on section 7.2

| # | Item | Decision |
| --- | --- | --- |
| 1 | Pause or disconnect a hidden tab | **No change in this pass.** Document that hiding the tab or leaving the window already releases input and stops a running session. Recommend the operator app for supervised sessions. |
| 2 | Transport labels | **Vendor-neutral, stored values unchanged.** In this order: `tailscale` → "Private VPN (HTTPS)", `other` → "HTTPS tunnel, proxy or other", `lan_https` → "LAN HTTPS", `local` → "Local loopback". The first is preselected for a new host. |
| 3 | Encoded-frame reuse (S-2) | **Deferred.** Do not implement it. |
| 4 | `will-change: transform` on the video | **Do not add it.** |
| 5 | "Remote adjust" → "Remote console" | **Rename** in the title and identity of `web/index.html` and `web/pair.html` and in the `web/README.md` heading. No test or script uses the old string. Do **not** rename protocol or runtime identifiers: `client: "adjust"`, the `oradjs` cookie, channel and logger names. |
| 6 | RTT levels | **Keep 150 and 400 ms.** Change level only after two consecutive samples agree. |

## Confirmed sound

- **Existing tests.** No assertion was found that the collapsed or hidden elements break, including Details closed by default and state-hidden session buttons. L-1 to L-3 held in the prototype.
- **`view_ready`.** It works while `paused` and `running`. Reading `Console.capture.ready()` keeps the patched `relay.session.capture_ready` step passing, and the mock host's omission gives legacy behavior. It is sent to the controller only, and no server decision reads it.
- **Stalled stream while paused.** Resume was disabled with its reason and returned after recovery.
- **Pointer path.** Handler-level de-duplication passes the 50-move test. `bufferedAmount` coalescing never delays a button or wheel event.
- **Responsive layout.** No horizontal overflow at 1280, 1024, 390 or 320 px in any session state.
- **Issue #2 coverage.** P0 A to F, the Implementation Notes and the selected P1 items are covered once B-02, B-03 and B-08 are applied. Automatic quality and the language layer are deferred, as the issue allows.
- **Content rules.** The spec holds no private host, address, device path, credential or domain-specific term. Its one vendor name in visible copy is removed by decision 2. It adds no browser storage.

## Verdict

`APPROVE_WITH_NOTES_FOR_IMPLEMENTER`

Follow the order in spec 6.5. Apply B-01 in step 3; B-04, B-05 and B-08 in step 4; B-02, B-03, B-06 and B-07 in step 5; B-09 with the dialog copy; and B-10 before adding the second Electron spec file. Run the Electron E2E suite before the pull request, because this audit did not.
