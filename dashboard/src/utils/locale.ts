// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 화면의 숫자, 시각, 날짜, 상대 시각, 이름 정렬. 형식 로케일은 여기 한 곳에서 정한다(표시 언어를 정할 때 useLocale로 바꾼다).
// 로케일은 반응형 값이라 언어를 바꾸면 이 값을 읽는 화면은 다시 그려지고 computed는 다시 계산된다. Intl 객체는 로케일마다 한 번 만든다.
// 디자인으로 영어 표기를 쓰는 곳(로그인 화면의 잠금 화면 스타일, 봇 정보 탭의 터미널 스타일)은 그 자리에서 "en-US"를 적는다

import { shallowRef } from "vue";

const locale = shallowRef("ko-KR");

/** 형식 로케일을 바꾼다(rules/languages의 locale) */
function useLocale(tag: string): void {
  locale.value = tag;
}

/** 자릿점을 찍은 수 */
const formatNumber = (n: number) => n.toLocaleString(locale.value);

/** 시각. 기본은 24시간제 시:분, seconds면 초까지 */
const formatClock = (at: number | Date, { seconds = false }: { seconds?: boolean } = {}) => new Date(at).toLocaleTimeString(locale.value, { hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}), hour12: false });

/** 시각을 그 언어의 보통 형식(오전, 오후 등)으로 적는다 */
const formatTime = (at: number | Date, options: Intl.DateTimeFormatOptions) => new Date(at).toLocaleTimeString(locale.value, options);

const formatDate = (at: number | Date, options: Intl.DateTimeFormatOptions) => new Date(at).toLocaleDateString(locale.value, options);

/** 날짜와 시각(2026년 10월 11일 07:30) */
const formatDateTime = (at: number | Date) => `${formatDate(at, { year: "numeric", month: "long", day: "numeric" })} ${formatClock(at)}`;

/** 로케일마다 한 번 만드는 Intl 객체 */
function perLocale<T>(make: (tag: string) => T): () => T {
  const made = new Map<string, T>();
  return () => {
    const tag = locale.value;
    let one = made.get(tag);
    if (!one) made.set(tag, (one = make(tag)));
    return one;
  };
}

const relativeFormat = perLocale((tag) => new Intl.RelativeTimeFormat(tag, { numeric: "auto" }));
/** 상대 시각("3분 전", "내일") */
const relativeTime = { format: (value: number, unit: Intl.RelativeTimeFormatUnit) => relativeFormat().format(value, unit) };

/** 이름 정렬(그 언어의 가나다순) */
const collator = perLocale((tag) => new Intl.Collator(tag));
const compareText = (a: string, b: string) => collator().compare(a, b);

/** 그 시간대의 지금 UTC 시차("UTC+09:00", 차이가 없으면 "UTC"). 언어와 상관없이 같은 표기라 en-US로 만든다 */
function utcOffsetOf(zone: string) {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? "";
  return name === "GMT" ? "UTC" : name.replace("GMT", "UTC");
}

/** 시간대의 이름(timeZoneName 형식, 그때의 이름). english면 표시 언어와 상관없이 비교할 때 쓰는 영어 이름 */
function timeZoneNameOf(zone: string, style: Intl.DateTimeFormatOptions["timeZoneName"], { at, english = false }: { at: Date; english?: boolean }): string {
  return new Intl.DateTimeFormat(english ? "en-US" : locale.value, { timeZone: zone, timeZoneName: style }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? zone;
}

/**
 * 시간대마다 속한 나라의 이름(표시 언어로, 예: "미국"). 도시 이름은 브라우저가 표시 언어로 번역해 주지 않아(크롬은 "New York 시간") 나라 이름으로 찾게 한다.
 * 나라 코드를 모두 훑어 Intl.Locale이 주는 나라별 시간대를 모은다. 브라우저가 나라별 시간대 조회를 지원하지 않으면 빈 목록
 */
const timeZoneRegions = perLocale((tag) => {
  const names = new Intl.DisplayNames(tag, { type: "region" });
  const out = new Map<string, string>();
  const codes = Array.from({ length: 26 * 26 }, (_, i) => String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)));
  for (const code of codes) {
    const zones = regionZones(code);
    const name = zones.length ? names.of(code) : undefined;
    if (name) for (const zone of zones) out.set(zone, name);
  }
  return out;
});

// 그 나라 코드의 시간대. 지원하지 않는 나라 코드이거나 브라우저가 나라별 시간대 조회를 지원하지 않으면 빈 목록
function regionZones(code: string): string[] {
  try {
    const region = new Intl.Locale(`und-${code}`) as Intl.Locale & { getTimeZones?: () => string[] | undefined; timeZones?: string[] };
    return region.getTimeZones?.() ?? region.timeZones ?? [];
  } catch {
    return [];
  }
}

/** 이 기기(브라우저)의 시간대 */
const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export { perLocale, timeZoneNameOf, timeZoneRegions, useLocale, formatNumber, formatClock, formatTime, formatDate, formatDateTime, relativeTime, compareText, utcOffsetOf, deviceTimeZone };
