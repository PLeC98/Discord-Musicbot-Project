// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 청취 기록(서버 재생, 개인 기록) 찾기의 조건과 그 SQL 조각

/** 청취 기록 찾기의 조건. q: 제목, 올린 사람, 요청 측 곡 이름(Spotify)에 든 글(영문 대소문자 무시), from, to: 시작 시각의 [from, to). null이면 거르지 않는다 */
type HistoryFilter = { q: string | null; from: number | null; to: number | null };
const NO_FILTER: HistoryFilter = { q: null, from: null, to: null };

/** 더 보기의 자리: 이 재생보다 뒤에 놓이는 것(시작 시각이 더 이르거나, 같으면 재생 id가 작은 것). 한 재생이 사용 중지로 둘로 나뉘면 두 행의 시작 시각이 같다 */
type HistoryCursor = { at: number; id: string };

/** 청취 기록 찾기의 WHERE 조각. p는 재생(서버, 개인), i는 재생 항목. 이름 붙인 인자 @q, @from, @to */
const HISTORY_MATCH = `(@q IS NULL OR instr(lower(coalesce(i.title, '') || char(10) || coalesce(i.uploader, '') || char(10) ||
    CASE WHEN json_valid(p.extra) THEN coalesce(json_extract(p.extra, '$.request.spotify.title'), '') || char(10) || coalesce(json_extract(p.extra, '$.request.spotify.artists'), '') ELSE '' END), lower(@q)) > 0)
  AND (@from IS NULL OR p.started_at >= @from) AND (@to IS NULL OR p.started_at < @to)`;

export { HISTORY_MATCH, NO_FILTER };
export type { HistoryCursor, HistoryFilter };
