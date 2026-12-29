"use strict";

const viewer = "This app is not in control";
const fallback = "Console view closed. Host release NOT confirmed. Check the capture host.";
const detail = "The capture host reported sending a neutral HID report. This app cannot observe the source display.";
const koViewer = "이 앱에는 제어권이 없습니다";
const faults = {
  capture_unavailable: "캡처 불가", engine_exit: "엔진이 예기치 않게 종료됨", engine_fault: "엔진 오류",
  engine_timeout: "엔진 응답 시간 초과", hid_fault: "입력 장치 오류", release_failed: "입력 해제 실패",
  release_timeout: "입력 해제 시간 초과"
};
function button(view, status, waiting, lang = "en") {
  const ko = lang === "ko";
  if (!view) return {enabled: false, label: ko ? "연결 안 됨" : "Not connected"};
  if (waiting) return {enabled: true, label: ko ? "정지 중…" : "Stopping…"};
  if (!status) return {enabled: true, label: ko ? "콘솔 화면 닫기" : "Close console view"};
  return status.controller ? {enabled: true, label: ko ? "비상 정지" : "STOP"} :
    {enabled: false, label: ko ? koViewer : viewer};
}

// A language change can redraw the outcome, never repeat the command or recheck its deadline.
function describe({outcome, session}, lang = "en") {
  const ko = lang === "ko";
  if (outcome === "fallback") return {outcome, title: ko
    ? "콘솔 화면을 닫았습니다. 호스트의 입력 해제가 확인되지 않았습니다. 캡처 호스트를 확인하세요." : fallback};
  const observed = outcome === "observed";
  const title = ko
    ? observed ? "비상 정지 후 호스트 상태는 해제 전송 완료입니다. 명령 응답은 확인되지 않았습니다." : "호스트 해제 전송 완료"
    : observed ? "Host state after STOP: release sent (observed, not acknowledged)" : "Host release sent";
  return {outcome, title, session, detail: ko
    ? "캡처 호스트가 입력 해제 신호를 보냈다고 보고했습니다. 실제로 모든 입력이 해제되었는지는 원격 화면에서 직접 확인하세요."
    : detail};
}
function result(reply, elapsed, observed = false, lang = "en") {
  if (elapsed >= 1000 || reply?.ok !== true || reply.release_status !== "sent") {
    return describe({outcome: "fallback"}, lang);
  }
  return describe({outcome: observed ? "observed" : "sent", session: reply.session}, lang);
}
function engine(session, lang = "en") {
  if (lang === "ko") {
    if (session?.state === "stopped") return "엔진 정지됨";
    if (session?.state === "fault") return "엔진 정지 미확인 · " + (faults[session.last_error] || "오류");
    return "엔진 정지 확인 중…";
  }
  if (session?.state === "stopped") return "Engine stopped";
  if (session?.state === "fault") return "Engine stop NOT confirmed · " + (session.last_error || "fault");
  return "Engine stop pending…";
}
module.exports = {button, result, describe, engine, viewer, koViewer, fallback};
