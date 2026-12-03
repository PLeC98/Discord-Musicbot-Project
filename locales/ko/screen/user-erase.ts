// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널 백업 탭의 사용자 데이터 삭제 카드(운영자가 사용자 대신 계정을 삭제한다).
// 삭제되는 데이터와 주의 문장은 계정 삭제와 같은 문장(bot.privacy.account)을 쓴다

const title = "사용자 데이터 삭제";
/** 카드 설명. 화면에 표시하는 본인 확인 안내는 이 한 줄이다 */
const desc = "사용자가 /privacy로 직접 삭제할 수 없을 때만 써요. 삭제 요청 DM을 보낸 계정의 ID만 입력해 주세요.";
const idLabel = "사용자 ID";
const idPlaceholder = "17~20자리 숫자";
const lookup = "조회";
const looking = "조회 중…";
const lookupFailed = "사용자를 조회하지 못했어요";

/** 대상의 디스코드 계정. missing: 디스코드에 없다(삭제된 계정이거나 잘못된 ID), failed: 디스코드에 묻지 못했다 */
const missing = "디스코드에서 찾을 수 없는 계정이에요";
const failed = "디스코드에서 계정 정보를 불러오지 못했어요";
const retry = "다시 조회";

/** 지금 DB에 남은 데이터 */
const items = {
  settings: "사용자 설정",
  personalPlays: "개인 청취 기록",
  savedRecaps: "저장된 리캡",
  queueRows: "대기열에 넣은 곡",
  sessions: "대시보드 로그인 세션",
};
const has = (yes: boolean) => (yes ? "있음" : "없음");
const count = (n: number) => `${n}개`;
const empty = "지금 DB에는 남은 데이터가 없어요. 스냅샷 사본에는 남아 있을 수 있어요.";
const pending = "삭제를 처리하는 중이에요. 스냅샷 사본을 정리하고 있어요.";

const erase = "삭제";
const confirmTitle = "이 사용자의 데이터를 삭제할까요?";
/** 확인 창 첫 줄: 대상(이름을 모르면 ID만) */
const target = (id: string, name: string | null) => (name ? `대상: ${name} (${id})` : `대상: ${id}`);
const done = "사용자 데이터를 삭제했어요";
const doneBody = (n: { personalPlays: number; savedRecaps: number; queueRows: number; sessions: number }) => `개인 청취 기록 ${n.personalPlays}개, 저장된 리캡 ${n.savedRecaps}개, 대시보드 로그인 세션 ${n.sessions}개를 삭제하고, 대기열에 넣은 곡 ${n.queueRows}개에서 넣은 사람 이름을 지웠어요.`;
const eraseFailed = "사용자 데이터를 삭제하지 못했어요";

export { title, desc, idLabel, idPlaceholder, lookup, looking, lookupFailed, missing, failed, retry, items, has, count, empty, pending, erase, confirmTitle, target, done, doneBody, eraseFailed };
