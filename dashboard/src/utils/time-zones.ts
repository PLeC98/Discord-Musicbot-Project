// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 시간대 고르기: 브라우저가 지원하는 IANA 시간대를 지역 이름과 시차로 묶어 표시 언어의 이름으로 보여 준다(Windows의 시간대 목록처럼 시차 순).
// 같은 이름(영어 기준)이고 1월과 7월의 시차가 같은 시간대는 지금 같은 시각이라 한 줄로 묶는다. 묶인 시간대의 IANA 이름, 도시 이름, 나라 이름(utils/locale의 timeZoneRegions)으로도 검색된다

import { compareText, perLocale, timeZoneNameOf, timeZoneRegions, utcOffsetOf } from "./locale.ts";
import type { Option } from "./options.ts";

const JAN = new Date(Date.UTC(2026, 0, 15));
const JUL = new Date(Date.UTC(2026, 6, 15));

/** 고를 일이 없는 시간대(남극 기지, 북극 섬) */
const HIDDEN = /^(?:Antarctica|Arctic)\//;

const nameOf = (zone: string, style: Intl.DateTimeFormatOptions["timeZoneName"], at = JAN) => timeZoneNameOf(zone, style, { at });
const englishName = (zone: string, style: Intl.DateTimeFormatOptions["timeZoneName"], at = JAN) => timeZoneNameOf(zone, style, { at, english: true });

// 지역 이름. 이름이 따로 없어 시차로만 나오는 것(UTC)은 긴 이름("협정 세계시")
function regionName(zone: string): string {
  const generic = nameOf(zone, "longGeneric");
  return /^(?:GMT|UTC)/.test(generic) ? nameOf(zone, "long") : generic;
}

// 시차의 분(정렬용). "UTC+09:00" → 540
function offsetMinutes(zone: string): number {
  const found = /([+-])(\d{2}):(\d{2})/.exec(utcOffsetOf(zone));
  return found ? (found[1] === "-" ? -1 : 1) * (Number(found[2]) * 60 + Number(found[3])) : 0;
}

const groupKey = (zone: string) => `${englishName(zone, "longGeneric")}|${englishName(zone, "longOffset")}|${englishName(zone, "longOffset", JUL)}`;

type Group = { key: string; zones: string[]; label: string; keywords: string; offset: number };

const groups = perLocale((): Group[] => {
  const byKey = new Map<string, string[]>();
  for (const zone of Intl.supportedValuesOf("timeZone")) {
    if (HIDDEN.test(zone)) continue;
    const key = groupKey(zone);
    const zones = byKey.get(key);
    if (zones) zones.push(zone);
    else byKey.set(key, [zone]);
  }
  return [...byKey]
    .map(([key, zones]) => {
      const first = zones[0] as string;
      const keywords = zones.map((zone) => `${zone} ${nameOf(zone, "shortGeneric")} ${timeZoneRegions().get(zone) ?? ""}`).join(" ");
      return { key, zones, label: `(${utcOffsetOf(first)}) ${regionName(first)}`, keywords, offset: offsetMinutes(first) };
    })
    .sort((a, b) => a.offset - b.offset || compareText(a.label, b.label));
});

/** 시간대의 묶음. 목록에 없는 시간대(숨긴 것, 이 브라우저가 모르는 것)는 null */
function groupOf(zone: string): Group | null {
  try {
    const key = groupKey(zone);
    return groups().find((g) => g.key === key) ?? null;
  } catch {
    return null;
  }
}

/** 시간대 메뉴의 선택지. 값은 묶음의 대표 시간대이고, prefer(현재 값, 이 기기의 시간대)가 묶음에 있으면 그 시간대를 대표로 쓴다 */
function zoneOptions(prefer: Array<string | null>): Array<Option & { keywords: string }> {
  return groups().map((g) => ({ value: prefer.find((zone): zone is string => zone !== null && g.zones.includes(zone)) ?? (g.zones[0] as string), label: g.label, keywords: g.keywords }));
}

/** 화면에 표시할 시간대 이름("한국 표준시"). 모르는 이름은 그대로 */
function zoneName(zone: string): string {
  try {
    return regionName(zone);
  } catch {
    return zone;
  }
}

export { groupOf, zoneOptions, zoneName };
