# Final verification of the operator UI polish

## Pass 3 resolves V-12

**Verdict** — `APPROVE_FOR_PUSH_AND_PR`

The rule from the second pass puts the status and crop warning on separate lines in Fill below 1100 px when there is no manual input warning. Chromium check B-12 failed at 1024 × 640 with the previous stylesheet. With the fix, both messages were visible at 1280 × 800, 1024 × 640, 720 × 800 and 390 × 844 after a simulated link gap.

All 35 web Node, 46 Chromium, 17 desktop Node and 21 Electron end-to-end checks passed on Windows 11. Server discovery passed 116 tests with four expected skips. See [verification results](../VERIFICATION.md#operator-ui-polish-on-windows-11-x64).

Earlier reviews are preserved in the [second pass](#second-pass-3df17a6) and [first pass](#first-pass-55ed085).

## Second pass, `3df17a6`

**Verified** — `ad6d617..3df17a6` for Issue #2, against [UI_POLISH_SPEC.md](UI_POLISH_SPEC.md) and the overrides in [UI_POLISH_REVIEW.md](UI_POLISH_REVIEW.md).

**Verdict** — `FIX_BEFORE_PUSH`, for one CSS rule. 1 blocking finding is open (V-12). The earlier blocking finding (V-1) is fixed.

`3df17a6` fixes V-1 to V-9 and partly fixes V-10 and V-11. It also brought in V-12: in Fill view below 1100 px, the line that explains why input stopped is no longer shown. That rule came from the patch suggested in the first pass of this report, so the mistake started here. A replacement for the rule was tried in a scratch copy, and all web suites pass with it.

All runs used the fake host over loopback on Windows 11. No repository code or test was changed.

### V-12 Blocking: Fill view hides the status line below 1100 px [run]

`web/style.css`, in `@media (max-width: 1099px)`, sets `#notice` to `display: none` when Fill is selected and `#manual-reason` is empty. `#manual-reason` is empty whenever input is live or ready, so these messages disappear:

- "The host released input after a gap in the control link and stopped any running session…"
- "Host sent release. Check the session state."
- "Esc releases all input. Tab returns to the controls."

The first one is required by override B-09, and nothing else on the page gives that reason. `#notice` is also a live region, so screen readers are not told either. Input itself is still released correctly, and the action bar and the control pill still show the new state.

| `#notice` in Fill, after a link gap | 1280×800 | 1024×640 | 720×800 | 390×844 |
| --- | --- | --- | --- | --- |
| `55ed085` | shown | shown | shown | shown |
| `3df17a6` | shown | **hidden** | **hidden** | **hidden** |
| With the fix below | shown | shown | shown | shown |

The result was the same when idle, when live and after STOP.

**Fix.** Replace these two rules:

```css
.feedback:has(#view-warn:not([hidden])) #manual-reason:empty ~ #notice { display: none }
#manual-reason:empty ~ #view-warn { grid-column: 1 / -1 }
```

with this one, which puts the notice and the Fill warning on separate lines:

```css
.feedback:has(#view-warn:not([hidden])) #manual-reason:empty ~ :is(#notice, #view-warn) { grid-area: auto; grid-column: 1 / -1 }
```

In a scratch copy the web Node tests (35) and all Chromium suites (45) passed with it. At 1024 and 720 px the stage and all buttons kept their size and position. On a phone the page grows by one text line below the video. The Electron suite was not run with it.

**Test to add.** With Fill selected at each width, check that `#notice` is visible. The current check reads its text, which also works on a hidden element, so it passes.

### Status of V-1 to V-11

| # | State | Measured on `3df17a6` |
| --- | --- | --- |
| V-1 Live border | **Fixed** | 100% of all four edges in Fit, Fill and Focus view with a separate probe. B-11 also covers fullscreen and the keyboard ring |
| V-2 Fault guidance | **Fixed** | Shown once and in full in the action bar at all five sizes |
| V-3 Release-failed guidance | **Fixed** | Shown in full in the action bar at all five sizes. The dock now has its own short sentence |
| V-4 Emergency release moves | **Fixed** | One position per size in every session state, with full chrome. The stage keeps its height while video is live and Details is closed |
| V-5 Link-gap notice sticks | **Fixed** | Replaced by the running and the fault hint, and back when idle |
| V-6 "Cancel" breaks | **Fixed** | One word at 390×844 |
| V-7 Fill warning cut off | **Fixed**, but caused V-12 | Full text at all five sizes |
| V-8 Phone stage | **Fixed** | 219 px instead of 180 |
| V-9 Quality label | **Fixed** | "Medium — balanced · 1280 px · 20 fps" at all sizes |
| V-10 Repeated advice | **Partly** | While stalled it now reads "Wait for live video before enabling input." While running, the two hints still say nearly the same |
| V-11 Shell form | **Partly** | At 1360×816 Save host has 45 px of space below it and the page does not scroll, also with a form error and with one saved host. The empty strip still says "Not connected" twice |

Two minor points remain and need no action before the push:

- At 1024×640 in Fill, the two dock hints get only 72 px while a session runs ("Stop the s…"). The action bar gives the same information in full.
- In windows about 780 px high or less, Save host is below the fold again. At 1280×720 it is 51 px below.

### Does B-11 catch the defect?

Yes. `browser_polish.py` was run on three scratch copies with a broken stylesheet. Each one passed every check before B-11 and then failed at its pixel comparison (line 68), in the first view.

| Change to the stylesheet | B-11 |
| --- | --- |
| None | passes |
| Both `::before` rules removed | **fails** |
| Whole stylesheet from before the fix | **fails** |
| `::before` kept, but painted under the video | **fails** |

### Suites

| Suite | Result |
| --- | --- |
| Server unit tests | 120 run, 0 failed, 4 expected skips |
| Web Node tests | 35 pass |
| `browser.py`, `audit.py`, `browser_extras.py` | 11, 11 and 10 pass |
| `browser_polish.py`, `polish_audit.py` | 11 and 2 pass |
| Desktop Node tests (`npm.cmd test`), including the security lint | 17 pass |
| Electron E2E (`npm.cmd run test:e2e`) | 21 pass |
| `npm.cmd audit`, `pip check` | clean |

This is 234 passes and 4 skips, which matches the implementer's count and `VERIFICATION.md`.

### Scope and repeated probes

- All 21 test files that existed at `ad6d617` are unchanged, and six were added. The implementation commits did not touch the protected documents.
- `git diff --check ad6d617..HEAD` is clean, and `git ls-files -ci --exclude-standard` is empty.
- The fix commit adds no secret, address, device path, binary, cookie or browser storage. B-11 keeps its screenshots in memory.
- Repeated clicks on Pause, shortcut guards, pointer accuracy, connect and `Q` without a "Stalled" flash, slow-link wording, quick quality changes and 0 idle page changes all gave the same results as in the first pass.
- 110 renders (22 states at five sizes) show no overlap and no horizontal overflow.
- After several link losses in a row, control can take more than 4 s to come back. That is the reconnect delay growing step by step. `55ed085` does the same.

### Before pushing

1. Replace the rule for V-12 and add the visibility check.
2. Run the web Node, Chromium and Electron suites once more. No further full audit is needed if they pass.
3. Check Alt+Tab once by hand during a running demo session.

## First pass, `55ed085`

The findings and the patch below describe `55ed085`. The verdict then was `FIX_BEFORE_PUSH`, with 1 blocking finding, 6 worth fixing and 4 minor.

### Suites

Every suite was run again on the unmodified branch.

| Suite | Result |
| --- | --- |
| Server unit tests | 120 run, 0 failed, 4 expected skips (3 Linux launcher, 1 optional HID package) |
| Web Node tests | 35 pass |
| `server/tests/browser.py` | 11 pass |
| `tests_browser/audit.py` | 11 pass |
| `server/tests/browser_extras.py` | 10 pass |
| `server/tests/browser_polish.py` | 10 pass |
| `tests_browser/polish_audit.py` | 2 pass |
| Desktop Node tests (`npm.cmd test`) | 17 pass |
| Electron E2E (`npm.cmd run test:e2e`) | 21 pass |
| `lint-security.test.cjs` by itself (also part of the 17) | 4 pass |
| `npm.cmd audit`, `pip check`, `examples.local_host` | clean |

Without the repeated lint run this is 233 passes and 4 skips, the same as the implementer reported.

### Findings

#### V-1 Blocking: the "Input live" border is hidden behind the video [run]

`#surface.active` draws its outline inside the stage, and the video is painted on top of it. The operator loses the main sign that keys and pointer are going to the source display. Screenshots were sampled along each edge:

| View | Top and bottom | Left and right |
| --- | --- | --- |
| Before this branch, Fit and Fill | 100% visible | 100% visible |
| 1280×800, Fit | 17% | 100% |
| 1280×800, Fill | **0%** | **0%** |
| 1280×802, Focus view | **0%** | **0%** |

Fullscreen on a 16:9 screen should behave like Focus view; that case was not measured. The blue keyboard-focus ring on `#surface` is hidden the same way.

This comes from refinement 9 of the review, which asked for `outline-offset: -2px`. The implementation followed it. The advice was wrong, because it did not consider that the video would cover the outline.

**Fix.** Draw the border in a `::before` layer above the video. With the patch, all four edges measured 100% in all three views.

#### Worth fixing now

| # | Finding | Evidence |
| --- | --- | --- |
| V-2 | **Fault guidance repeats itself and is cut off.** `#action-reason` reads "Session fault: Release timed out. Check the capture host. Check the capture host, then use Emergency relea…". The cause is already shown next to it in `#session-error`. | 704 px of text in 654 px at 1280×800 |
| V-3 | **Release-failed guidance is cut off.** The lost part is the end of "Control returns after the capture host restarts", the only next step. The same sentence also appears in `#manual-reason` and `#notice`. | 689 px in 654 px at 1280×800; the two dock copies are also cut at 1360×920 |
| V-4 | **Emergency release moves between states below 1100 px.** The summary and the control pill wrap, which pushes the button down. `#stop` never moves at any size, and at 1280 px and wider neither button moves. | 390×844: y = 189 (input live), 220 (idle), 254 (fault). 720×800: 169 → 186 in a fault. 1024×640: 62 → 70 in a fault, and the stage shrinks from 436 to 370 px |
| V-5 | **The link-gap notice sticks.** After a deadman release, `#notice` keeps that sentence through a later running session and through a fault, until input is enabled again. `sessionHint()` tests `deadman` before the session state. | reproduced in both states |
| V-6 | **"Cancel" breaks inside the word** in the paste dialog on a phone ("Cance / l"). `body` sets `overflow-wrap: anywhere`, so the button may shrink below its label. | seen at 390×844 |
| V-7 | **The Fill warning is cut off.** At 1024 px and below only "Fill crops the edg…" is left, without the part about the pointer. The full text is only in the tooltip, which touch users cannot open. | 418 px of text in 341, 302 and 115 px |

#### Minor

- **V-8** On a phone the stage is 180 px tall in most states, so the picture has side bars although the full width is free.
- **V-9** The closed quality list reads "Medium — balanced ·" with nothing after the dot, at 1280 and 1024 px.
- **V-10** While a session runs, `#manual-reason` and `#notice` give nearly the same advice. While video is stalled, `#notice` still says "Enable input when you are ready."
- **V-11** In the desktop shell, the add-host form is taller than the window. In a 1360×816 window, which is what the test screen allowed, the page scrolls 132 px and **Save host** starts below the fold. The empty strip also says "Not connected" twice. The earlier version was not compared.

### Tested patch

**Superseded by `3df17a6`.** The V-7 rule that hides `#notice` is wrong; see V-12.

Applied to a scratch copy of `55ed085`. The web Node tests (35) and all five Chromium suites (44) passed on it, and idle mutations stayed at 0. **The Electron suite was not run with the patch**, so run it after applying.

`web/app.js`

```js
// V-2, actionReason()
if (state === "fault") return "Check the capture host, then use Emergency release to reset.";

// V-3, manualState()
if (m.release === "failed") return "Input stays blocked until the host confirms release.";

// V-5, sessionHint(), after the release check. Replaces the current deadman line.
if (session?.state === "fault") return "Check the capture host before using Emergency release to reset.";
if (deadman && (!session || ["idle", "stopped"].includes(session.state))) return "The host released input…"; // text unchanged
```

`web/index.html`: visible text of `#view-warn` becomes "Edges cropped. Pointer cannot reach them." Keep the full sentence in `title`.

`web/style.css`, tested as a block at the end of the file. Fold it into the existing rules.

```css
/* V-1 */
#surface.active, #surface:focus-visible { outline: none }
#surface:is(.active, :focus-visible)::before { content: ""; position: absolute; inset: 0; z-index: 1; box-shadow: inset 0 0 0 3px var(--focus) }
#surface.active::before { box-shadow: inset 0 0 0 2px var(--accent) }
/* V-3 */
#release-state[data-release=failed] ~ #action-reason { white-space: normal }
#release-state[data-release=failed] ~ #ready-list { display: none !important }
/* V-4 */
@media (min-width: 721px) and (max-width: 1099px) { #manual-reason, #notice { white-space: nowrap; overflow: hidden; text-overflow: ellipsis } }
@media (max-width: 980px) { .session-controls { order: -1 } }
/* V-6 */
button { overflow-wrap: normal }
.actions button:not(.primary) { flex: none }
/* V-7 */
#view-warn { max-width: none }
.feedback:has(#view-warn:not([hidden])) { grid-template-columns: minmax(0, 1fr) auto }
@media (max-width: 1099px) {
  .feedback:has(#view-warn:not([hidden])):not(:has(#manual-reason:not(:empty))) #notice { display: none }
  #view-warn { white-space: normal }
}
/* V-4 and V-8 */
@media (max-width: 480px) { #pill-control { flex: 1 0 100% } .console main { min-height: max(180px, 56.25vw) } }
/* V-9 */
@media (min-width: 1100px) { #quality { max-width: none } }
```

| Result | Before | With the patch |
| --- | --- | --- |
| Border visible in Fit, Fill and Focus view | 17%, 0%, 0% at the top | 100% on every edge |
| Emergency release positions with full chrome, per size below 1100 px | 2 at 1024, 2 at 720, 5 at 390 | 1 at each size |
| Stage height at 1024×640, video live, Details closed | 436 to 370 px, by state | 436 px in every state |
| Phone stage | 180 px | 219 px |
| Fault and release-failed text in the action bar | cut off at 1280 | shown in full at every size |

Three limits remain:

- The phone page scrolls 48 px at idle instead of 9, because the picture is larger.
- At 721–1099 px the dock hints are now one line with an ellipsis and a full `title`. That is the price of a stage that does not jump.
- V-9 stays open below 1100 px. V-10 and V-11 are not in the patch.

**New test to add.** Sample the rendered border in Fill and Focus view. The current tests check the `active` class, so they pass while the border is invisible.

### Overrides and decisions

Checked against the code. "Run" means a suite or a separate probe also exercised it.

| Item | State | How |
| --- | --- | --- |
| B-01 Write cache | Met. The remaining direct writes are the pairing form, image replacement and Sign out | Run: "Stop" returns after the 5 s timeout |
| B-02 Failed release outranks the role | Met; see V-3 for the cut text | Run with a real failed release |
| B-03 Resume needs a confirmed release | Met | Suites |
| B-04 Fixed slots | Met | Run: see below |
| B-05 Error banner below the action bar | Met | Run: no button moves when `#error` appears |
| B-06 Quiet second and shortcut guards | Met | Run |
| B-07 Waiting instead of Stalled | Met | Run |
| B-08 Action bar stays while offline | Met | Run, all sizes |
| B-09 Connection actions name the session stop | Met | Read and seen in the dialog |
| B-10 Electron specs run one at a time | Met | Run |
| Refinements 1–6, 8, 10–14 | Met. For 8, see V-2, V-3 and V-7 | Read, partly run |
| Refinement 7, Fill warning | Stage no longer shrinks, text is cut (V-7) | Run |
| Refinement 9, active outline | Implemented as written, but insufficient (V-1) | Run |
| Decisions 1–6 | Followed | Read |

**Scope.** No test file that existed at `ad6d617` changed; six were added. The implementation commits did not touch the protected documents. The diff holds no secret, private host, address, device path, frame, binary, or new use of cookies or browser storage. `tailscale` remains only as the stored option value.

### Visual audit

Twenty states were rendered at each of 1360×920, 1280×800, 1024×640, 720×800 and 390×844 with touch. They cover pairing and its error, idle, live, every session state, stalled, offline, release failed, read-only, Fill, Focus view, Details, help and paste. All 100 renders were measured by script, and 41 of them were also inspected by eye.

- No overlapping controls and no horizontal overflow at any size.
- Text below 4.5:1 contrast appears only on disabled controls (3.06 to 4.26).
- The idle stage at 1280×800 is 596 px and the Focus view stage is 718 px, both within budget.
- The gap around Start is intended. It is the space reserved by B-04.
- The Electron shell was measured with no hosts, with five hosts, at 780 px wide, connected, running, with unknown status and in compact mode. No text was clipped and nothing overlapped.

### Behaviour

| Question | Result |
| --- | --- |
| Can repeated clicks on Pause end the session? | No. Three clicks at gaps of 0, 60, 250 and 600 ms sent one `pause` and nothing else |
| Do shortcuts stay silent when they should? | Yes: with modifiers, in fields, in both dialogs, in the quiet second and while typing through a stall. `Q` did nothing while running. For starting and stopping this was only read in the code |
| Does connecting or `Q` in Focus view flash "Stalled"? | No. With the first frame delayed by 0.6, 1.6 and 3.0 s it went Waiting → Live and Focus view stayed |
| Does compact mode still block input? | Yes. Keys, mouse and wheel had no effect before and after a reload, and STOP worked. Touch is covered by the existing E2E test, which passed |
| Does minimizing or hiding the window stop a running session? | Yes, after 320 to 345 ms. 300 ms of that is an existing timer in `blur()`, which this branch did not change |
| Does losing focus stop it? | **Only partly verified.** With a simulated blur event it stopped after 319 ms. A real focus change could not be produced: the window still reported focus, and no blur event arrived, when a second app was brought forward. Check once by hand with Alt+Tab |
| Does the strip name the right host? | Yes, for a host that was not the last one used, and after a shell reload |

### Performance and slow links

| Check | Result |
| --- | --- |
| Idle page changes over 3 s | 0 for controller, Focus view and read-only tab (`#extras` excluded, refinement 2) |
| Idle desktop messages | 0 per second, disconnected and connected |
| Messages lost by the idle gate | None found. A notice cleared after 3.0 s, a frozen page became "Status unknown" after 3.4 s, reconnect showed after 64 ms, leaving fullscreen after 6 ms |
| Pointer after window resize, Details, Focus view, 1:1, Fill or fullscreen | Hover and click within 0.2% of the target |
| Pointer in the same frame as a layout shift | Clicks within 0.2%. Hover was up to 6% of the picture height off for at most one frame, and correct by the second. Accepted, because no button event uses the old position |
| Steady 700 ms round trip | Reads "Steady", with a high-latency hint and 0 reconnects |
| Round trip swinging between 80 and 640 ms | Reads "Unsteady", 0 reconnects |
| 15 quick quality changes | At most 2 host streams for a moment, 1 left right after |
| Host checks | A self-signed certificate showed "Certificate problem" after 75 ms. A dead host showed "No answer yet, retrying", then "Unreachable". A host that needs 6 s read "Checking…", then "Reachable" at the two moments sampled |

### Not covered

- Real capture hardware, a real input device and a real wide-area link.
- Browsers other than Chromium, and screen readers.
- A real operating-system focus change, as noted above.
