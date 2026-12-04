// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널 검색: 찾을 항목(탭, 운영 설정값의 행, 카드와 그 안의 이름 있는 행)과 고르면 데려갈 곳.
// 지금 화면에 있는 것만 넣는다(숨은 탭, 숨은 운영 설정값은 뺀다). 값은 찾지 않는다(API 키 탭에 비밀이 있다).
// 상세 화면 안의 항목(장르, 상태 문구, AI 편집기, AI 고급 설정)은 그 목록 카드까지만 데려간다

import { GROUP_TAB, OWN_CARD_GROUPS, TUNABLES, type Tunable } from "../../../src/rules/tunables.ts";
import { SERVICE_IDS } from "../../../src/rules/service-keys.ts";
import { RESET_KINDS } from "../../../src/dashboard/contract/reset.ts";
import { ARCHIVE_KINDS } from "../../../src/dashboard/contract/settings-archive.ts";
import { koMatch, koStarts } from "../../../src/rules/ko-search.ts";
import { SEARCH_MARKS } from "../utils/admin-search-marks.ts";
import { labelOf, tunableShown } from "./tunables.ts";
import { text } from "../text/index.ts";
import type { IconName } from "../icons.ts";

/** 검색 결과 하나. where: 있는 곳(탭, 카드), target: 데려가 표시할 항목의 선택자(없으면 탭만 연다) */
export type SearchEntry = { id: string; label: string; where: string[]; tab: string; icon: IconName; target: string | null };
type Tab = { id: string; label: string; icon: IconName };

// 운영 설정값 카드(ConfigTunables)를 그리는 탭. 다른 탭의 그룹(AI 리퀘스트 로그 등)은 상세 화면 안이라 찾지 않는다
const TUNABLE_TABS = new Set(["settings", "appearance", "youtube", "age"]);
// 자기 카드가 그리는 그룹의 행은 그 카드로 데려간다
const OWN_CARD_MARK: Partial<Record<Tunable["group"], string>> = { ytdlp: "ytdlp", logs: "log-settings" };

const mark = (id: string) => `[data-search="${id}"]`;

/** tabs: 지금 보이는 탭(순서대로) */
export function searchEntries(tabs: readonly Tab[]): SearchEntry[] {
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const out: SearchEntry[] = tabs.map((t) => ({ id: `tab:${t.id}`, label: t.label, where: [], tab: t.id, icon: t.icon, target: null }));
  const add = (id: string, tabId: string, label: string, target: string, card?: string) => {
    const t = byId.get(tabId);
    if (t) out.push({ id, label, where: card ? [t.label, card] : [t.label], tab: t.id, icon: t.icon, target });
  };
  const T = text.tunables;
  for (const one of TUNABLES) {
    if (one.card || !tunableShown(one)) continue;
    const tabId = GROUP_TAB[one.group];
    const own = OWN_CARD_MARK[one.group];
    if (own) add(`tunable:${one.key}`, tabId, labelOf(one.key), mark(own), SEARCH_MARKS.find((m) => m.id === own)?.label(text));
    else if (!OWN_CARD_GROUPS.has(one.group) && TUNABLE_TABS.has(tabId)) add(`tunable:${one.key}`, tabId, labelOf(one.key), `[data-tunable="${one.key}"]`, T.groups[one.group].title);
  }
  for (const m of SEARCH_MARKS) add(`card:${m.id}`, m.tab, m.label(text), mark(m.id));
  for (const id of SERVICE_IDS) add(`service-key:${id}`, "keys", text.serviceKeys.services[id].title, mark(`service-key:${id}`));
  for (const kind of RESET_KINDS) add(`reset:${kind}`, "backup", text.reset.rows[kind].title, mark(`reset:${kind}`), text.reset.title);
  for (const kind of ARCHIVE_KINDS) add(`archive:${kind}`, "backup", text.archive.exports[kind].title, mark(`archive:${kind}`), text.archive.exportTitle);
  return out;
}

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
