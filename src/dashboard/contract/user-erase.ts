// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자의 대행 삭제(운영자 패널 백업 탭)의 응답 모양. 화면이 import 한다

/** 요청 본문. userId 는 디스코드 사용자 id(숫자 글자. 큰 수라 문자열로 오간다) */
type UserEraseBody = { userId: string };

/**
 * 대상 카드. lookup 은 디스코드 이름 조회의 결과(found 찾음, missing 디스코드에 없음, failed 조회하지 못함). 이름 조회는 삭제의 조건이 아니다.
 * 나머지는 지금 DB 에 남은 것이다(스냅샷 사본은 세지 않는다). sessions 는 대시보드 로그인 세션 수, pending 은 해당 사용자의 삭제가 이미 처리 중인지
 */
type UserEraseTarget = {
  userId: string;
  name: string | null;
  avatar: string | null;
  lookup: "found" | "missing" | "failed";
  settings: boolean;
  personalPlays: number;
  savedRecaps: number;
  queueRows: number;
  sessions: number;
  pending: boolean;
  retention: UserEraseRetention;
};

/**
 * 지운 뒤에도 남는 기록의 보관(삭제 통보에 적는다). logFile: 진단 로그 파일을 쓰는지, logDays: 그 보관 일수(null 은 날짜 제한 없음),
 * auditDays: 감사 기록 보관 일수, copyDays: 백업 사본에서 빼는 기한, tombstoneDays: 복원 방지 값 보관 일수, erasureMonths: 파기 기록 보관 개월 수
 */
type UserEraseRetention = { logFile: boolean; logDays: number | null; auditDays: number; copyDays: number; tombstoneDays: number; erasureMonths: number };

/** 운영자가 고르는 거절 사유(화면이 답장과 통지서를 만든다). identity: 본인 확인, agency: 대리권 확인, scope: 삭제 범위 확인 */
type RefuseReason = "identity" | "agency" | "scope";
const REFUSE_REASONS: readonly RefuseReason[] = ["identity", "agency", "scope"];

export { REFUSE_REASONS };
export type { UserEraseBody, UserEraseTarget, UserEraseRetention, RefuseReason };
