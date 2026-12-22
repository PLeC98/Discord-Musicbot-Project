// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널 일반 탭의 접속 정보 카드(/api/admin/connection)가 주고받는 모양. 토큰과 시크릿은 요청에만 있고 응답에는 없다

import type { Reason, Refusal } from "./setup.ts";

/** 저장된 비밀 하나. last4: 끝 네 글자, updatedAt: 저장한 시각(ms) */
type SavedSecret = { last4: string; updatedAt: number | null };
/** 함께 바꾸는 대시보드 주소 값. host: 접속을 받을 IP 주소(비우면 자동), trustProxy: 추가로 신뢰할 프록시 IP */
type Bundle = { url: string; port: number; host: string; trustProxy: string };
/**
 * 새 주소의 시험. waiting: 다시 시작하면 시작한다, running: leftMs 안에 새 주소로 로그인하지 않으면 원래 주소로 돌아간다,
 * over: 되돌리기로 했고 다시 시작하면 원래 주소로 켜진다. bundle: 새 묶음. 남은 시간으로 주는 것은 화면을 연 기기의 시계가 틀려도 맞게 세기 위해서다
 */
type TrialView = { state: "waiting" | "running" | "over"; bundle: Bundle; leftMs: number | null };
/**
 * token, secret: 저장된 것이 없으면 null. bundle: 확정된 묶음. preset: 환경 변수로 정해 여기서 바꿀 수 없는 것(값은 알리지 않는다).
 * tokenRejected: 실행 중에 디스코드가 토큰을 거절해 연결이 끊겼다, tokenWaiting: 새 토큰을 저장했고 다시 시작하면 쓴다, canRestart: 저장하면 봇이 스스로 다시 시작한다.
 * logLanguage: 저장한 로그 언어(정하지 않았으면 null)와 이번 실행이 쓰는 로그 언어
 */
type ConnectionView = {
  appId: string;
  token: SavedSecret | null;
  secret: SavedSecret | null;
  bundle: Bundle;
  preset: { token: boolean; secret: boolean; bundle: boolean; logLanguage: boolean };
  tokenRejected: boolean;
  tokenWaiting: boolean;
  canRestart: boolean;
  trial: TrialView | null;
  logLanguage: { saved: string | null; now: string };
};

/** redirect-missing: 새 주소가 디스코드 개발자 포털의 리디렉션에 없다 */
type BundleReason = "host-bad" | "proxy-bad" | "redirect-missing";
/** connection-check-failed 응답의 refusal */
type ConnectionRefusal = Omit<Refusal, "reason"> & { reason: Reason | BundleReason };

export type { SavedSecret, Bundle, TrialView, ConnectionView, BundleReason, ConnectionRefusal };
