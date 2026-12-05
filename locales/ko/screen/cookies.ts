// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널: 연령 제한 탭 유튜브 카드의 유튜브 쿠키 입력

const title = "유튜브 쿠키";
const unknown = "저장 여부를 확인하지 못했어요";
const saved = "저장된 쿠키 있음";
const none = "저장된 쿠키 없음";
const purposeTip = "유튜브가 세션을 바꾸면 만료 시각 전에도 무효가 돼요.\n로그에 cookies are no longer valid가 보이면 새로 붙여넣어 주세요.";
const save = "저장";
const saving = "저장 중…";
const clear = "저장된 쿠키 지우기";
const pasteHint = "브라우저 확장에서 복사한 내용이나 다운로드한 파일의 내용 전부를 그대로 붙여넣으세요.";
const pasteHintTip = "내보내는 방법은 README를 참고하세요.";
const insecure = "지금 평문(HTTP)으로 접속 중이에요. 쿠키가 암호화되지 않은 채 네트워크로 전송돼요.";
/** 저장된 쿠키가 있을 때 입력란 플레이스홀더 */
const replacePlaceholder = "바꾸려면 새 쿠키를 붙여넣어요";
const savedDone = "쿠키를 저장했어요";
const clearedDone = "쿠키를 지웠어요";
const saveFailed = "쿠키를 저장하지 못했어요.";
const clearFailed = "쿠키를 지우지 못했어요.";
const loadFailed = "쿠키 상태를 불러오지 못했어요.";

export { title, unknown, saved, none, purposeTip, save, saving, clear, pasteHint, pasteHintTip, insecure, replacePlaceholder, savedDone, clearedDone, saveFailed, clearFailed, loadFailed };
