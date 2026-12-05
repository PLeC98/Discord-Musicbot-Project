// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 설정 페이지(/setting)의 화면 설정 줄과 검색: 탭 이름, 화면 설정의 줄(밝기, 테마, 화면), 언어, 개인정보보호의 카드와 개인 데이터의 줄

import { SETTINGS_MARKS } from "../utils/search-marks.ts";
import type { PanelTab } from "../utils/panel-tabs.ts";
import type { SearchEntry } from "./panel-search.ts";
import type { Prefs } from "../theme/theme.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";

/** 화면 설정의 스위치 줄 묶음(이 브라우저에만 기억한다) */
export type PrefRow = { key: keyof Prefs; label: string; desc: string; icon: IconName };
export function prefGroups(): Array<{ title: string; icon: IconName; rows: PrefRow[] }> {
  const T = text.settings;
  return [
    {
      title: T.groupTheme,
      icon: "palette",
      rows: [
        { key: "artColor", ...T.artColor, icon: "palette" },
        { key: "artWallpaper", ...T.artWallpaper, icon: "wallpaper" },
      ],
    },
    { title: T.groupScreen, icon: "schedule", rows: [{ key: "clock", ...T.clock, icon: "schedule" }] },
  ];
}

const mark = (id: string) => `[data-search="${id}"]`;

/** tabs: 지금 보이는 탭(언어가 하나뿐이면 언어 탭이 없다) */
export function settingsSearchEntries(tabs: readonly PanelTab[]): SearchEntry[] {
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const out: SearchEntry[] = tabs.map((t) => ({ id: `tab:${t.id}`, label: t.label, where: [], tab: t.id, icon: t.icon, open: null, target: null }));
  const add = (id: string, tabId: string, label: string, target: string, card?: string) => {
    const t = byId.get(tabId);
    if (t) out.push({ id, label, where: card ? [t.label, card] : [t.label], tab: t.id, icon: t.icon, open: null, target });
  };
  for (const m of SETTINGS_MARKS) add(`card:${m.id}`, m.tab, m.label(text), mark(m.id));
  for (const group of prefGroups()) for (const row of group.rows) add(`pref:${row.key}`, "display", row.label, mark(`pref:${row.key}`), group.title);
  const A = text.settings.account;
  for (const label of [A.exportLabel, A.eraseLabel]) add(`account:${label}`, "privacy", label, mark("account"), A.title);
  return out;
}
