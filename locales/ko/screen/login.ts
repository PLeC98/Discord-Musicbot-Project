// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그인 화면. 잠금 화면 결이라 섬의 짧은 말(locked, online, press Enter to login, 소스 링크)은 디자인으로 영어이고 화면에 둔다

const loginWithDiscord = "Discord로 로그인";
const loginAgain = "다시 로그인";
/** 밝기 선택(작업 공간 알약) */
const modeDark = "어두운 화면";
const modeLight = "밝은 화면";
const modeSystem = "시스템 설정 따르기";

/** 로그인 콜백(src/dashboard/routes/auth.ts)이나 로그아웃 시 전달되는 오류 안내 문구다 */
const errors = {
  denied: { title: "로그인을 취소했어요.", body: "디스코드 권한 승인이 취소됐어요. 대시보드를 쓰려면 계정 정보 일부가 필요해요. 다시 시도해 주세요." },
  no_code: { title: "로그인하지 못했어요!", body: "디스코드에서 로그인 결과를 받지 못했어요. 다시 시도해 주세요." },
  bad_client: { title: "로그인할 수 없어요!", body: "디스코드가 설정된 클라이언트 시크릿 값을 거절했어요. 봇 운영자에게 알려 주세요." },
  auth_failed: { title: "로그인하지 못했어요!", body: "디스코드 인증을 마치지 못했어요. 다시 시도해 보고, 계속되면 봇 운영자에게 알려 주세요." },
  sign_out_unsaved: { title: "로그인 기록을 삭제하지 못했어요!", body: "지금 실행 중인 봇에서는 로그아웃됐지만 저장소에서 로그인 기록을 삭제하지 못했어요. 봇이 계속 삭제를 재시도하고 있고, 삭제되기 전에 봇이 다시 시작되면 모든 기기에서 다시 로그인해야 해요. 드물게는 로그아웃한 기기의 로그인이 되살아날 수 있어요. 봇 운영자에게 저장 공간을 확인해 달라고 알려 주세요." },
};
const unknownError = { title: "로그인하지 못했어요!", body: "알 수 없는 오류가 발생했어요. 다시 시도해 보고, 계속되면 봇 운영자에게 알려 주세요." };

export { loginWithDiscord, loginAgain, modeDark, modeLight, modeSystem, errors, unknownError };
