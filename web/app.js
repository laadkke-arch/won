"use strict";

const byId = id => document.getElementById(id);

// Pairing and the console share this asset, including on manual-only hosts.
const korean = Object.freeze({
  // Pairing, controls and display settings
  "Remote console": "원격 콘솔",
  "Pair this device": "이 기기 페어링",
  "Enter the pairing code from the person operating the capture host.": "캡처 호스트 담당자에게 받은 페어링 코드를 입력하세요.",
  "Pairing code": "페어링 코드",
  "Pair and connect": "페어링 및 연결",
  "Where does the code come from?": "코드는 어디서 받나요?",
  "The capture host shows it to its operator. Ask them to read it to you over a channel you trust. Type the code here only. It is never put in a link, and this page does not store it.": "캡처 호스트 화면에 표시된 코드를 담당자에게 안전한 방법으로 전달받으세요. 코드는 이곳에만 입력하세요. 링크에 포함되거나 이 페이지에 저장되지 않습니다.",
  "Contacting the capture host…": "캡처 호스트에 연결하는 중…",
  "Too many attempts. Wait a minute before trying again.": "시도 횟수를 초과했습니다. 1분 후 다시 시도하세요.",
  "Pairing failed. Check the code and try again.": "페어링에 실패했습니다. 코드를 확인하고 다시 시도하세요.",
  "Could not reach the capture host. Check the connection.": "캡처 호스트에 연결할 수 없습니다. 네트워크 연결을 확인하세요.",
  "Connection between this app and the capture host": "이 앱과 캡처 호스트 간의 연결 상태",
  "Connecting": "연결 중",
  "Connected": "연결됨",
  "Reconnecting": "재연결 중",
  "Disconnected": "연결 끊김",
  "Pairing required": "페어링 필요",
  "Round-trip time": "왕복 지연(RTT)",
  "Video from the source display": "원격 화면의 영상 상태",
  "Who controls the source display": "원격 화면 제어 권한",
  "Waiting": "대기 중",
  "Live": "실시간",
  "Stale": "화면 지연",
  "Stalled": "화면 멈춤",
  "No video": "영상 없음",
  "Controller": "제어 중",
  "Read-only": "읽기 전용",
  "Offline": "오프라인",
  "watching": "화면 보는 중",
  "Release failed": "해제 실패",
  "Release unconfirmed": "해제 미확인",
  "Session fault": "세션 오류",
  "Session starting…": "세션 시작 중…",
  "Session running": "세션 실행 중",
  "Session paused": "세션 일시정지됨",
  "Session stopping…": "세션 정지 중…",
  "Focus view": "집중 화면",
  "Focus": "집중 화면",
  "Focus view: hide tools, keep status and STOP (C)": "집중 화면으로 전환합니다. 상태 표시와 비상 정지 버튼은 유지됩니다(C).",
  "Details": "상세 정보",
  "Details (D)": "상세 정보(D)",
  "Fullscreen": "전체화면",
  "Exit fullscreen": "전체화면 종료",
  "Toggle fullscreen": "전체화면 전환",
  "Fullscreen (F)": "전체화면(F)",
  "Connection and help": "연결 도움말",
  "Connection": "연결",
  "Controller only. Release all input and stop the session now (Esc)": "제어 권한이 있을 때만 사용할 수 있습니다. 즉시 모든 입력을 해제하고 세션을 정지합니다(Esc).",
  "STOP": "비상 정지",
  "· Release all": "· 전체 해제",
  "Session control": "세션 제어",
  "Session": "세션",
  "Idle": "대기",
  "Starting": "시작 중",
  "Running": "실행 중",
  "Paused": "일시정지됨",
  "Stopping": "정지 중",
  "Stopped": "정지됨",
  "Fault": "오류",
  "Ready check": "준비 상태",
  "Start": "시작",
  "Pause": "일시정지",
  "Resume": "재개",
  "Take manual control": "수동 제어 전환",
  "Manual takeover": "수동 제어 전환",
  "Stop": "정지",
  "Confirm stop": "정지 확인",
  "Emergency release": "비상 해제",
  "Stop the session, release all input and reset a fault. Acknowledged by the host.": "세션을 정지하고 모든 입력을 해제한 뒤 오류를 초기화합니다. 호스트에서 처리 결과를 알려 줍니다.",
  "Source display": "원격 화면",
  "Connection details": "연결 상세 정보",
  "Round trip": "왕복 지연(RTT)",
  "Control link": "링크 상태",
  "Reconnects": "재연결 횟수",
  "Video details": "화면 상세 정보",
  "Video": "화면",
  "Capture rate": "캡처",
  "Stream rate": "스트림",
  "Frame age on host": "프레임 지연",
  "Resolution": "해상도",
  "Host sees this stream": "호스트의 스트림 감지",
  "Frame age is measured on the capture host. It does not include network transit or buffering delay.": "프레임 지연은 캡처 호스트에서 측정합니다. 네트워크 전송 시간과 버퍼링 지연은 제외됩니다.",
  "Control details": "제어 상세 정보",
  "Control": "제어",
  "Keys held here": "누른 키",
  "Buttons held here": "누른 버튼",
  "Held on host": "호스트에서 눌린 입력",
  "State sequence": "시퀀스",
  "Host modes": "호스트 모드",
  "Recent changes": "최근 변경 사항",
  "Next step": "다음 단계",
  "Save diagnostics exports a redacted report: states and counters only, never codes, addresses, input or frames.": "진단 저장 시 상태와 집계 수치만 기록합니다. 코드, 주소, 입력 내용, 화면 이미지는 포함하지 않습니다.",
  "Manual input": "수동 입력",
  "Pointer mode": "포인터 모드",
  "Absolute": "절대 좌표",
  "Relative": "상대 이동",
  "Absolute: the pointer on the source display follows your pointer over the video.": "절대 좌표 모드에서는 영상 위의 포인터 위치에 맞춰 원격 포인터가 움직입니다.",
  "Relative: your pointer is locked to the video and only movement is sent. Esc releases it.": "상대 이동 모드에서는 포인터를 영상에 고정하고 이동량만 전송합니다. Esc를 누르면 잠금이 해제됩니다.",
  "Opens a fresh connection. A running session stops. Nothing is replayed.": "새로 연결하면 실행 중인 세션이 정지됩니다. 이전 입력은 재전송되지 않습니다.",
  "Reconnect": "다시 연결",
  "Reconnect for control": "다시 연결해 제어권 받기",
  "Pair again": "다시 페어링",
  "Enable input": "입력 켜기",
  "Lock pointer": "포인터 잠금",
  "Pause input": "입력 일시정지",
  "Waiting for a connection.": "연결을 기다리는 중입니다.",
  "Fill crops the edges. The absolute pointer cannot reach cropped areas.": "채우기 모드에서는 화면 가장자리가 잘립니다. 절대 좌표 모드의 포인터는 잘린 영역에 닿지 않습니다.",
  "Edges cropped. Pointer cannot reach them.": "가장자리가 잘립니다. 잘린 영역은 포인터가 닿지 않습니다.",
  "Touch screens can watch and use STOP. Keyboard and pointer control need a hardware keyboard and mouse.": "터치 화면에서는 화면 보기와 비상 정지만 가능합니다. 직접 제어하려면 키보드와 마우스가 필요합니다.",
  "Quality": "화질",
  "Lower presets use less data on slow links. Cycle quality with Q while paused.": "연결이 느리면 화질을 낮춰 데이터 사용량을 줄이세요. 입력을 일시정지한 상태에서 Q로 화질을 바꿀 수 있습니다.",
  "Saver — least data · 640 px · 8 fps": "데이터 절약 — 최소 사용량 · 640 px · 8 fps",
  "Low — slow or high-latency links · 854 px · 12 fps": "낮음 — 느린 연결용 · 854 px · 12 fps",
  "Medium — balanced · 1280 px · 20 fps": "중간 — 균형 · 1280 px · 20 fps",
  "Sharp — crisp text, fewer frames · 1920 px · 12 fps": "선명한 텍스트 — 해상도 우선 · 1920 px · 12 fps",
  "High — fast links · 1920 px · 25 fps": "높음 — 빠른 연결용 · 1920 px · 25 fps",
  "Special keys": "특수 키",
  "Available when manual input can be enabled.": "수동 입력을 켤 수 있을 때 사용 가능합니다.",
  "Paste text…": "텍스트 타이핑…",
  "Cancel": "취소",
  "Viewport": "화면 맞춤 방식",
  "Cycle viewport with V. Fill crops the image. The absolute pointer cannot reach cropped margins.": "V로 화면 맞춤 방식을 바꿉니다. 채우기 모드에서는 가장자리가 잘리며 절대 좌표 모드의 포인터는 이 영역에 닿지 않습니다.",
  "Fit": "맞춤",
  "1:1": "원본(1:1)",
  "Fill": "채우기",
  "On-video status (H)": "화면에 상태 표시(H)",
  "HUD": "HUD",
  "Alert sound": "경고음",
  "Save diagnostics": "진단 저장",
  "Connection help": "연결 도움말",

  // Help and typing dialogs
  "Close help": "도움말 닫기",
  "Opens a fresh connection.": "새로 연결합니다.",
  "A running session stops.": "실행 중인 세션이 정지됩니다.",
  "Nothing is replayed and input stays paused.": "이전 입력은 재전송되지 않으며 입력은 일시정지 상태로 유지됩니다.",
  "Close this tab’s connection": "이 탭의 연결을 끊습니다.",
  "Disconnect": "연결 끊기",
  "Closes this tab’s connection,": "이 탭의 연결을 끊고",
  "stops a running session": "실행 중인 세션을 정지한 뒤",
  "and releases input. Pairing is kept.": "입력을 해제합니다. 페어링은 유지됩니다.",
  "End pairing for this browser": "이 브라우저의 페어링을 해제합니다.",
  "Sign out": "로그아웃",
  "Ends pairing for this browser, including other tabs,": "이 브라우저의 모든 탭에서 페어링을 해제하고",
  "and stops a running session": "실행 중인 세션을 정지합니다",
  ". You will need the code again.": ". 다음 연결 시 코드가 다시 필요합니다.",
  "Watch and control": "화면 확인 및 제어",
  "Check live motion. Absolute follows your pointer over the video. Relative locks the pointer and sends movement only. Select Enable input or Lock pointer and wait for Input live. Only the focused display forwards keys.": "먼저 화면이 실시간으로 움직이는지 확인하세요. 절대 좌표 모드는 영상 위의 포인터 위치를, 상대 이동 모드는 포인터를 고정한 뒤 이동량만 전송합니다. 입력 켜기 또는 포인터 잠금을 선택하고 ‘입력 활성’이 표시될 때까지 기다리세요. 원격 화면에 포커스가 있을 때만 키 입력이 전송됩니다.",
  "releases input and unlocks the pointer.": "키로 입력과 포인터 잠금을 해제하고",
  "returns to the controls.": "키로 제어 버튼으로 돌아갑니다.",
  "Start runs the host’s configured session. Pause reserves it for Resume. Take manual control ends a paused session. Select Stop twice to finish or Emergency release to interrupt immediately. Wait for Stopped and confirmed release before enabling input. Leaving the window or hiding the tab pauses manual input while a running session stays connected; STOP, Esc or closing the page stops a running session.": "시작을 누르면 호스트에 설정된 세션이 실행됩니다. 일시정지한 세션은 재개할 수 있습니다. 수동 제어 전환을 선택하면 일시정지한 세션이 종료됩니다. 세션을 종료하려면 정지를 두 번 누르세요. 즉시 중단하려면 비상 해제를 누르세요. 세션 정지와 입력 해제가 모두 확인된 뒤 입력을 켜세요. 다른 창으로 이동하거나 탭을 숨기면 수동 입력만 일시정지되고 실행 중인 세션은 계속 유지됩니다. 비상 정지, Esc 또는 페이지 닫기는 실행 중인 세션을 정지합니다.",
  "One controller": "한 번에 한 탭만 제어 가능",
  "Other tabs can watch. Reconnect for control once the controlling tab disconnects.": "다른 탭에서는 화면만 볼 수 있습니다. 제어 중인 탭의 연결이 끊긴 뒤 다시 연결하면 제어권을 받을 수 있습니다.",
  "Slow or distant links": "연결이 느리거나 거리가 멀 때",
  "Try Low or Saver first. If the control link goes silent, the host releases input and stops a running session. Reconnect and enable input again when the link is steady.": "먼저 화질을 ‘낮음’ 또는 ‘데이터 절약’으로 설정해 보세요. 제어 신호가 끊기면 호스트가 입력을 해제하고 실행 중인 세션을 정지합니다. 연결이 안정되면 다시 연결하고 입력을 켜세요.",
  "Shortcuts while input is paused": "입력 일시정지 중 단축키",
  "Fullscreen ·": "전체화면 ·",
  "Details ·": "상세 정보 ·",
  "HUD ·": "HUD ·",
  "Viewport ·": "화면 맞춤 ·",
  "Quality ·": "화질 ·",
  "Focus view. Quality shortcuts pause while the session starts, runs or stops. Press": "집중 화면. 세션을 시작하거나 실행하거나 정지하는 동안에는 화질 단축키를 사용할 수 없습니다. 원격 화면에 포커스를 두고",
  "on the focused display to enable input.": "키를 누르면 입력이 켜집니다.",
  "Type on the source display": "원격 화면에 텍스트 입력",
  "Verify live motion, a US keyboard layout and Caps Lock off on the source display. Input will pause after typing. Esc or STOP cancels.": "원격 화면이 실시간으로 움직이고 키보드가 미국 영어 배열이며 Caps Lock이 꺼져 있는지 확인하세요. 타이핑이 끝나면 입력이 일시정지됩니다. Esc 또는 비상 정지로 취소할 수 있습니다.",
  "Text to type": "입력할 텍스트",
  "Enter supported text and check manual input availability.": "지원하는 문자를 입력하고 수동 입력이 가능한지 확인하세요.",
  "Enable and type on source display": "입력 켜고 원격 화면에 타이핑",

  // Session and input status
  "Only the controller can send commands.": "제어 권한이 있어야 명령을 보낼 수 있습니다.",
  "This command is unavailable in the current state.": "현재 상태에서는 이 명령을 사용할 수 없습니다.",
  "While running, use Stop or Emergency release first.": "실행 중에는 먼저 정지 또는 비상 해제를 선택하세요.",
  "Command arrived out of order.": "명령이 순서대로 도착하지 않았습니다.",
  "Command ID already used.": "이미 사용된 명령 ID입니다.",
  "Capture unavailable or stale.": "화면을 캡처할 수 없거나 영상이 지연되고 있습니다.",
  "Session engine stopped unexpectedly.": "세션 엔진이 예기치 않게 정지했습니다.",
  "Session engine timed out.": "세션 엔진의 응답 시간이 초과되었습니다.",
  "Session engine failed.": "세션 엔진에 오류가 발생했습니다.",
  "Input unavailable. Check the input device.": "입력을 사용할 수 없습니다. 입력 장치를 확인하세요.",
  "Release timed out. Check the capture host.": "해제 확인 시간이 초과되었습니다. 캡처 호스트를 확인하세요.",
  "Release unconfirmed. Check the capture host.": "입력 해제가 확인되지 않았습니다. 캡처 호스트를 확인하세요.",
  "Last host release sent": "호스트 해제 전송 완료",
  "Host release pending…": "호스트 해제 확인 중…",
  "Host release failed. Check the bridge.": "해제 실패. 입력 장치 연결을 확인하세요.",
  "Host release unknown": "호스트 해제 상태 미확인",
  "Not connected to the capture host.": "캡처 호스트에 연결되지 않았습니다.",
  "Not connected to the capture host. Nothing is replayed after reconnecting.": "캡처 호스트에 연결되지 않았습니다. 다시 연결해도 이전 입력은 재전송되지 않습니다.",
  "Read-only. Another tab may have control.": "읽기 전용입니다. 다른 탭에서 제어 중일 수 있습니다.",
  "This host has not reported a session.": "이 호스트에서 아직 세션 정보를 보내지 않았습니다.",
  "Waiting for the host to confirm the last command…": "호스트에서 마지막 명령을 확인하는 중…",
  "Waiting for the host to confirm input release…": "호스트에서 입력 해제를 확인하는 중…",
  "Input stays blocked until the host confirms release.": "호스트에서 해제를 확인할 때까지 입력이 차단됩니다.",
  "The host could not confirm releasing input. Check the source display. Control returns after the capture host restarts.": "호스트에서 입력 해제를 확인하지 못했습니다. 원격 화면을 확인하세요. 캡처 호스트를 재시작해야 다시 제어할 수 있습니다.",
  "Host release is not confirmed yet.": "아직 호스트의 입력 해제가 확인되지 않았습니다.",
  "Waiting for live video.": "실시간 영상을 기다리고 있습니다.",
  "Video is stale. Waiting for fresh frames.": "영상이 지연되어 새 프레임을 기다리고 있습니다.",
  "The host sees no progress on this video stream yet.": "호스트에서 아직 영상 전송을 확인하지 못했습니다.",
  "Pause manual input before starting a session.": "세션을 시작하기 전에 수동 입력을 일시정지하세요.",
  "Start a session first.": "먼저 세션을 시작하세요.",
  "Starting the host session…": "호스트 세션을 시작하는 중…",
  "Manual input is blocked while the session runs.": "세션 실행 중에는 수동 입력이 차단됩니다.",
  "Resume continues the session. Take manual control ends it.": "재개하면 세션이 계속됩니다. 수동 제어로 전환하면 세션이 종료됩니다.",
  "Stopping. Waiting for the host to release input…": "정지 중입니다. 호스트가 입력을 해제할 때까지 기다려 주세요.",
  "The session has stopped.": "세션이 정지되었습니다.",
  "Session fault. Use Emergency release to reset.": "세션 오류가 발생했습니다. 비상 해제를 눌러 초기화하세요.",
  "Not available right now.": "지금은 사용할 수 없습니다.",
  "The host reported a fault.": "호스트에서 오류가 발생했습니다.",
  "Check the capture host, then use Emergency release to reset.": "캡처 호스트를 확인한 뒤 비상 해제를 눌러 초기화하세요.",
  "Ready. Start runs the host's configured session.": "준비 완료. 시작을 누르면 호스트에 설정된 세션이 실행됩니다.",
  "Ready. Start runs the host's configured session (engine: {0}).": "준비 완료. 시작을 누르면 호스트에 설정된 세션이 실행됩니다({0} 엔진).",
  "Not connected": "연결 안 됨",
  "Blocked: release unconfirmed": "해제 미확인 · 입력 차단",
  "Watching only": "읽기 전용",
  "Blocked: session fault": "세션 오류 · 입력 차단",
  "Unavailable during session": "세션 중 사용 불가",
  "Waiting for the host…": "호스트 응답 대기 중…",
  "Enabling input…": "입력 활성화 중…",
  "Input live": "입력 활성",
  "Input paused": "입력 일시정지됨",
  "Stop the session first, or pause it and take manual control.": "세션을 정지하거나 일시정지한 뒤 수동 제어로 전환하세요.",
  "Waiting for the host to enable input…": "호스트에서 입력을 허용할 때까지 기다리는 중…",
  "Waiting for pointer lock…": "포인터 잠금 대기 중…",
  "Video is stale.": "영상이 지연되고 있습니다.",
  "The host sees no progress on this video stream.": "호스트에서 영상 전송이 멈췄습니다.",
  "Capture is unavailable on the host.": "호스트에서 화면을 캡처할 수 없습니다.",
  "Waiting for the host to allow manual input.": "호스트에서 수동 입력을 허용할 때까지 기다리고 있습니다.",
  "Pairing ended. Pair this device again.": "페어링이 해제되었습니다. 이 기기를 다시 페어링하세요.",
  "Disconnected. Select Reconnect to continue.": "연결이 끊겼습니다. 계속하려면 다시 연결을 선택하세요.",
  "Connection lost. Reconnecting…": "연결이 끊겼습니다. 다시 연결하는 중…",
  "Connecting to the capture host…": "캡처 호스트에 연결하는 중…",
  "Video unavailable. Retrying…": "화면을 불러올 수 없습니다. 재시도 중…",
  "Waiting for video…": "화면 대기 중…",
  "Video is not updating. Input is paused.": "화면이 갱신되지 않아 입력을 일시정지했습니다.",
  "The video stream has stalled.": "영상 전송이 멈췄습니다.",
  "Pair this device again with the code from the host operator.": "호스트 담당자에게 받은 코드로 이 기기를 다시 페어링하세요.",
  "Select Reconnect. Nothing is replayed after reconnecting and input stays paused.": "다시 연결을 선택하세요. 이전 입력은 재전송되지 않으며 입력은 일시정지 상태로 유지됩니다.",
  "The app retries on its own. Nothing is replayed after reconnecting and input stays paused.": "자동으로 다시 연결합니다. 이전 입력은 재전송되지 않으며 입력은 일시정지 상태로 유지됩니다.",
  "{0} Check the capture host. When it is safe, use Emergency release to reset.": "{0} 캡처 호스트를 확인하고 안전한 상태에서 비상 해제를 눌러 초기화하세요.",
  "Another tab may have control. Reconnect when it disconnects.": "다른 탭에서 제어 중일 수 있습니다. 해당 탭의 연결이 끊긴 뒤 다시 연결하세요.",
  "Waiting for the host to confirm release. Start and manual input stay blocked until it does.": "호스트에서 해제를 확인할 때까지 세션 시작과 수동 입력이 차단됩니다.",
  "Video is not updating. Check the capture host and the link. Enable input again once the picture moves.": "화면이 갱신되지 않습니다. 캡처 호스트와 연결 상태를 확인하고 영상이 움직이면 입력을 다시 켜세요.",
  "No action needed.": "별도 조치가 필요하지 않습니다.",

  // Measurements, host replies and notices
  "{0} ms · worst {1} ms": "{0} ms · 최대 {1} ms",
  "Unsteady. If no heartbeat reaches the host for {0} s, the host releases input and stops a running session.": "불안정. {0}초 동안 제어 신호가 도착하지 않으면 호스트가 입력을 해제하고 실행 중인 세션을 정지합니다.",
  "Steady": "안정",
  "{0} × {1} shown": "표시 {0} × {1}",
  "{0} × {1} shown · source {2} × {3}": "표시 {0} × {1} · 원본 {2} × {3}",
  "Not reported": "정보 없음",
  "Yes": "예",
  "No": "아니요",
  "{0} keys · {1} buttons": "키 {0}개 · 버튼 {1}개",
  "The stream delivers {0} of {1} frames per second. The link or the host encoder is the limit. Try Low or Saver.": "초당 {1}프레임 중 {0}프레임만 전송됩니다. 네트워크나 호스트의 인코딩 속도가 느립니다. 화질을 ‘낮음’ 또는 ‘데이터 절약’으로 바꿔 보세요.",
  "Round trip is high. Pointer and video will lag. Try Low or Saver.": "왕복 지연이 커서 포인터와 영상이 늦게 반응합니다. 화질을 ‘낮음’ 또는 ‘데이터 절약’으로 바꿔 보세요.",
  "High latency. The pointer will feel delayed. Try Low or Saver.": "지연이 커서 포인터가 늦게 반응합니다. 화질을 ‘낮음’ 또는 ‘데이터 절약’으로 바꿔 보세요.",
  "Start the host session": "호스트 세션 시작",
  "Pause the session": "세션 일시정지",
  "Select twice within five seconds to stop": "5초 안에 두 번 누르면 정지합니다.",
  "End the paused session and release input": "일시정지한 세션을 종료하고 입력을 해제합니다.",
  "Not controller": "제어 권한 없음",
  "Live video": "실시간 영상",
  "No live video": "실시간 영상 없음",
  "Release confirmed": "해제 확인됨",
  "Engine: {0}": "{0} 엔진",
  "Engine: not reported": "엔진 정보 없음",
  "Enable keyboard and pointer control": "키보드와 포인터 제어를 켭니다.",
  "Capture {0} · Manual {1} · Engine {2}": "{0} 캡처 · 수동 입력({1}) · {2} 엔진",
  "fake": "가상",
  "local": "로컬",
  "synthetic": "가상",
  "physical": "실제 장치",
  "off": "꺼짐",
  "uvc": "UVC",
  "Check the capture host before using Emergency release to reset.": "캡처 호스트를 확인한 뒤 비상 해제를 눌러 초기화하세요.",
  "Ending the paused session. Waiting for input release…": "일시정지한 세션을 종료합니다. 입력 해제 대기 중…",
  "Waiting for the session to stop and release input…": "세션 정지와 입력 해제를 기다리는 중…",
  "Take manual control ends the paused session.": "수동 제어로 전환하면 일시정지한 세션이 종료됩니다.",
  "For manual input, use Stop or Emergency release first.": "수동 입력을 사용하려면 먼저 정지 또는 비상 해제를 선택하세요.",
  "Stop the session to enable manual input.": "수동 입력을 켜려면 세션을 정지하세요.",
  "The host released input after a gap in the control link and stopped any running session. Enable input again when the link is steady.": "제어 신호가 끊겨 호스트가 입력을 해제하고 실행 중인 세션을 정지했습니다. 연결이 안정되면 입력을 다시 켜세요.",
  "Wait for live video before enabling input.": "실시간 영상이 표시된 뒤 입력을 켜세요.",
  "Enable input when you are ready.": "준비되면 입력을 켜세요.",
  "Session fault.": "세션 오류가 발생했습니다.",
  "{0} requested…": "{0} 요청 중…",
  "{0} accepted.": "{0} 요청을 수락했습니다.",
  "{0} rejected. {1}": "{0} 요청이 거부되었습니다. {1}",
  "Check the session state.": "세션 상태를 확인하세요.",
  "Session command unconfirmed. Check the capture host.": "세션 명령의 처리 결과를 확인하지 못했습니다. 캡처 호스트를 확인하세요.",
  "Input paused. This tab has no control.": "입력을 일시정지했습니다. 이 탭에는 제어 권한이 없습니다.",
  "Input paused. Host confirmation unavailable.": "입력을 일시정지했습니다. 호스트의 확인을 받지 못했습니다.",
  "Release requested. Waiting for the host…": "해제를 요청했습니다. 호스트 응답 대기 중…",
  "Release unconfirmed. Check the connection before resuming.": "해제가 확인되지 않았습니다. 재개하기 전에 연결 상태를 확인하세요.",
  "Input enable unconfirmed. Check the connection.": "입력 활성화를 확인하지 못했습니다. 연결 상태를 확인하세요.",
  "Esc releases all input. Tab returns to the controls.": "Esc로 모든 입력을 해제하고 Tab으로 제어 버튼으로 돌아갑니다.",
  "Pointer lock was declined. Try again or select Absolute.": "포인터 잠금이 거부되었습니다. 다시 시도하거나 절대 좌표를 선택하세요.",
  "Capture timing unavailable or at least two seconds old. Input paused.": "캡처 시각을 확인할 수 없거나 영상이 2초 이상 지연되어 입력을 일시정지했습니다.",
  "Video missing or stale. Input paused. Check the live view before enabling again.": "영상이 없거나 지연되어 입력을 일시정지했습니다. 실시간 화면을 확인한 뒤 다시 켜세요.",
  "Video was interrupted. Verify motion and enable input again.": "영상이 끊겼습니다. 화면이 움직이는지 확인한 뒤 입력을 다시 켜세요.",
  "Release unconfirmed. Check the capture host and input device.": "입력 해제가 확인되지 않았습니다. 캡처 호스트와 입력 장치를 확인하세요.",
  "Manual input paused. Check live video and enable input again.": "수동 입력을 일시정지했습니다. 실시간 영상을 확인한 뒤 입력을 다시 켜세요.",
  "Manual input unavailable during a session.": "세션 중에는 수동 입력을 사용할 수 없습니다.",
  "The host rejected a request. Check the connection and input settings.": "호스트가 요청을 거부했습니다. 연결과 입력 설정을 확인하세요.",
  "Input paused. Check live video and enable input again.": "입력을 일시정지했습니다. 실시간 영상을 확인한 뒤 입력을 다시 켜세요.",
  "Host sent release. Check the session state.": "호스트가 해제 신호를 전송했습니다. 세션 상태를 확인하세요.",
  "Connection lost. Retrying in {0} s.": "연결이 끊겼습니다. {0}초 후 다시 시도합니다.",
  "Input paused. Reconnect to start a new session.": "입력을 일시정지했습니다. 새 세션을 시작하려면 다시 연결하세요.",
  "The session ended.": "세션이 종료되었습니다.",
  "Please pair this browser again.": "이 브라우저를 다시 페어링하세요.",
  "Checking the connection…": "연결 상태 확인 중…",
  "Fullscreen could not start. Check browser permissions.": "전체화면으로 전환할 수 없습니다. 브라우저 권한을 확인하세요.",
  "Disconnected. Sign-out could not be confirmed. Clear site data before leaving this browser.": "연결이 끊겨 로그아웃 여부를 확인할 수 없습니다. 이 브라우저를 닫기 전에 사이트 데이터를 삭제하세요."
});

function initialLanguage(shell, browser) {
  if (shell?.initialLang === "en" || shell?.initialLang === "ko") return shell.initialLang;
  return !browser?.webdriver && /^ko\b/i.test(browser?.language || "") ? "ko" : "en";
}

// The English source stays local to this page. Translate labels at the point
// of display so control state, protocol messages and exported data stay stable.
function createLanguage(initial) {
  let lang = initial;
  const listeners = new Set();
  function label(value) {
    return lang === "ko" && Object.hasOwn(korean, value) ? korean[value] : value;
  }
  function t(source, ...values) {
    if (Array.isArray(source)) return t(...source);
    const pattern = label(source);
    return values.length ? pattern.replace(/\{(\d+)\}/g, (_, i) => label(values[i])) : pattern;
  }
  function setLang(next) {
    if (next !== "ko" && next !== "en") return false;
    if (lang !== next) {
      lang = next;
      for (const render of listeners) render(lang);
    }
    return true;
  }
  return Object.freeze({get lang() { return lang; }, t, setLang,
    subscribe(render) { listeners.add(render); return () => listeners.delete(render); }});
}
const consoleLanguage = createLanguage(initialLanguage(
  typeof window === "undefined" ? null : window.operatorShell,
  typeof navigator === "undefined" ? null : navigator));

const originalTitles = new WeakMap();
function mountLanguage() {
  window.ConsoleI18n = consoleLanguage;
  const button = byId("lang-toggle");
  const labels = [];
  // Capture only the initial markup, before any pairing, typing or host data.
  // Text nodes preserve icons, keyboard shortcuts and emphasis in rich labels.
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const english = node.data;
    const key = node.parentElement.matches("#help span") ? "Connection help" : english.trim().replace(/\s+/g, " ");
    if (Object.hasOwn(korean, key)) {
      labels.push(lang => {
        if (node.isConnected) node.data = lang === "ko" ? english.replace(english.trim(), korean[key]) : english;
      });
    }
  }
  for (const name of ["title", "aria-label", "placeholder", "alt"]) {
    for (const el of document.querySelectorAll("[" + name + "]")) {
      const source = el.getAttribute(name);
      if (name === "title") originalTitles.set(el, source);
      labels.push(() => el.setAttribute(name, consoleLanguage.t(source)));
    }
  }
  function render(lang) {
    document.documentElement.lang = lang;
    for (const apply of labels) apply(lang);
    button.lang = lang === "ko" ? "en" : "ko";
    button.textContent = lang === "ko" ? "EN" : "한국어";
    button.title = lang === "ko" ? "English" : "한국어";
  }
  button.addEventListener("click", () => consoleLanguage.setLang(button.lang));
  window.addEventListener("operator-language", event => consoleLanguage.setLang(event.detail));
  consoleLanguage.subscribe(render);
  render(consoleLanguage.lang);
}

function post(path, body) {
  return fetch(path, {
    method: "POST", cache: "no-store", mode: "same-origin", redirect: "error",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(body), signal: AbortSignal.timeout(8000)
  });
}

function pairing(form) {
  const code = byId("code");
  const submit = form.querySelector("button");
  let pending = "", failure = "";
  function render() {
    byId("pair-status").textContent = consoleLanguage.t(pending);
    byId("pair-error").textContent = consoleLanguage.t(failure);
  }
  consoleLanguage.subscribe(render);
  window.addEventListener("pagehide", () => { code.value = ""; });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled || !code.value.trim()) return;
    submit.disabled = true;
    pending = "Contacting the capture host…";
    failure = "";
    render();
    try {
      const request = post("/api/pair", {code: code.value.trim()});
      code.value = "";
      const response = await request;
      if (response.ok && (await response.json()).ok === true) {
        location.replace("/");
        return;
      }
      failure = response.status === 429
        ? "Too many attempts. Wait a minute before trying again."
        : "Pairing failed. Check the code and try again.";
    } catch {
      failure = "Could not reach the capture host. Check the connection.";
    }
    pending = "";
    render();
    submit.disabled = false;
    code.focus();
  });
}

const presets = {
  low:    {width: 854, fps: 12, quality: 60},
  medium: {width: 1280, fps: 20, quality: 75},
  high:   {width: 1920, fps: 25, quality: 85},
  saver:  {width: 640, fps: 8, quality: 50},
  sharp:  {width: 1920, fps: 12, quality: 90}
};

const sessionLabels = {
  start: "Start", pause: "Pause", resume: "Resume", stop: "Stop",
  takeover: "Manual takeover", emergency_release: "Emergency release"
};
const sessionReasons = {
  read_only: "Only the controller can send commands.",
  invalid_transition: "This command is unavailable in the current state.",
  takeover_requires_pause: "While running, use Stop or Emergency release first.",
  out_of_order: "Command arrived out of order.",
  id_conflict: "Command ID already used.",
  capture_unavailable: "Capture unavailable or stale.",
  engine_exit: "Session engine stopped unexpectedly.",
  engine_timeout: "Session engine timed out.",
  engine_fault: "Session engine failed.",
  hid_fault: "Input unavailable. Check the input device.",
  release_timeout: "Release timed out. Check the capture host.",
  release_failed: "Release unconfirmed. Check the capture host."
};

function releaseLabel(status) {
  if (status === "sent") return "Last host release sent";
  if (status === "pending") return "Host release pending…";
  if (status === "failed") return "Host release failed. Check the bridge.";
  return "Host release unknown";
}

function inputPolicy(session, controller, busy, releaseStatus) {
  const available = controller && !busy && !session?.pending &&
    (releaseStatus === undefined || releaseStatus === "sent");
  return {
    // A version 1 manual-only host can omit the session snapshot.
    manual: available && (!session || ["idle", "stopped"].includes(session.state)),
    takeover: available && session?.state === "paused"
  };
}

function freshAge(age) {
  return Number.isFinite(age) && age >= 0 && age < 2000;
}

function retryDelay(attempt) {
  return Math.min(15000, 500 * 2 ** Math.min(attempt, 5));
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// Match the centered object-fit: contain image. Only an existing drag may
// continue into the black bars, where it stops at the nearest frame edge.
function framePoint(rect, width, height, event, dragging = false) {
  if (!(width > 0 && height > 0)) return null;
  const scale = Math.min(rect.width / width, rect.height / height);
  if (!(scale > 0 && Number.isFinite(scale))) return null;
  const w = width * scale, h = height * scale;
  const x = (event.clientX - rect.left - (rect.width - w) / 2) / w;
  const y = (event.clientY - rect.top - (rect.height - h) / 2) / h;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (!dragging && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
  return {x: clamp(x, 0, 1), y: clamp(y, 0, 1)};
}

// Keep browser navigation, exit and zoom available. Never intercept typing
// in a form, keyboard navigation in the help dialog, or unrelated pages.
function browserShortcut(event) {
  return ["Tab", "F6", "F11", "F12"].includes(event.code) ||
    (event.altKey && ["F4", "ArrowLeft", "ArrowRight"].includes(event.code)) ||
    ((event.ctrlKey || event.metaKey) &&
      /^(Key[WLRTNQ]|Digit[0-9]|Equal|Minus|PageUp|PageDown)$/.test(event.code));
}

function wheelNotches(deltaY, mode) {
  if (!deltaY || !Number.isFinite(deltaY)) return 0;
  const scale = [100, 3, 1][mode] || 100;
  return -Math.sign(deltaY) * clamp(Math.round(Math.abs(deltaY) / scale), 1, 10);
}

const reasons = {
  offline: "Not connected to the capture host.",
  viewer: "Read-only. Another tab may have control.",
  no_session: "This host has not reported a session.",
  pending: "Waiting for the host to confirm the last command…",
  release_pending: "Waiting for the host to confirm input release…",
  release_blocked: "Input stays blocked until the host confirms release.",
  release_failed: "The host could not confirm releasing input. Check the source display. Control returns after the capture host restarts.",
  release_unknown: "Host release is not confirmed yet.",
  no_video: "Waiting for live video.",
  stale_video: "Video is stale. Waiting for fresh frames.",
  stream_stalled: "The host sees no progress on this video stream yet.",
  input_live: "Pause manual input before starting a session.",
  session_idle: "Start a session first.",
  session_starting: "Starting the host session…",
  session_running: "Manual input is blocked while the session runs.",
  session_paused: "Resume continues the session. Take manual control ends it.",
  session_stopping: "Stopping. Waiting for the host to release input…",
  session_stopped: "The session has stopped.",
  session_fault: "Session fault. Use Emergency release to reset."
};
function reasonText(code) {
  return Object.hasOwn(reasons, code) ? reasons[code] : "Not available right now.";
}

function gateReason(m, states) {
  if (!m.connected) return "offline";
  if (m.release === "failed") return "release_failed";
  if (!m.controller) return "viewer";
  if (!m.session) return "no_session";
  if (m.waiting || m.session.pending) return "pending";
  if (m.releasing) return "release_pending";
  if (!states.includes(m.session.state)) return "session_" + m.session.state;
  if (m.release !== undefined && m.release !== "sent") return "release_" + m.release;
  if (!m.videoReady) return "no_video";
  if (m.stale) return "stale_video";
  if (m.hostView === false) return "stream_stalled";
  return null;
}
function startReason(m) {
  return gateReason(m, ["idle", "stopped"]) ||
    (m.active || m.locking || m.enabling ? "input_live" : null);
}
function resumeReason(m) {
  return gateReason(m, ["paused"]);
}
function faultCause(m) {
  return sessionReasons[m.session?.last_error] || "The host reported a fault.";
}
function actionReason(m, format = consoleLanguage.t) {
  if (!m.connected) return reasons.offline + " Nothing is replayed after reconnecting.";
  if (m.release === "failed") return reasons.release_failed;
  if (!m.controller) return reasons.viewer;
  const state = m.session?.state;
  if (!state) return reasons.no_session;
  if (state === "fault") return "Check the capture host, then use Emergency release to reset.";
  if (state === "paused") return reasonText(resumeReason(m) || "session_paused");
  if (!["idle", "stopped"].includes(state)) return reasonText("session_" + state);
  const reason = startReason(m);
  if (reason) return reasonText(reason);
  return m.engine ? format("Ready. Start runs the host's configured session (engine: {0}).", m.engine) :
    "Ready. Start runs the host's configured session.";
}

function manualState(m) {
  if (!m.connected) return {code: "offline", text: "Not connected"};
  if (m.release === "failed") return {code: "release", text: "Blocked: release unconfirmed"};
  if (!m.controller) return {code: "viewer", text: "Watching only"};
  const s = m.session?.state;
  if (s === "fault") return {code: "blocked", text: "Blocked: session fault"};
  if (s && !["idle", "stopped"].includes(s)) return {code: "session", text: "Unavailable during session"};
  if (m.releasing || (m.release !== undefined && m.release !== "sent")) {
    return {code: "release", text: "Blocked: release unconfirmed"};
  }
  if (m.waiting || m.session?.pending) return {code: "pending", text: "Waiting for the host…"};
  if (m.enabling) return {code: "enabling", text: "Enabling input…"};
  if (m.active) return {code: "live", text: "Input live"};
  return {code: "paused", text: "Input paused"};
}

function manualReason(m, code) {
  if (!m.connected) return reasons.offline;
  if (code === "release") return reasons.release_blocked;
  if (!m.controller) return reasons.viewer;
  if (code === "blocked") return reasons.session_fault;
  if (code === "session") return "Stop the session first, or pause it and take manual control.";
  if (code === "pending") return reasons.pending;
  if (m.enabling) return "Waiting for the host to enable input…";
  if (m.locking) return "Waiting for pointer lock…";
  if (!m.videoReady) return reasons.no_video;
  if (m.stale) return "Video is stale.";
  if (m.blocked === "view_unavailable") return "The host sees no progress on this video stream.";
  if (m.blocked === "capture_unavailable") return "Capture is unavailable on the host.";
  return "Waiting for the host to allow manual input.";
}

function videoState(m) {
  if (!m.connected) return {code: "off", text: "No video"};
  if (!m.videoReady || !m.settled) return {code: "waiting", text: "Waiting"};
  if (m.stale) return {code: "stale", text: "Stale"};
  if (m.hostView === false || m.videoBlocked) return {code: "stalled", text: "Stalled"};
  return {code: "live", text: "Live"};
}
function controlSummary(m) {
  if (!m.connected) return "";
  if (m.release === "failed") return "Release failed";
  if (!m.controller) return "watching";
  const s = m.session?.state;
  if (s === "fault") return "Session fault";
  if (s === "starting") return "Session starting…";
  if (s === "running") return "Session running";
  if (s === "paused") return "Session paused";
  if (s === "stopping") return "Session stopping…";
  if (m.active) return "Input live";
  if (m.enabling) return "Enabling input…";
  if (m.release !== undefined && m.release !== "sent") return "Release unconfirmed";
  return "Input paused";
}
function stageNote(m) {
  if (m.link === "pairing_required") return "Pairing ended. Pair this device again.";
  if (m.link === "disconnected") return "Disconnected. Select Reconnect to continue.";
  if (m.link === "reconnecting") return "Connection lost. Reconnecting…";
  if (!m.connected) return "Connecting to the capture host…";
  if (!m.videoReady) return m.videoRetry ? "Video unavailable. Retrying…" : "Waiting for video…";
  if (!m.settled) return "";
  if (m.stale) return "Video is not updating. Input is paused.";
  if (m.hostView === false || m.videoBlocked) return "The video stream has stalled.";
  return "";
}

function guidance(m, format = consoleLanguage.t) {
  if (m.link === "pairing_required") return "Pair this device again with the code from the host operator.";
  if (!m.connected) return (m.link === "disconnected" ? "Select Reconnect." : "The app retries on its own.") +
    " Nothing is replayed after reconnecting and input stays paused.";
  if (m.release === "failed") return reasons.release_failed;
  if (m.session?.state === "fault") return format(
    "{0} Check the capture host. When it is safe, use Emergency release to reset.", faultCause(m));
  if (!m.controller) return "Another tab may have control. Reconnect when it disconnects.";
  if (m.release && m.release !== "sent") return "Waiting for the host to confirm release. Start and manual input stay blocked until it does.";
  if (["stale", "stalled"].includes(videoState(m).code)) {
    return "Video is not updating. Check the capture host and the link. Enable input again once the picture moves.";
  }
  return "No action needed.";
}

function rttLevel(ms) {
  return !Number.isFinite(ms) ? "none" : ms < 150 ? "good" : ms < 400 ? "slow" : "poor";
}
function linkHealth(samples, deadmanMs = 800) {
  if (samples.length < 3) return "unknown";
  return Math.max(...samples) - Math.min(...samples) + 100 >= .75 * deadmanMs ? "unsteady" : "steady";
}
function transitSlow(streamFps, captureFps, presetFps) {
  const expected = Math.min(presetFps, captureFps > 0 ? captureFps : presetFps);
  return streamFps > 0 && streamFps < .7 * expected;
}

function displayShortcut(event, live) {
  if (live || event.repeat || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.isComposing ||
      event.target?.closest?.("input, textarea, select, dialog, [contenteditable]")) return null;
  if (typeof event.key !== "string" || event.key.length !== 1) return null;
  return {f: "fullscreen", d: "details", h: "hud", v: "view", q: "quality", c: "chrome"}[event.key.toLowerCase()] ?? null;
}

function freezeSummary(value) {
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) freezeSummary(item);
    Object.freeze(value);
  }
  return value;
}

function workstation() {
  const surface = byId("surface");
  const guide = byId("guide");
  const sessions = "BroadcastChannel" in window ? new BroadcastChannel("adjust-session") : null;
  const arm = byId("arm");
  const retry = byId("retry");
  const keys = new Set(), buttons = new Set();
  let image = byId("screen");
  let socket = null, generation = 0, failures = 0, reconnectTimer, watchdog;
  let connected = false, controller = false, stopped = false, expired = false;
  let videoReady = false, stale = true, frameTimer, timingTimer, videoFailures = 0;
  let manual, viewId, enableTimer, typingGrant;
  let active = false, relative = false, locking = false, releaseTimer;
  let movement = null, moveTimer, lastMove = 0;
  let lastResponse = 0, lastPing = 0, started = 0;
  let session = null, commandId = 0, waiting = null, ackTimer, confirmTimer;
  let releaseStatus, hostView, streamSeen = false, decodedAt = 0, sessionSeen = false;
  let focused = false, detailsOpen = false, hasError = false, deadman = false;
  let showingHint = false;
  let quietUntil = 0, nextQuality = 0;
  let level = "none", slow = 0;
  const samples = [];
  let hostPoint = null, frameRect = null, rectAt = 0;
  const staleRect = () => { frameRect = null; };
  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(staleRect) : null;
  let link = "connecting", reconnects = 0, loaded = false, summary = null;
  let modes = null, features = [], limits = null, sequenceId = 0, sequencing = null;
  let stats = {}, pendingCommand = null;
  const subscribers = new Set();
  function notify() {
    for (const fn of subscribers) {
      try { fn(); } catch { /* Optional controls cannot block supervision. */ }
    }
  }
  const locked = () => document.pointerLockElement === surface;
  const access = () => inputPolicy(session, connected && controller, Boolean(waiting || releaseTimer), releaseStatus);
  const manualBlocked = () => !access().manual;
  const fresh = () => videoReady && !stale;
  const ready = () => fresh() && !manualBlocked() && (manual === undefined || manual?.ready === true);
  const videoBlocked = () => controller && (manual === null ||
    ["capture_unavailable", "view_unavailable"].includes(manual?.blocked_reason));
  const canSend = () => ready() && !sequencing && !typingGrant && active && document.activeElement === surface &&
    !document.hidden && (!relative || locked());

  // These nodes survive stream replacements. All writers use the same gate,
  // including transient notices, resets on disconnect and Stop confirmation.
  const shown = new Map();
  function changed(id, property, value) {
    const key = id + "\n" + property;
    if (shown.has(key) && shown.get(key) === value) return false;
    shown.set(key, value);
    return true;
  }
  // Keep one source per translated property, including transient messages.
  // A language change never replays a command or restarts a timeout.
  const sources = new Map();
  const message = (...parts) => parts;
  function put(id, prop, value) {
    if (prop === "title" || prop === "textContent") {
      const key = id + "\n" + prop;
      if (sources.get(key) === value && sources.has(key)) return;
      sources.set(key, value);
      value = consoleLanguage.t(value);
    }
    if (changed(id, prop, value)) byId(id)[prop] = value;
  }
  consoleLanguage.subscribe(() => {
    for (const [key, source] of sources) {
      const [id, prop] = key.split("\n");
      const value = consoleLanguage.t(source);
      shown.set(key, value);
      byId(id)[prop] = value;
    }
    image.alt = consoleLanguage.t("Source display");
    staleRect();
  });
  function mark(id, name, value) {
    if (changed(id, "data-" + name, value)) byId(id).dataset[name] = value;
  }
  function flag(id, name, on) {
    if (changed(id, "." + name, on)) byId(id).classList.toggle(name, on);
  }
  function aria(id, name, value) {
    if (changed(id, name, value)) byId(id).setAttribute(name, String(value));
  }
  function text(id, value) {
    put(id, "textContent", value);
  }
  function line(id, value) {
    text(id, value);
    put(id, "title", value);
  }
  if (window.operatorShell?.version === 1) mark("app", "shell", "desktop");

  const settled = () => streamSeen || (videoReady && performance.now() - decodedAt > 2000);
  const model = () => ({
    link, connected, controller, relative, session, waiting: waiting !== null, releasing: Boolean(releaseTimer),
    release: releaseTimer && releaseStatus !== "failed" ? "pending" : releaseStatus,
    videoReady, stale, hostView, videoBlocked: videoBlocked(), videoRetry: videoFailures > 0, settled: settled(),
    blocked: manual?.blocked_reason, active, locking, enabling: Boolean(enableTimer), engine: modes?.engine
  });

  function notice(message) {
    showingHint = false;
    line("notice", message);
  }
  function chrome(min) {
    focused = min;
    mark("app", "chrome", min ? "min" : "full");
    aria("chrome-toggle", "aria-pressed", min);
    if (min) details(false);
    staleRect();
  }
  function details(open) {
    detailsOpen = open;
    put("details", "hidden", !open);
    aria("details-toggle", "aria-expanded", open);
    staleRect();
  }
  function error(message) {
    hasError = !!message;
    if (hasError && focused) chrome(false);
    put("error", "hidden", !message);
    text("error", message);
  }
  function connection(label) {
    link = label.toLowerCase().replace(" ", "_");
    text("link", label);
    text("role", connected ? (controller ? "Controller" : "Read-only") : "Offline");
    put("retry", "hidden", connected && controller);
    text("retry", expired ? "Pair again" : connected ? "Reconnect for control" : "Reconnect");
    put("disconnect", "disabled", stopped);
    controls();
  }
  function counts() {
    text("keys", keys.size);
    text("buttons", buttons.size);
    notify();
  }

  function wan() {
    return {rtt: level, link: linkHealth(samples, summary?.deadman_ms), transit: slow >= 3 ? "slow" : "normal"};
  }
  function showDetails(m) {
    if (!detailsOpen) return;
    const {link: health, transit} = wan();
    const source = summary?.capture;
    text("d-rtt", samples.length ? message("{0} ms · worst {1} ms", stats.rtt_ms, Math.max(...samples)) : "—");
    text("d-link", health === "unsteady" ? message(
      "Unsteady. If no heartbeat reaches the host for {0} s, the host releases input and stops a running session.",
      (summary?.deadman_ms ?? 800) / 1000) :
      health === "steady" ? "Steady" : "—");
    text("d-reconnects", reconnects);
    text("d-res", !videoReady ? "—" : source?.width ?
      message("{0} × {1} shown · source {2} × {3}", image.naturalWidth, image.naturalHeight, source.width, source.height) :
      message("{0} × {1} shown", image.naturalWidth, image.naturalHeight));
    text("d-view", hostView === undefined ? "Not reported" : hostView ? "Yes" : "No");
    text("d-held", stats.held_keys == null ? "—" : message("{0} keys · {1} buttons", stats.held_keys, stats.held_buttons));
    const fps = presets[byId("quality").value].fps;
    text("d-hint", transit === "slow" ? message(
      "The stream delivers {0} of {1} frames per second. The link or the host encoder is the limit. Try Low or Saver.",
      stats.stream_fps, Math.min(fps, stats.capture_fps || fps)) :
      level === "poor" ? "Round trip is high. Pointer and video will lag. Try Low or Saver." : "");
    text("d-guide", guidance(m, message));
  }
  function rtt(ms) {
    if (ms != null) {
      samples.push(ms);
      if (samples.length > 10) samples.shift();
      if (rttLevel(ms) === rttLevel(samples.at(-2))) level = rttLevel(ms);
    } else {
      samples.length = 0;
      level = "none";
    }
    text("rtt", ms == null ? "—" : ms + " ms");
    mark("rtt", "level", level);
    put("pill-link", "title", level === "poor" ? "High latency. The pointer will feel delayed. Try Low or Saver." :
      "Connection between this app and the capture host");
    showDetails(model());
  }
  function check(id, ok, yes, no) {
    mark(id, "ok", ok === null ? "na" : String(ok));
    text(id, ok ? yes : no);
  }
  function sessionControls(m, liveVideo) {
    const owner = connected && controller && session;
    const available = owner && !session.pending && !waiting && !releaseTimer;
    const start = !available || manualBlocked() || !fresh() || active || locking || Boolean(enableTimer) || hostView === false;
    const resume = !available || session.state !== "paused" || !videoReady || stale || hostView === false ||
      (releaseStatus !== undefined && releaseStatus !== "sent");
    put("session-start", "disabled", start);
    put("session-pause", "disabled", !available || session.state !== "running");
    put("session-resume", "disabled", resume);
    put("session-takeover", "disabled", !access().takeover);
    put("session-stop", "disabled", !available || !["running", "paused"].includes(session.state));
    put("session-emergency", "disabled", !owner);
    line("action-reason", actionReason(m, message));
    put("session-start", "title", start ? reasonText(startReason(m)) : "Start the host session");
    put("session-resume", "title", resume ? reasonText(resumeReason(m)) : reasons.session_paused);
    const busy = m.releasing ? reasons.release_pending : reasons.pending;
    put("session-pause", "title", available ? "Pause the session" : busy);
    put("session-stop", "title", available ? "Select twice within five seconds to stop" : busy);
    put("session-takeover", "title", access().takeover ? "End the paused session and release input" :
      m.release && m.release !== "sent" ? reasonText("release_" + m.release) : busy);
    check("ready-control", controller, "Controller", "Not controller");
    check("ready-video", liveVideo, "Live video", "No live video");
    check("ready-release", m.release === "sent", "Release confirmed", "Release unconfirmed");
    check("ready-engine", m.engine ? true : null, message("Engine: {0}", m.engine), "Engine: not reported");
  }
  function controls() {
    if (videoReady && !stale && hostView !== false && !videoBlocked()) streamSeen = true;
    const m = model(), video = videoState(m), input = manualState(m), note = stageNote(m);
    const frozen = video.code === "stale" || video.code === "stalled";
    const state = session?.state || "offline";
    if (focused && (!connected || hasError || frozen || state === "fault" || m.release === "failed")) chrome(false);
    mark("app", "link", link);
    mark("app", "role", !connected ? "offline" : controller ? "controller" : "viewer");
    mark("app", "video", video.code);
    mark("app", "session", state);
    mark("app", "input", input.code);
    mark("app", "chrome", focused ? "min" : "full");
    text("video-state", video.text);
    text("control-state", controlSummary(m));
    flag("surface", "active", active);
    flag("surface", "frozen", frozen);
    text("placeholder", note);
    put("placeholder", "hidden", !note);
    put("stop", "disabled", !connected || !controller);
    mark("release-state", "release", m.release ?? "unknown");
    text("release-state", releaseLabel(m.release));
    text("input-state", input.text);
    const blocked = !ready() || locking || Boolean(enableTimer);
    const why = blocked ? manualReason(m, input.code) : "";
    put("arm", "hidden", connected && !controller);
    put("arm", "disabled", blocked);
    text("arm", active ? "Pause input" : relative ? "Lock pointer" : "Enable input");
    put("arm", "title", why || (active ? "Pause input" : "Enable keyboard and pointer control"));
    line("manual-reason", why);
    // A stream can stall or recover without a new session sequence. Keep
    // explicit notices (especially release acknowledgements) until replaced.
    if (showingHint) line("notice", sessionHint(video.code === "live"));
    put("abs", "disabled", manualBlocked());
    put("rel", "disabled", manualBlocked() || !surface.requestPointerLock);
    sessionControls(m, video.code === "live");
    showDetails(m);
    counts();
  }

  function cancelStop() {
    clearTimeout(confirmTimer);
    confirmTimer = null;
    text("session-stop", "Stop");
    flag("session-stop", "confirm", false);
  }

  function sessionHint(liveVideo) {
    if (releaseStatus === "failed") {
      // Legacy hosts have no action bar. Viewers have no manual-reason line.
      if (!session) return reasons.release_failed;
      return controller ? "" : reasons.release_blocked;
    }
    if (session?.state === "fault") return "Check the capture host before using Emergency release to reset.";
    if (session?.pending === "takeover") return "Ending the paused session. Waiting for input release…";
    if (session?.state === "stopping") return "Waiting for the session to stop and release input…";
    if (session?.state === "paused" && !session.pending) return "Take manual control ends the paused session.";
    if (session?.state === "running") return "For manual input, use Stop or Emergency release first.";
    if (session && !["idle", "stopped"].includes(session.state)) return "Stop the session to enable manual input.";
    if (deadman) return "The host released input after a gap in the control link and stopped any running session. Enable input again when the link is steady.";
    if (!liveVideo) return "Wait for live video before enabling input.";
    return "Enable input when you are ready.";
  }

  function showSession(next) {
    if (next && session && next.seq <= session.seq) return;
    cancelStop();
    session = next;
    if (next) sessionSeen = true;
    const state = next?.state || "offline";
    put("session-panel", "hidden", !sessionSeen);
    mark("session-panel", "state", state);
    mark("session-state", "state", state);
    text("session-state", state[0].toUpperCase() + state.slice(1));
    text("session-seq", next ? "#" + next.seq : "");
    line("session-error", next?.last_error ? sessionReasons[next.last_error] || "Session fault." : "");
    if (!next) line("session-note", "");
    if (controller && next && !releaseTimer) showingHint = true;
    if (manualBlocked()) clearInput();
    else controls();
  }

  function settleCommand(result) {
    pendingCommand?.(result);
    pendingCommand = null;
  }

  function command(name, resolve) {
    if (!controller || !connected || !session) return;
    if (name === "stop" && !confirmTimer) {
      text("session-stop", "Confirm stop");
      flag("session-stop", "confirm", true);
      confirmTimer = setTimeout(cancelStop, 5000);
      return;
    }
    cancelStop();
    const id = ++commandId;
    if (!send({type: "session", command: name, id})) {
      resolve?.({ok: false, reason: "offline"});
      return;
    }
    settleCommand({ok: false, reason: "superseded"});
    pendingCommand = resolve;
    clearTimeout(ackTimer);
    waiting = id;
    clearInput();
    line("session-note", message("{0} requested…", sessionLabels[name]));
    ackTimer = setTimeout(() => {
      settleCommand({ok: false, reason: "timeout"});
      lost();
      error("Session command unconfirmed. Check the capture host.");
    }, 2500);
  }

  function acknowledge(data) {
    if (data.id !== waiting) return;
    settleCommand({ok: data.ok, reason: data.reason, joined: data.joined ?? false,
      release_status: data.release_status, session: {...data.session}});
    clearTimeout(ackTimer);
    waiting = null;
    showSession(data.session);
    const label = sessionLabels[data.command];
    if (!data.ok) chrome(false);
    line("session-note", data.ok ? message("{0} accepted.", label) :
      message("{0} rejected. {1}", label, sessionReasons[data.reason] || "Check the session state."));
    controls();
  }

  // Never queue input for later delivery or replay it on a new socket.
  function send(message) {
    if (socket?.readyState !== WebSocket.OPEN) return false;
    try {
      if (socket.bufferedAmount > 16384 && message.type !== "release_all" &&
          message.command !== "emergency_release") {
        lost();
        return false;
      }
      socket.send(JSON.stringify(message));
      return true;
    } catch {
      lost();
      return false;
    }
  }

  function clearInput() {
    if (active || locking || enableTimer) quietUntil = performance.now() + 1000;
    hostPoint = null;
    clearTimeout(enableTimer);
    enableTimer = null;
    typingGrant?.resolve(false);
    typingGrant = null;
    if (sequencing) sequencing.cancelled = true;
    active = locking = false;
    keys.clear();
    buttons.clear();
    clearTimeout(moveTimer);
    moveTimer = movement = null;
    if (locked()) document.exitPointerLock();
    controls();
  }

  function release(force = false) {
    if (force) cancelStop();
    const needed = active || locking || enableTimer || force;
    clearInput();
    if (!needed) return;
    if (!controller || !connected) {
      notice("Input paused. This tab has no control.");
      return;
    }
    if (releaseTimer) return;
    if (!send({type: "release_all"})) {
      notice("Input paused. Host confirmation unavailable.");
      return;
    }
    notice("Release requested. Waiting for the host…");
    releaseTimer = setTimeout(() => {
      lost();
      error("Release unconfirmed. Check the connection before resuming.");
    }, 2500);
    controls();
  }

  function enable() {
    if (!ready() || enableTimer || guide.open || document.hidden) return;
    surface.focus({preventScroll: true});
    if (relative && !locked() && !typingGrant) {
      if (locking) return;
      locking = true;
      controls();
      try {
        surface.requestPointerLock()?.catch(lockFailed);
      } catch {
        lockFailed();
      }
      return;
    }
    // Retain compatibility with a manual-only host without a gate.
    if (manual === undefined) return activate();
    if (!send({type: "enable_input"})) return;
    enableTimer = setTimeout(() => {
      lost();
      error("Input enable unconfirmed. Check the connection.");
    }, 2500);
    controls();
  }

  function activate() {
    staleRect();
    deadman = false;
    active = true;
    typingGrant?.resolve(true);
    error("");
    notice("Esc releases all input. Tab returns to the controls.");
    controls();
  }

  // A deliberate "Enable and type" uses the same host grant as Enable input.
  // Suppress ordinary forwarding for its entire lifetime, including chunk gaps.
  function enableTyping() {
    if (!features.includes("key_sequence") || !ready() || manual?.ready !== true ||
        active || locking || enableTimer || sequencing || guide.open || document.hidden ||
        !document.hasFocus()) return Promise.resolve(false);
    return new Promise(resolve => {
      typingGrant = {resolve};
      enable();
      if (!enableTimer) clearInput();
    });
  }

  function lockFailed() {
    if (!locking) return;
    clearInput();
    error("Pointer lock was declined. Try again or select Absolute.");
  }
  document.addEventListener("pointerlockerror", lockFailed);
  document.addEventListener("pointerlockchange", () => {
    if (locked()) {
      if (!locking || !ready() || document.hidden || document.activeElement !== surface) {
        clearInput();
        return;
      }
      locking = false;
      enable();
    } else if (relative) {
      release();
    }
  });

  function clearVideo() {
    clearTimeout(frameTimer);
    videoReady = false;
    image.onload = image.onerror = null;
    image.hidden = true;
    image.src = "";
    image.removeAttribute("src");
    controls();
  }

  function startVideo() {
    if (!connected) return;
    release();
    streamSeen = false;
    slow = 0;
    if (hostView !== undefined) hostView = false;
    staleRect();
    clearVideo();
    // An old request's late load/error must never enable a replacement.
    const next = image.cloneNode(false);
    image.replaceWith(next);
    image = next;
    if (observer) {
      observer.disconnect();
      for (const node of [surface, image, byId("header"), byId("session-panel"), byId("error")]) observer.observe(node);
    }
    const fail = () => {
      if (image !== next || !connected) return;
      release(controller && manualBlocked());
      videoFailures++;
      clearVideo();
      if (videoFailures >= 3) {
        videoFailures = 0;
        lost();
      } else {
        frameTimer = setTimeout(startVideo, retryDelay(videoFailures));
      }
    };
    next.onerror = fail;
    next.onload = () => {
      if (image !== next || !connected || !next.naturalWidth || videoReady) return;
      clearTimeout(frameTimer);
      videoFailures = 0;
      videoReady = true;
      next.hidden = false;
      decodedAt = performance.now();
      staleRect();
      controls();
    };
    frameTimer = setTimeout(fail, 10000);
    const query = new URLSearchParams(presets[byId("quality").value]);
    if (viewId != null) query.set("view", viewId);
    next.src = "/stream.mjpg?" + query;
  }

  function setStale(old) {
    if (old === stale) return;
    stale = old;
    if (old) {
      release();
      if (settled()) error("Capture timing unavailable or at least two seconds old. Input paused.");
    } else {
      error("");
    }
    controls();
  }

  function updateStats(data) {
    const metric = (id, value, unit) => {
      text(id, Number.isFinite(value) && value >= 0
        ? (unit === "fps" ? value.toFixed(1) : Math.round(value)) + " " + unit : "—");
    };
    metric("capture", data.capture_fps ?? data.capture?.fps, "fps");
    metric("stream", data.stream_fps ?? data.stream?.fps, "fps");
    const age = "frame_age_ms" in data ? data.frame_age_ms : data.capture?.frame_age_ms;
    stats = {
      capture_fps: data.capture_fps ?? data.capture?.fps ?? null,
      stream_fps: data.stream_fps ?? data.stream?.fps ?? null,
      held_keys: data.held_keys ?? data.held?.keys ?? null,
      held_buttons: data.held_buttons ?? data.held?.mouse_buttons ?? null,
      frame_age_ms: age ?? null, rtt_ms: stats.rtt_ms ?? null
    };
    metric("age", age, "ms");
    clearTimeout(timingTimer);
    setStale(!freshAge(age));
    if (!stale) timingTimer = setTimeout(() => setStale(true), 2000 - age);
  }

  function updateManual(next) {
    if (manual === undefined) return controls();
    const wasBlocked = !manual?.ready;
    manual = next ?? null;
    if (active && (!manual || (manual.armed && !ready()))) release();
    else if ((active && !manual?.armed) || (locking && !ready())) clearInput();
    if (controller && !manualBlocked()) {
      if (videoBlocked()) {
        if (settled()) error("Video missing or stale. Input paused. Check the live view before enabling again.");
      } else if (manual.last_loss) {
        error("Video was interrupted. Verify motion and enable input again.");
      } else if (wasBlocked && manual.ready && !stale) {
        error("");
      }
    }
    controls();
  }

  function ownership(value) {
    if (focused && value !== controller) chrome(false);
    if (!value) {
      hostView = undefined;
      clearTimeout(releaseTimer);
      releaseTimer = null;
      clearInput();
    }
    controller = value;
    showingHint = value || deadman || releaseStatus === "failed";
    connection("Connected");
    if (!showingHint) notice("Another tab may have control. Reconnect when it disconnects.");
  }

  function receive(data) {
    if (data.type === "hello" && data.ok === true && typeof data.controller === "boolean") {
      if (connected || data.version !== 1) return lost();
      connected = true;
      started = performance.now();
      releaseStatus = data.release_status;
      modes = data.modes ?? null;
      features = Array.isArray(data.features) ? data.features.slice() : [];
      limits = features.includes("key_sequence") ? data.sequence ?? null : null;
      manual = data.manual;
      viewId = data.view_id;
      text("host-modes", modes
        ? message("Capture {0} · Manual {1} · Engine {2}", modes.capture, modes.manual, modes.engine) : "");
      if (!stale) error("");
      ownership(data.controller);
      if (data.session) showSession(data.session);
      startVideo();
      return;
    }
    if (data.type === "error") {
      finishSequence({ok: false, reason: data.code === "session_active" ? data.code : "rejected"});
      settleCommand({ok: false, reason: "unavailable"});
      if (data.code === "release_failed" || data.code === "unavailable") {
        releaseStatus = data.code === "release_failed" ? "failed" : "unknown";
        if (releaseStatus === "failed") showingHint = true;
        clearInput();
        error("Release unconfirmed. Check the capture host and input device.");
        return;
      }
      if (["capture_unavailable", "view_unavailable", "input_disabled"].includes(data.code)) {
        clearInput();
        error("Manual input paused. Check live video and enable input again.");
        return;
      }
      if (data.code === "session_active") {
        clearInput();
        notice("Manual input unavailable during a session.");
        return;
      }
      release();
      error("The host rejected a request. Check the connection and input settings.");
      return;
    }
    if (!connected) return;
    if (data.release_status !== undefined && releaseStatus !== data.release_status) {
      releaseStatus = data.release_status;
      if (releaseStatus === "failed") showingHint = true;
      if (releaseStatus !== "sent") clearInput();
      else controls();
    }
    switch (data.type) {
      case "sequence_ack":
      case "sequence_done":
        if (sequencing && sequencing.id === data.id && (data.type === "sequence_done" || !data.ok)) {
          finishSequence({ok: data.ok, reason: data.reason, steps_done: data.steps_done});
          if (data.type === "sequence_done" && !data.ok) {
            clearInput();
            if (["capture_unavailable", "view_unavailable"].includes(data.reason)) {
              updateManual({ready: false, armed: false, blocked_reason: data.reason, last_loss: data.reason});
            }
          }
        }
        break;
      case "state":
        if (typeof data.controller === "boolean" && data.controller !== controller) {
          ownership(data.controller);
        }
        hostView = controller && typeof data.view_ready === "boolean" ? data.view_ready : undefined;
        slow = transitSlow(data.stream_fps, data.capture_fps, presets[byId("quality").value].fps) ? slow + 1 : 0;
        updateStats(data);
        if (data.session) showSession(data.session);
        updateManual(data.manual);
        break;
      case "manual_ack":
        if (!enableTimer) break;
        updateManual(data.manual);
        if (data.ok !== true || manual?.armed !== true || !ready() || document.hidden ||
            document.activeElement !== surface || (relative && !locked() && !typingGrant)) {
          if (data.ok === false) clearInput();
          else release();
          error("Input paused. Check live video and enable input again.");
          break;
        }
        clearTimeout(enableTimer);
        enableTimer = null;
        activate();
        break;
      case "session_ack":
        acknowledge(data);
        break;
      case "pong":
        if (Number.isFinite(data.t)) {
          stats.rtt_ms = Math.max(0, Date.now() - data.t);
          rtt(stats.rtt_ms);
        }
        break;
      case "released":
        clearTimeout(releaseTimer);
        releaseTimer = null;
        releaseStatus = "sent";
        if (data.reason === "deadman") deadman = true;
        showingHint = deadman;
        clearInput();
        if (!deadman) notice("Host sent release. Check the session state.");
        break;
    }
  }

  function drop() {
    generation++;
    settleCommand({ok: false, reason: "offline"});
    finishSequence({ok: false, reason: "offline"});
    features = [];
    limits = modes = summary = null;
    stats = {};
    sequenceId = 0;
    clearInterval(watchdog);
    clearTimeout(reconnectTimer);
    clearTimeout(releaseTimer);
    clearTimeout(ackTimer);
    waiting = null;
    commandId = 0;
    releaseTimer = null;
    releaseStatus = "unknown";
    text("host-modes", "");
    hostView = undefined;
    streamSeen = false;
    slow = 0;
    const previous = socket;
    socket = null;
    connected = controller = false;
    manual = viewId = undefined;
    stale = true;
    showSession(null);
    previous?.close();
    clearInput();
    clearVideo();
    updateStats({});
    rtt(null);
  }

  function lost() {
    if (stopped) return;
    reconnects++;
    if (connected && performance.now() - started > 5000) failures = 0;
    drop();
    const delay = retryDelay(failures++);
    connection("Reconnecting");
    notice(message("Connection lost. Retrying in {0} s.", delay / 1000));
    reconnectTimer = setTimeout(connect, delay);
  }

  function disconnect() {
    release(true);
    stopped = true;
    drop();
    connection("Disconnected");
    notice("Input paused. Reconnect to start a new session.");
  }

  function expire() {
    expired = true;
    disconnect();
    guide.close();
    connection("Pairing required");
    notice("The session ended.");
    error("Please pair this browser again.");
  }
  sessions?.addEventListener("message", event => {
    if (event.data === "logout") expire();
  });

  async function connect() {
    if (expired) return location.replace("/");
    release();
    drop();
    stopped = false;
    const current = generation;
    connection(failures ? "Reconnecting" : "Connecting");
    notice("Checking the connection…");
    try {
      const response = await fetch("/api/state", {
        cache: "no-store", mode: "same-origin", redirect: "error", signal: AbortSignal.timeout(6000)
      });
      if (generation !== current) return;
      if ([401, 403].includes(response.status)) return expire();
      if (!response.ok) throw Error();
      const state = await response.json();
      if (generation !== current) return;
      if (!state.ok) throw Error();
      summary = freezeSummary({
        capture: pick(state.capture, "width height fps frame_age_ms available"),
        stream: pick(state.stream, "width height fps quality"),
        connections: pick(state.connections, "viewers controllers"),
        errors: state.errors, deadman_ms: state.deadman_ms
      });
      if (!loaded && Array.isArray(state.features)) {
        loaded = true;
        for (const file of ["keys", "hud", "diag", "bridge"]) {
          const script = document.createElement("script");
          script.async = false;
          script.src = "/assets/" + file + ".js";
          document.head.append(script);
        }
      }
      updateStats(state);
      if (state.session) showSession(state.session);
      socket = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws");
      lastResponse = performance.now();
      lastPing = 0;
      socket.onopen = () => {
        if (generation === current) send({type: "hello", client: "adjust", version: 1});
      };
      socket.onmessage = event => {
        if (generation !== current) return;
        lastResponse = performance.now();
        try {
          receive(JSON.parse(event.data));
          notify();
        } catch {
          lost();
        }
      };
      socket.onclose = () => {
        if (generation === current) lost();
      };
      watchdog = setInterval(() => {
        const now = performance.now();
        if (now - lastResponse > 5000) return lost();
        if (!connected) return;
        if (!send({type: "heartbeat", t: Date.now()})) return;
        if (now - lastPing >= 1000) {
          lastPing = now;
          send({type: "ping", t: Date.now()});
        }
      }, 100);
    } catch {
      if (generation === current) lost();
    }
  }

  function toggleFocus() {
    release();
    chrome(!focused);
    controls();
  }
  function toggleDetails() {
    release();
    if (focused) chrome(false);
    details(!detailsOpen);
    controls();
  }
  function shortcut(action) {
    const mode = byId("view-mode"), hud = byId("hud-toggle");
    switch (action) {
      case "fullscreen":
        if (!document.fullscreenEnabled) return false;
        fullscreen();
        break;
      case "details": toggleDetails(); break;
      case "chrome": toggleFocus(); break;
      case "hud":
        if (!hud.onclick) return false;
        hud.click();
        break;
      case "view":
        if (!mode.onchange) return false;
        mode.value = {fit: "actual", actual: "fill", fill: "fit"}[mode.value];
        staleRect();
        mode.onchange();
        break;
      case "quality": {
        const now = performance.now();
        if (now < nextQuality || ["starting", "running", "stopping"].includes(session?.state)) return false;
        nextQuality = now + 300;
        const quality = byId("quality");
        quality.value = {saver: "low", low: "medium", medium: "sharp", sharp: "high", high: "saver"}[quality.value];
        startVideo();
        break;
      }
      default: return false;
    }
    return true;
  }

  window.addEventListener("keydown", event => {
    const now = performance.now(), quiet = now < quietUntil;
    if (quiet) quietUntil = now + 1000;
    if (event.code === "Escape" || event.key === "Escape") {
      if (!event.repeat) release(true);
      return; // Allow the browser to close the dialog or exit fullscreen/lock.
    }
    const busy = active || locking || enableTimer || typingGrant || sequencing || releaseTimer || quiet;
    if (!guide.open && !byId("paste")?.open && shortcut(displayShortcut(event, busy))) {
      event.preventDefault();
      return;
    }
    if (event.target !== surface) return;
    if (!active && event.code === "Enter" && !event.repeat) {
      event.preventDefault();
      enable();
      return;
    }
    if (!canSend() || !event.code || event.code === "Unidentified") return;
    if (browserShortcut(event)) return release();
    event.preventDefault();
    if (event.repeat || keys.has(event.code)) return;
    if (send({type: "key", action: "down", code: event.code})) {
      keys.add(event.code);
      counts();
    }
  });
  window.addEventListener("keyup", event => {
    if (!keys.delete(event.code)) return;
    event.preventDefault();
    send({type: "key", action: "up", code: event.code});
    counts();
  });

  window.addEventListener("resize", staleRect, {passive: true});
  window.addEventListener("scroll", staleRect, {passive: true});
  byId("view-mode").addEventListener("change", staleRect);

  function position(event, fresh = false) {
    const now = performance.now();
    if (fresh || !frameRect || now - rectAt > 250) {
      frameRect = image.getBoundingClientRect();
      rectAt = now;
    }
    return framePoint(frameRect, image.naturalWidth, image.naturalHeight, event, buttons.size > 0);
  }
  function flushMove(force = false) {
    clearTimeout(moveTimer);
    moveTimer = null;
    // Keep only the newest absolute point on a busy uplink. Edges and
    // relative movement never wait for the buffer to drain.
    if (!force && movement?.mode === "abs" && socket?.bufferedAmount > 2048 && canSend()) {
      moveTimer = setTimeout(flushMove, 17);
      return;
    }
    const pending = movement;
    movement = null;
    if (!pending || !canSend()) return;
    if (pending.mode === "rel" && !pending.dx && !pending.dy) return;
    lastMove = performance.now();
    if (send({type: "mouse_move", ...pending}) && pending.mode === "abs") hostPoint = pending;
  }
  window.addEventListener("mousemove", event => {
    if (!canSend()) return;
    if (relative) {
      if (!movement && !Math.round(event.movementX) && !Math.round(event.movementY)) return;
      // Sum deltas between sends. Replacing them would drop part of a turn.
      const delta = (a, b) => clamp((a ?? 0) + Math.round(b), -127, 127);
      movement = {mode: "rel", dx: delta(movement?.dx, event.movementX),
        dy: delta(movement?.dy, event.movementY)};
    } else {
      if (event.target !== surface && !buttons.size) return;
      const point = position(event);
      if (!point) return;
      if (!movement && hostPoint && point.x === hostPoint.x && point.y === hostPoint.y) return;
      movement = {mode: "abs", ...point};
    }
    moveTimer ??= setTimeout(flushMove, Math.max(0, 17 - (performance.now() - lastMove)));
  });
  const buttonNames = ["left", "middle", "right"];
  surface.addEventListener("mousedown", event => {
    const button = buttonNames[event.button];
    if (!button || !canSend() || buttons.has(button)) return;
    event.preventDefault();
    const point = relative ? {} : position(event, true);
    if (!point) return;
    flushMove(true);
    if (canSend() && send({type: "mouse_button", button, down: true, ...point})) {
      if (!relative) hostPoint = point;
      buttons.add(button);
      counts();
    }
  });
  window.addEventListener("mouseup", event => {
    const button = buttonNames[event.button];
    if (!buttons.has(button)) return;
    event.preventDefault();
    const point = relative ? {} : position(event, true);
    flushMove(true);
    if (!canSend()) return release();
    buttons.delete(button);
    if (send({type: "mouse_button", button, down: false, ...point}) && !relative) hostPoint = point;
    counts();
  });
  surface.addEventListener("contextmenu", event => event.preventDefault());
  surface.addEventListener("auxclick", event => event.preventDefault());
  surface.addEventListener("pointercancel", () => release());
  document.addEventListener("mouseleave", () => {
    if (buttons.size && !relative) release();
  });
  surface.addEventListener("wheel", event => {
    if (!canSend() || event.ctrlKey || (!relative && !position(event, true))) return;
    event.preventDefault();
    const delta = wheelNotches(event.deltaY, event.deltaMode);
    if (!delta) return;
    flushMove(true);
    if (canSend()) send({type: "wheel", delta});
  }, {passive: false});

  // Focus loss must release manual input and pointer capture. An active host
  // session (automatic run) continues and keeps its controller slot; only an
  // explicit Stop/Emergency, page unload or connection loss interrupts it.
  function releaseOnFocusLoss() {
    if (active || locking || enableTimer || sequencing || typingGrant) {
      release();
    } else {
      clearInput();
      controls();
    }
  }
  window.addEventListener("blur", releaseOnFocusLoss);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) releaseOnFocusLoss();
  });
  window.addEventListener("pagehide", disconnect);
  window.addEventListener("pageshow", event => {
    if (event.persisted) location.replace("/");
  });
  surface.addEventListener("blur", () => release());
  arm.addEventListener("mousedown", event => event.preventDefault());
  arm.addEventListener("click", () => active ? release() : enable());
  byId("stop").addEventListener("mousedown", event => event.preventDefault());
  byId("stop").addEventListener("click", () => release(true));
  for (const name of Object.keys(sessionLabels)) {
    const button = byId(name === "emergency_release" ? "session-emergency" : "session-" + name);
    button.addEventListener("click", () => command(name));
  }
  byId("quality").addEventListener("change", startVideo);
  for (const mode of ["abs", "rel"]) {
    const pointerTitle = originalTitles.get(byId(mode)) ?? byId(mode).title;
    byId(mode).addEventListener("click", () => {
      release();
      relative = mode === "rel";
      aria("abs", "aria-pressed", !relative);
      aria("rel", "aria-pressed", relative);
      if (!releaseTimer) notice(pointerTitle);
      controls();
    });
  }
  byId("chrome-toggle").addEventListener("click", toggleFocus);
  byId("details-toggle").addEventListener("click", toggleDetails);
  put("full", "disabled", !document.fullscreenEnabled);
  async function fullscreen() {
    release();
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      error("Fullscreen could not start. Check browser permissions.");
    }
  }
  byId("full").addEventListener("click", fullscreen);
  document.addEventListener("fullscreenchange", () => {
    staleRect();
    release();
    const full = Boolean(document.fullscreenElement);
    aria("full", "aria-pressed", full);
    text("full-label", full ? "Exit fullscreen" : "Fullscreen");
  });
  byId("help").addEventListener("click", () => {
    release();
    guide.showModal();
  });
  byId("close").addEventListener("click", () => guide.close());
  byId("disconnect").addEventListener("click", () => {
    disconnect();
    guide.close();
  });
  byId("reconnect").addEventListener("click", () => {
    guide.close();
    connect();
  });
  retry.addEventListener("click", connect);
  byId("logout").addEventListener("click", async () => {
    disconnect();
    const logout = byId("logout");
    logout.disabled = true;
    try {
      const response = await post("/api/logout", {});
      if (response.ok || response.status === 401) {
        sessions?.postMessage("logout");
        location.replace("/");
        return;
      }
    } catch { /* Keep the view blank even if the request fails. */ }
    text("logout-error", "Disconnected. Sign-out could not be confirmed. Clear site data before leaving this browser.");
    logout.disabled = false;
  });
  const pick = (source, fields) => source
    ? Object.fromEntries(fields.split(" ").map(key => [key, source[key]])) : null;
  const permitted = () => ({
    emergency_release: !byId("session-emergency").disabled,
    pause: !byId("session-pause").disabled, takeover: !byId("session-takeover").disabled
  });

  function finishSequence(result) {
    if (!sequencing) return;
    clearTimeout(sequencing.timer);
    if (sequencing.cancelled && result.ok) result = {...result, ok: false, reason: "released"};
    sequencing.resolve(result);
    sequencing = null;
  }

  // Mirror the host's physical key table, including distinct keypad positions.
  const validCode = /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2])|(Control|Shift|Alt|Meta)(Left|Right)|Arrow(Up|Down|Left|Right)|Numpad([0-9]|Divide|Multiply|Subtract|Add|Enter|Decimal|Equal)|Enter|Escape|Backspace|Tab|Space|Minus|Equal|Backslash|Semicolon|Comma|Period|Slash|CapsLock|PrintScreen|ScrollLock|Pause|Insert|Home|PageUp|Delete|End|PageDown|NumLock|Quote|Backquote|BracketLeft|BracketRight)$/;
  function sequence(steps, options = {}) {
    const reject = reason => Promise.resolve({ok: false, reason});
    if (!features.includes("key_sequence")) return reject("unsupported");
    if (!ready() || !session || releaseStatus !== "sent" || !active || manual?.armed !== true) {
      return reject("unavailable");
    }
    if (document.hidden || !document.hasFocus() || document.activeElement !== surface) return reject("unfocused");
    if (keys.size || buttons.size) return reject("input_held");
    if (sequencing) return reject("busy");
    if (!limits || !options || typeof options !== "object" || Array.isArray(options) ||
        Object.keys(options).some(k => !["hold_ms", "gap_ms"].includes(k)) ||
        !Array.isArray(steps) || !steps.length || steps.length > limits.steps) return reject("invalid");
    const {hold_ms = limits.hold_default_ms, gap_ms = limits.gap_default_ms} = options;
    if (!(Number.isInteger(hold_ms) && hold_ms >= limits.hold_min_ms && hold_ms <= limits.hold_max_ms &&
          Number.isInteger(gap_ms) && gap_ms >= limits.gap_min_ms && gap_ms <= limits.gap_max_ms)) {
      return reject("invalid");
    }
    let duration = 0;
    for (const step of steps) {
      if (!Array.isArray(step) || !step.length || step.length > limits.keys ||
          new Set(step).size !== step.length ||
          !Array.from(step).every(k => typeof k === "string" && validCode.test(k))) return reject("invalid");
      duration += hold_ms + gap_ms + 2 * limits.stagger_ms * (step.length - 1);
    }
    if (!(duration <= limits.duration_ms)) return reject("invalid");
    const id = ++sequenceId;
    if (!send({type: "key_sequence", id, steps, hold_ms, gap_ms})) return reject("offline");
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        finishSequence({ok: false, reason: "timeout"});
        lost();
      }, 2 * duration + 2000);
      sequencing = {id, resolve, timer};
      notify();
    });
  }

  window.ConsoleCore = Object.freeze({
    version: 1,
    state: () => ({
      link, controller, session: pick(session, "state pending last_error seq updated_ms"),
      release_status: releaseStatus ?? "unknown", modes: pick(modes, "capture manual engine"),
      features: features.slice(), sequence: limits && {...limits}, manual: ready() && !enableTimer && !locking,
      input: manualBlocked() ? "off" : active ? "live" : "paused",
      video: stale || (videoReady && videoBlocked()) ? "stale" : videoReady ? "ready" : "waiting",
      frame: {width: image.naturalWidth, height: image.naturalHeight},
      stats: {...stats}, summary, reconnects, wan: wan(),
      local: {keys: keys.size, buttons: buttons.size, pointer: relative ? "rel" : "abs",
        quality: byId("quality").value, sequencing: Boolean(sequencing)}, can: permitted()
    }),
    subscribe(fn) {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
    command(name) {
      if (!connected) return Promise.resolve({ok: false, reason: "offline"});
      if (!controller) return Promise.resolve({ok: false, reason: "not_controller"});
      if (typeof name !== "string" || permitted()[name] !== true) {
        return Promise.resolve({ok: false, reason: "unavailable"});
      }
      return new Promise(resolve => command(name, resolve));
    },
    release: () => release(true), pauseInput: () => release(), enableTyping, sequence,
    setQuality(name) {
      if (!Object.hasOwn(presets, name)) return false;
      if (byId("quality").value !== name) {
        byId("quality").value = name;
        startVideo();
      }
      return true;
    },
    setPointer(mode) {
      if (!["abs", "rel"].includes(mode)) return false;
      if ((mode === "rel") !== relative) byId(mode).click();
      return true;
    }
  });
  connect();
}

if (typeof document === "undefined") {
  module.exports = {presets, retryDelay, framePoint, wheelNotches, browserShortcut, inputPolicy, releaseLabel};
} else {
  if (document.documentElement) mountLanguage();
  if (byId("pair")) pairing(byId("pair"));
  else if (byId("surface")) workstation();
}
