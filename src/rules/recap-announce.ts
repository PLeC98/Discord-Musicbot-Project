// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 판정: 새 리캡을 알리는 때. 분기 리캡은 새 분기의 첫 ANNOUNCE_DAYS.quarter일, 연간 리캡은 새해의 첫 ANNOUNCE_DAYS.year일 동안 알린다(1월에는 연이 분기를 대신한다).
// 날짜는 그 서버(사람)의 시간대로 센다. 리캡이 열렸는지는 호출하는 쪽이 본다

import { clockOf, recapAt, recapBefore, type RecapPeriod } from "./local-clock.ts";

/** 알리는 날수(새 기간의 1일부터) */
const ANNOUNCE_DAYS = { quarter: 7, year: 14 } as const;
/** 지금 알릴 리캡의 기간(지난 분기나 해). 알릴 때가 아니면 null */
function announcePeriod(timeZone: string, now: number): RecapPeriod | null {
  const clock = clockOf(timeZone);
  const { m, d } = clock.local(now);
  if (m === 1 && d <= ANNOUNCE_DAYS.year) return recapBefore(recapAt("year", now, clock));
  if (m % 3 === 1 && d <= ANNOUNCE_DAYS.quarter) return recapBefore(recapAt("quarter", now, clock));
  return null;
}

export { announcePeriod, ANNOUNCE_DAYS };
