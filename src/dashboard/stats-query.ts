// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 통계, 리캡 요청의 기간 값. 모르는 값이면 null(400으로 거절한다)

import { isHistoryRange, isPeriod, parseRecap, type HistoryRange, type Period, type RecapPeriod } from "../rules/local-clock.ts";
import { HISTORY_QUERY_MAX } from "../rules/limits.ts";
import type { HistoryCursor } from "../store/history-filter.ts";

/** 통계의 기간: 지금에서 거슬러 센 기간이나 리캡과 같은 월, 분기, 연의 키. 없으면 최근 4주 */
const periodOf = (value: unknown): Period | RecapPeriod | null => (value === undefined ? "weeks4" : isPeriod(value) ? value : typeof value === "string" ? parseRecap(value) : null);

/** 리캡의 기간. 없으면 "latest"(가장 최근에 끝난 월) */
const recapPeriodOf = (value: unknown): RecapPeriod | "latest" | null => (value === undefined ? "latest" : typeof value === "string" ? parseRecap(value) : null);

// 더 보기의 자리를 주소에 싣는 모양: 시작 시각(ms).재생 id
const CURSOR = /^(\d{1,15})\.([0-9A-Za-z-]{1,64})$/;

/** 더 보기의 before(응답의 next). 없거나 틀리면 null(처음부터) */
function beforeOf(value: unknown): HistoryCursor | null {
  const m = typeof value === "string" ? CURSOR.exec(value) : null;
  return m ? { at: Number(m[1]), id: m[2] } : null;
}

/** 응답의 next. 다음 요청의 before로 그대로 돌아온다 */
const cursorText = (cursor: HistoryCursor | null): string | null => (cursor ? `${cursor.at}.${cursor.id}` : null);

/** 청취 기록 찾기 요청(?q=&range=). 틀린 값이면 null */
function historyQueryOf(query: Record<string, unknown>): { q: string | null; range: HistoryRange | null } | null {
  const { q, range } = query;
  if (q !== undefined && (typeof q !== "string" || q.length > HISTORY_QUERY_MAX)) return null;
  if (range !== undefined && !isHistoryRange(range)) return null;
  return { q: q || null, range: range ?? null };
}

/** 내 기록의 서버 거르기(?guild=). 없으면 null, 틀리면 undefined */
const guildOf = (value: unknown): string | null | undefined => (value === undefined ? null : typeof value === "string" && /^\d{1,20}$/.test(value) ? value : undefined);

export { periodOf, recapPeriodOf, beforeOf, cursorText, historyQueryOf, guildOf };
