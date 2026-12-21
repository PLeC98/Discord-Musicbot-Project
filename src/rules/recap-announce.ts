// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 판정: 새 리캡을 알리는 때와 주기. 새 기간의 첫 ANNOUNCE_DAYS일 동안 지난 달, 분기, 해의 리캡을 알린다.
// 달과 분기(분기의 첫 달 1일), 달과 분기와 해(1월 1일)가 함께 끝나면 한꺼번에 알린다. 날짜는 그 서버(사람)의 시간대로 센다. 리캡이 열렸는지는 호출하는 쪽이 본다

import { clockOf, recapAt, recapBefore, type RecapPeriod } from "./local-clock.ts";

/** 알리는 날수(새 기간의 1일부터) */
const ANNOUNCE_DAYS = { month: 7, quarter: 7, year: 14 } as const;

/** 알리는 주기. month: 달마다, quarter: 분기마다, year: 해마다, off: 알리지 않는다. 리캡은 주기와 상관없이 모든 기간에 만든다 */
const RECAP_CADENCES = ["month", "quarter", "year", "off"] as const;
type RecapCadence = (typeof RECAP_CADENCES)[number];
/** 정하지 않았을 때의 주기(서버의 채널 공지, 사람의 대시보드 알림 모두) */
const DEFAULT_CADENCE: RecapCadence = "month";

const isRecapCadence = (value: unknown): value is RecapCadence => typeof value === "string" && (RECAP_CADENCES as readonly string[]).includes(value);

/** 지금 알릴 리캡의 기간(지난 해, 분기, 달 순서). 알릴 때가 아니면 빈 배열 */
function announcePeriods(timeZone: string, now: number): RecapPeriod[] {
  const clock = clockOf(timeZone);
  const { m, d } = clock.local(now);
  const out: RecapPeriod[] = [];
  if (m === 1 && d <= ANNOUNCE_DAYS.year) out.push(recapBefore(recapAt("year", now, clock)));
  if (m % 3 === 1 && d <= ANNOUNCE_DAYS.quarter) out.push(recapBefore(recapAt("quarter", now, clock)));
  if (d <= ANNOUNCE_DAYS.month) out.push(recapBefore(recapAt("month", now, clock)));
  return out;
}

// 주기마다 알림을 보내는 기간 종류(분기와 해가 끝나는 날은 달도 끝난다)
const KINDS: Record<RecapCadence, ReadonlySet<RecapPeriod["kind"]>> = { month: new Set(["month", "quarter", "year"]), quarter: new Set(["quarter", "year"]), year: new Set(["year"]), off: new Set() };

/** 함께 끝난 기간 periods를 그 주기에 알려야 하면 모두(순서는 그대로), 아니면 빈 배열. 주기에 드는 종류가 하나라도 있으면 알린다 */
const ofCadence = (periods: readonly RecapPeriod[], cadence: RecapCadence): RecapPeriod[] => (periods.some((p) => KINDS[cadence].has(p.kind)) ? [...periods] : []);

/** 함께 끝난 기간 중 그 주기에 해당하는 것(순서는 그대로). 배너는 이 중 리캡이 열린 가장 짧은 기간부터 연다(긴 기간을 먼저 보면 짧은 기간의 1위를 미리 알게 된다) */
const inCadence = (periods: readonly RecapPeriod[], cadence: RecapCadence): RecapPeriod[] => periods.filter((p) => KINDS[cadence].has(p.kind));

export { announcePeriods, ofCadence, inCadence, isRecapCadence, ANNOUNCE_DAYS, RECAP_CADENCES, DEFAULT_CADENCE };
export type { RecapCadence };
