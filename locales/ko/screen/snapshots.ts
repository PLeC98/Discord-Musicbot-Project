// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// DB 스냅샷(운영자 패널 백업 탭)

import type { SnapshotDb, SnapshotKind } from "../../../src/rules/snapshots.ts";

const title = "스냅샷";
const desc = "하루 한 번, 그리고 백업 불러오기나 복원, 초기화 전에 설정과 사용자 데이터, 청취 기록을 자동으로 저장해요.";
/** 설명 옆 툴팁 */
const descTip = "일일 백업은 7개, 나머지는 5개까지 30일 동안 보관해요. 지운 청취 기록은 스냅샷에서도 지워요. API 키와 쿠키는 암호화된 채로 저장돼 같은 SECRETS_KEY에서만 복원돼요.";
const empty = "아직 저장된 스냅샷이 없어요.";
const kinds: Record<SnapshotKind, string> = { daily: "일일 백업", "before-import": "불러오기 전", "before-restore": "복원 전", "before-reset": "초기화 전" };
/** 스냅샷에 담는 DB. desc: 복원 창의 줄 설명 */
const dbs: Record<SnapshotDb, { label: string; desc: string }> = {
  settings: { label: "설정", desc: "봇 설정, 서버별 설정, API 키와 쿠키" },
  users: { label: "사용자 데이터", desc: "개인 언어, 개인 청취 기록 설정, 서버 순서와 폴더" },
  listening: { label: "청취 기록", desc: "서버 기록과 개인 기록. 이 시점 이후에 쌓인 기록은 사라져요" },
};
/** 묶음에 설정만 있는 스냅샷(사용자 데이터, 청취 기록을 함께 뜨기 전의 것) */
const settingsOnly = "설정만";
/** 마지막으로 뜬 사본이 검사를 통과하지 못했다. names: DB 이름(쉼표로 이음) */
const checkFailed = (names: string) => `${names} 스냅샷이 검사를 통과하지 못했어요. 원본이 깨졌을 수 있으니 봇 로그를 확인해 주세요.`;
/** 기동 때 깨져서 옮겨 둔 DB 파일 사본. names: 파일 이름(쉼표로 이음) */
const brokenLeft = (names: string) => `깨진 DB 파일 사본이 남아 있어요: ${names}. 7일이 지나면 지워져요.`;
const restore = "복원";
const confirmTitle = "이 스냅샷으로 복원할까요?";
/** 복원 확인 창의 본문. restartNow: 실행기로 켠 봇이라 다시 시작할 때 바뀐다 */
const confirmBody = (when: string, restartNow: boolean) => `${when}의 상태로 돌아가요. 고른 항목의 현재 데이터는 스냅샷으로 저장해요.\n${restartNow ? "봇을 다시 시작할 때 바뀌어요." : "실행기 없이 켠 봇이라, 봇을 직접 다시 시작하면 복원돼요."}`;
const confirm = "복원";
/** 예약한 복원(실행기 없이 켠 봇). names: 고른 DB(쉼표로 이음), key: 묶음 이름 */
const staged = (names: string, key: string) => `${names} 복원이 예약돼 있어요(${key}). 봇을 다시 시작하면 복원돼요.`;
const unstage = "예약 취소";
const stagedDone = "복원을 예약했어요";
const stagedDoneBody = "봇을 다시 시작하면 복원돼요.";
const failed = "복원하지 못했어요.";
const loadFailed = "스냅샷 목록을 불러오지 못했어요.";

export { title, desc, descTip, empty, kinds, dbs, settingsOnly, checkFailed, brokenLeft, restore, confirmTitle, confirmBody, confirm, staged, unstage, stagedDone, stagedDoneBody, failed, loadFailed };
