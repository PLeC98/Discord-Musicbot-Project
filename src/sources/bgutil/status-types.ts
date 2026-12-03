// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// bgutil(POToken 공급자)의 설치 상태(대시보드 공유 타입). Node를 import하지 않는다

import type { RuleProblem } from "../../rules/rule-problem.ts";

/** 설치에 없는 것. folder: vendor/bgutil을 만들거나 쓸 수 없다 */
type BgutilNeed = "git" | "npm" | "folder";

/**
 * enabled: 저장된 POToken 서버 사용(다시 시작해야 적용된다). running: 지금 POToken 서버가 도는가.
 * installed: 기록의 지금 빌드(없으면 null). serving: 이 봇이 기동 때 읽어 쓰는 빌드(없으면 null).
 * target: 설치할 태그와 커밋. pinned: 카드에서 고정했다(아니면 target이 코드의 기본 짝). latest: 확인 버튼으로 본 최신 릴리스 태그와 그 시각(확인하지 않았으면 null). job: 설치 작업이 도는 중이거나 다른 작업 뒤로 미뤄졌다.
 * failure: 마지막 설치 실패(reason은 규칙 문제). missing: 설치에 없는 것(확인한 적 없으면 null).
 * restartNeeded: 다시 시작해야 저장한 켜기, 끄기나 새로 설치한 빌드가 적용된다. restartReserved: 설치가 끝나면 다시 시작하도록 예약했다
 */
type BgutilCardStatus = {
  enabled: boolean;
  running: boolean;
  installed: { tag: string; commit: string; version: string } | null;
  serving: { tag: string; commit: string; version: string } | null;
  target: { tag: string; commit: string };
  pinned: boolean;
  latest: { tag: string; at: number } | null;
  job: "running" | "queued" | null;
  failure: { reason: RuleProblem; at: number } | null;
  missing: BgutilNeed[] | null;
  restartNeeded: boolean;
  restartReserved: boolean;
};

export type { BgutilNeed, BgutilCardStatus };
