// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// AI 보조의 모양. 판정, 확인, 미리보기가 반환하는 것은 대시보드가 그대로 받으므로 Node를 import하지 않는 여기에 둔다

import type { RuleProblem } from "../../rules/rule-problem.ts";
import type { PromptSection } from "../../config/schema/ai-prompt.ts";

/** 후보 목록 한 줄을 어떻게 적을지(AI 설정의 list) */
type ListFormat = { lineFormat?: string };
/**
 * AI 설정 한 벌. 저장된 것이거나 대시보드의 초안이다. 여기서 읽는 필드만.
 * 수 필드는 글자일 수 있어 쓰는 곳에서 Number로 바꾼다
 */
type AiSettings = {
  /** 켜고 끄기. false면 호출하지 않는다. 없으면 provider로 판단한다 */
  enabled?: boolean;
  provider?: string;
  model?: string;
  baseUrl?: string;
  project?: string;
  location?: string;
  timeoutMs: number | string;
  batchSize: number | string;
  skipConfident: boolean;
  retries: number | string;
  totalTimeoutMs: number | string;
  retryTimeouts: boolean;
  retryDelayMs: number | string;
  retryDelayMaxMs: number | string;
  retryStatus: number[];
  extra?: string;
  hideModels?: unknown;
  list?: ListFormat;
  /** 모델마다 선택한 값 */
  params?: Record<string, Record<string, unknown>>;
  /** 직접 입력한 가격(config/ai-prices의 ownPriceOf가 읽는다) */
  prices?: unknown;
  prompt?: PromptSection[];
};
/** 비운 필드가 쓰는 값(DEFAULTS). 대시보드가 흐리게 보여 준다 */
type AiDefaults = { timeoutMs: number; batchSize: number; skipConfident: boolean; retries: number; totalTimeoutMs: number; retryTimeouts: boolean; retryDelayMs: number; retryDelayMaxMs: number; retryStatus: number[] };
/** 판정할 후보. 길이 필드 이름은 후보(durationSec)와 트랙(duration)이 다르다 */
type Judged = { title?: string | null; durationSec?: number | null; duration?: number | null };
/** 판정 테스트용 후보. 못 읽었으면 error */
type TestCandidate = Judged & { url?: string; thumbnail?: string | null; channel?: string | null; error?: RuleProblem };
/** 저쪽에 보내는 메시지 하나 */
type Wire = { role: string; content: string };
/** 화면에 보이는 메시지. at은 원래 섹션 번호(라벨용, 저쪽에는 보내지 않는다) */
type ShownMessage = Wire & { at: number };
type Body = Record<string, unknown>;
/** 토큰. input은 캐시에서 읽은 입력(cached)을 품고, output은 사고(thoughts)를 품는다 */
type Usage = { input: number; output: number | null; thoughts: number | null; cached: number | null };
/** 센 토큰. each는 메시지마다(프로바이더 API로 셌으면 없다), body는 감싸는 토큰을 뺀 본문 */
type TokenCount = { total: number; body: number; each?: number[]; by: string; exact: boolean };

/** 나갈 것을 만들어만 본 것. 헤더의 키 값은 가려져 있다 */
type Preview = { url: string; headers: Record<string, string>; body: Body; messages: ShownMessage[]; tokens: TokenCount | null };

/** 판정 테스트의 결과. 나간 것, 온 것, 곡별 판정. reason: 보내지 못했거나 응답을 받지 못한 원인(규칙 문제) */
type JudgeResult = Preview & {
  status: number | null;
  response: string;
  reason?: RuleProblem;
  verdicts: Array<{ title?: string | null; url?: string; song: boolean | null; fits: boolean | null }> | null;
  usage?: Usage | null;
  tookMs?: number;
};

/**
 * 모델 목록 확인(무료). 저쪽에 닿기 전에 막혔으면 reason만 있다. reason은 규칙 문제(HTTP 상태와 오류 메시지는 plain).
 * preset이면 저쪽 목록이 아니라 모델 프로필(config/ai-models)로 채운 목록이다(저쪽에 조회하지 못했다)
 */
type ModelsCheck = { ok: boolean; reason?: RuleProblem; url?: string; status?: number | null; models?: string[]; hiddenCount?: number; preset?: boolean; response?: string; tookMs?: number };

/** 짧은 물음 하나로 확인(유료). 저쪽에 닿기 전에 막혔으면 reason만 있다. reason은 ModelsCheck와 같다 */
type PingCheck = { ok: boolean; reason?: RuleProblem; url?: string; headers?: Record<string, string>; body?: Body; status?: number | null; response?: string; answer?: string; tookMs?: number };

export type { ListFormat, AiSettings, AiDefaults, Judged, TestCandidate, Wire, ShownMessage, Body, Usage, TokenCount, Preview, JudgeResult, ModelsCheck, PingCheck };
