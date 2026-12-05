// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 탭 페이지(운영자 패널, 설정)의 검색 결과 모양과 순서. 찾을 항목은 페이지마다(composables/admin-search, settings-search)

import { koMatch, koStarts } from "../../../src/rules/ko-search.ts";
import type { IconName } from "../icons.ts";

/** 검색 결과 하나. where: 있는 곳(탭, 카드), open: 열 상세(주소 값), target: 데려가 표시할 항목의 선택자(없으면 탭이나 상세만 연다) */
export type SearchEntry = { id: string; label: string; where: string[]; tab: string; icon: IconName; open: string | null; target: string | null };

/** 검색어에 맞는 항목. 이름이 검색어로 시작하는 것, 이름에 든 것, 있는 곳(탭, 카드)에 든 것 차례. 같은 차례 안에서는 목록 순서 그대로 */
export function searchAmong(entries: readonly SearchEntry[], term: string): SearchEntry[] {
  const q = term.trim();
  if (!q) return [];
  const rank = (e: SearchEntry) => (koStarts(e.label, q) ? 0 : koMatch(e.label, q) ? 1 : e.where.some((w) => koMatch(w, q)) ? 2 : 3);
  return entries
    .map((entry) => ({ entry, rank: rank(entry) }))
    .filter((one) => one.rank < 3)
    .sort((a, b) => a.rank - b.rank)
    .map((one) => one.entry);
}
