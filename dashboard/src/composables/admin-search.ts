// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널 검색: 찾을 항목(탭, 운영 설정값의 행, 카드와 그 안의 이름 있는 행, 상세 화면과 그 안의 이름 있는 행)과 고르면 데려갈 곳.
// 지금 화면에 있는 것만 넣는다(숨은 탭, 숨은 운영 설정값, "고급 설정 보기"를 꺼서 없는 화면은 뺀다). 값은 찾지 않는다(API 키 탭에 비밀이 있다).
// 상세 화면 안에서 조건에 따라 그리는 행(AI를 켰을 때의 모델 이름, 장르 하나하나)은 넣지 않는다

import { GROUP_TAB, OWN_CARD_GROUPS, TUNABLES, type Tunable } from "../../../src/rules/tunables.ts";
import { SERVICE_IDS } from "../../../src/rules/service-keys.ts";
import { RESET_KINDS } from "../../../src/dashboard/contract/reset.ts";
import { ARCHIVE_KINDS } from "../../../src/dashboard/contract/settings-archive.ts";
import { SEARCH_DETAILS, SEARCH_MARKS } from "../utils/search-marks.ts";
import type { SearchEntry } from "./panel-search.ts";
import { labelOf, tunableShown } from "./tunables.ts";
import { showAdvanced } from "./advanced-settings.ts";
import { text } from "../text/index.ts";
import type { PanelTab } from "../utils/panel-tabs.ts";

// 운영 설정값 카드(ConfigTunables)를 그리는 탭. 상세 화면 안에서 그리는 그룹은 그 상세를 연다
const TUNABLE_TABS = new Set(["settings", "appearance", "youtube", "age"]);
const DETAIL_GROUP: Partial<Record<Tunable["group"], string>> = { ailog: "advanced" };
// 자기 카드가 그리는 그룹의 행은 그 카드로 데려간다
const OWN_CARD_MARK: Partial<Record<Tunable["group"], string>> = { ytdlp: "ytdlp", logs: "log-settings" };

const mark = (id: string) => `[data-search="${id}"]`;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// 운영 설정값 행 하나로 데려갈 곳: 그리는 카드, 상세 화면, 운영 설정값 카드 중 하나. 화면에 없으면 null
function tunablePlace(one: Tunable): { target: string; card?: string; open?: string } | null {
  if (one.card || !tunableShown(one)) return null;
  const own = OWN_CARD_MARK[one.group];
  if (own) return { target: mark(own), card: SEARCH_MARKS.find((m) => m.id === own)?.label(text) };
  const card = text.tunables.groups[one.group].title;
  const detail = DETAIL_GROUP[one.group];
  if (detail) return { target: `[data-tunable="${one.key}"]`, card, open: detail };
  return !OWN_CARD_GROUPS.has(one.group) && TUNABLE_TABS.has(GROUP_TAB[one.group]) ? { target: `[data-tunable="${one.key}"]`, card } : null;
}

/** tabs: 지금 보이는 탭(순서대로) */
export function searchEntries(tabs: readonly PanelTab[]): SearchEntry[] {
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const out: SearchEntry[] = tabs.map((t) => ({ id: `tab:${t.id}`, label: t.label, where: [], tab: t.id, icon: t.icon, open: null, target: null }));
  const add = (id: string, tabId: string, label: string, target: string | null, { card, open = null }: { card?: string; open?: string | null } = {}) => {
    const t = byId.get(tabId);
    // 탭에 카드가 하나뿐이라 카드 이름이 탭 이름과 같으면 탭 항목 하나로 둔다
    if (t && !(target && !open && !card && same(label, t.label))) out.push({ id, label, where: card ? [t.label, card] : [t.label], tab: t.id, icon: t.icon, open, target });
  };
  for (const one of TUNABLES) {
    const place = tunablePlace(one);
    if (place) add(`tunable:${one.key}`, GROUP_TAB[one.group], labelOf(one.key), place.target, place);
  }
  const shown = (one: { advanced?: boolean }) => !one.advanced || showAdvanced.value;
  for (const d of SEARCH_DETAILS.filter(shown)) add(`detail:${d.tab}:${d.open}`, d.tab, d.label(text), null, { open: d.open });
  for (const m of SEARCH_MARKS.filter(shown)) {
    const detail = m.open ? SEARCH_DETAILS.find((d) => d.tab === m.tab && d.open === m.open)?.label(text) : undefined;
    add(`card:${m.id}`, m.tab, m.label(text), mark(m.id), { card: detail, open: m.open });
  }
  for (const id of SERVICE_IDS) add(`service-key:${id}`, "keys", text.serviceKeys.services[id].title, mark(`service-key:${id}`));
  for (const kind of RESET_KINDS) add(`reset:${kind}`, "backup", text.reset.rows[kind].title, mark(`reset:${kind}`), { card: text.reset.title });
  for (const kind of ARCHIVE_KINDS) add(`archive:${kind}`, "backup", text.archive.exports[kind].title, mark(`archive:${kind}`), { card: text.archive.exportTitle });
  return out;
}
