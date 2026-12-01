// 판정: 새 리캡을 알리는 때. 분기 리캡은 새 분기의 첫 ANNOUNCE_DAYS.quarter일, 연간 리캡은 새해의 첫 ANNOUNCE_DAYS.year일 동안 알린다(1월에는 연이 분기를 대신한다).
// 12월 TEASER_DAY일부터는 연간 리캡을 미리 알린다. 월간 리캡은 새 달의 첫 ANNOUNCE_DAYS.month일 동안 대시보드의 점으로만 알린다(재생 중 패널에는 줄을 두지 않는다).
// 날짜는 그 서버(사람)의 시간대로 센다. 리캡이 열렸는지는 호출하는 쪽이 본다

import { clockOf, recapAt, recapBefore, type RecapPeriod } from "./local-clock.ts";

/** 알리는 날수(새 기간의 1일부터) */
const ANNOUNCE_DAYS = { month: 7, quarter: 7, year: 14 } as const;
/** 연간 리캡을 미리 알리기 시작하는 12월의 날 */
const TEASER_DAY = 20;

/** ready: 이 기간의 리캡이 새로 열렸다고 알린다, teaser: 그해의 연간 리캡이 곧 열린다고 알린다 */
type Announce = { kind: "ready"; period: RecapPeriod } | { kind: "teaser"; year: number };

/** 지금 알릴 것. panel: 재생 중 패널과 대시보드 알림(분기, 연, 12월 예고), month: 대시보드 점만(지난달) */
function announceWindow(timeZone: string, now: number): { panel: Announce | null; month: RecapPeriod | null } {
  const clock = clockOf(timeZone);
  const { m, d } = clock.local(now);
  const month = d <= ANNOUNCE_DAYS.month ? recapBefore(recapAt("month", now, clock)) : null;
  if (m === 1 && d <= ANNOUNCE_DAYS.year) return { panel: { kind: "ready", period: recapBefore(recapAt("year", now, clock)) }, month };
  if (m % 3 === 1 && d <= ANNOUNCE_DAYS.quarter) return { panel: { kind: "ready", period: recapBefore(recapAt("quarter", now, clock)) }, month };
  if (m === 12 && d >= TEASER_DAY) return { panel: { kind: "teaser", year: clock.local(now).y }, month };
  return { panel: null, month };
}

export { announceWindow, ANNOUNCE_DAYS, TEASER_DAY };
export type { Announce };
