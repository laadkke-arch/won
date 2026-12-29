# Laptop operator app

The Windows desktop app opens the capture host's own remote console. It adds host profiles, a separate STOP strip, a tray menu, a global shortcut and a fake-device demo. Nothing runs on the source display seat.

## Run from a checkout

Use Node 24 with npm. For the demo, first install the [Python environment](../README.md#run-a-local-demo) at the checkout root. Leave the standalone server stopped. From the root, run these PowerShell commands.

```powershell
cd desktop
npm.cmd ci
npm.cmd run setup
npm.cmd start
```

The setup command installs the pinned Electron binary. There is no installer or packaged build. Run one app per operator account. A second launch focuses the first window.

The app follows the system language at startup, using Korean for a Korean locale and English otherwise. Choose **EN** or **한국어** in the app header to change the shell, tray and current pairing or console page together. The button hides while session controls are locked. The choice lasts until you quit and stays out of host profiles. The button inside the console changes only that page.

## Open a console

On first launch, ask the capture host operator for the access-controlled HTTPS address. Save a host, choose **Connect**, then enter the code from the operator on the console page. The app prompts for pairing on each fresh connection. Cards show the nickname, origin, transport label, probe result and display and screen-lock defaults. The last used profile is marked. **Edit** loads the form. Select **Delete** twice within four seconds to remove a profile.

Choose **Private VPN (HTTPS)** for a new private route, **HTTPS tunnel, proxy or other** for a named route, **LAN HTTPS** for a local network, or **Local loopback** for a host on this computer. These labels keep the existing stored values and change no network settings.

- **Local demo (fake devices)** starts this checkout's Python interpreter with synthetic capture, in-memory manual input and the fake session engine. It pairs the demo view once. Disconnect or quit to stop the child. If another host owns this checkout, stop it through its own supervisor first.
- **Save host** stores a nickname, an HTTPS origin, a transport label, quality, viewport, pointer, HUD, alert and screen-lock preferences. HTTP is limited to loopback. Enter only the origin. The app checks reachability without pairing or following redirects. **Reachable** means the address returned HTML. Confirm its identity separately with the operator.
- **Open once without saving** opens a temporary connection without automatic app reloads. Temporary tunnel addresses cannot be saved. Confirm the current address separately with the capture host operator. Never reuse a temporary address later.
- Pair in the host page. Verify the role, all three modes and live motion. Only a controller can send input. Reopening the view creates a fresh memory partition and requires pairing. On a connection failure the page retries its socket. For a saved host, the app can reload after a failed load, renderer failure or prolonged loss of contact. A fresh console starts paused and never replays a session command or input.
- On enhanced hosts the profile applies display settings. A saved alert preference starts audio only after an operator click on the console. A **Page adapter** label identifies an older M3 page without the bridge. Status comes from the page and authenticated state requests. Display preferences and diagnostics are unavailable there.

## Connection status

The strip shows connection, video and control separately, with the selected host and STOP. The console below has its own session actions and manual controls. **Disconnect** returns focus to the saved host’s Connect button. After an interrupted connection, **Reconnect** opens a fresh view. **Sign out** is on the console page. Disconnecting, reconnecting or signing out ends a running controller session.

Each host card allows eight seconds for a response. After one missed probe the badge reads **No answer yet, retrying**. The app checks again after about five seconds. Two consecutive misses show **Unreachable**. A response or an address change resets this count. A certificate problem (`tls_error`) or unexpected response appears immediately. The list refreshes about every 30 seconds and keeps the last result visible during a check. An open connection’s health probe uses five seconds.

Unchanged cards keep their nodes and focus. The main process sends new strip values only on change and resends them after a shell reload. With no console it checks once per second. Cursor polling only runs for an open fullscreen console. These optimizations leave control deadlines and status expiry unchanged.

## STOP and focus

Use **STOP** on the strip, the tray item or **Ctrl+Alt+Shift+Esc**. Check the strip for a shortcut registration warning. With a viewer the controls say **This app is not in control** and send nothing. After three seconds without valid status the app leaves fullscreen, shows **Status unknown** and offers **Close console view**.

**Host release sent** means the host reported writing a neutral HID report. Wait separately for **Engine stopped**. A fault means the stop was unconfirmed. The legacy adapter clicks the page's own button and reports an observed state, without a command acknowledgement. No result proves physical neutral state.

On a distant link the round trip alone may consume the one-second STOP deadline. A missing confirmation after one second, a failed release, loss of the renderer during STOP, or a second press while waiting closes the console view. The socket closes and the host should interrupt on disconnect. Check the capture host and verify the source display independently before reconnecting. Keep a separate local stop path.

During a controller session only status and STOP remain on the strip. Leaving the console, opening a menu, switching applications or minimizing releases manual input and pointer capture, but keeps a running host session alive and connected; background throttling is disabled for the console view so its heartbeat continues. Explicit Stop/Emergency, disconnect, sign-out, page close or connection loss still stops a session. Screen lock requests Pause by default when available. If that fails while still starting or running, the app requests emergency release. A profile can instead request STOP or disconnect. Suspend requests emergency release. Unlock and resume never resume control automatically.

| Accelerator | Action |
| --- | --- |
| F11 | Toggle fullscreen. Move to the top edge to reveal the strip after it hides. |
| Ctrl+Shift+M | Toggle the compact, always-on-top watch window. Input is blocked in compact mode. |
| Ctrl+Shift+V / Q / H | Cycle viewport / quality / HUD for this connection. |
| Ctrl+Shift+D | Save redacted diagnostics outside an active controller session. |

## Privacy and trust

Only validated profile fields and the last selected profile ID go into the app's `profiles.json` in its user data directory. Nicknames and stable origins are visible there. Never put private material in a nickname. Pairing codes and cookies are excluded. The demo uses the capture host's private temporary connection file and drains structured stderr until exit. Diagnostics are written only through a save dialog. They contain allowlisted console metrics, app versions, platform, display preferences, status age and bounded STOP and demo event histories.

The app uses a local custom scheme and an isolated sandboxed view with exact-origin request and navigation checks. It rejects new windows, downloads and permissions other than main-frame pointer lock and fullscreen. A host page can still lie about what happened. Use trusted hosts and read the [security limits](../SECURITY.md). The development build permits DevTools. Electron 45 omits three settings from the runtime preference report. The factory checks drag navigation, spell checking and DevTools at creation and checks all reported isolation settings on each new web contents.

## Verification

```powershell
npm.cmd test
npm.cmd run test:e2e
npm.cmd audit
```

The first command includes static security checks. The second runs both suites sequentially with `node --test --test-concurrency=1 "tests/e2e/*.spec.cjs"` so they can share the demo lock and shortcut. It opens real Electron windows and includes a 60-second demo exercise. It requires the Python environment, Git history containing `0d1121b`, a free checkout lock and a desktop session. It uses temporary app data, fake devices and loopback. The legacy fixture extracts only the original tracked server and web files. See [verification](../VERIFICATION.md) for results and remaining checks.

Before distribution, decide licensing and notices, review packaging, disable run-as-Node, environment options and inspection arguments, enforce archive-only loading and integrity, and remove extra local-file privileges.
