// 판정: 통계의 현지 시각. 시간대 하나로 UTC 밀리초를 현지 날짜, 요일, 시로 바꾸고 기간(이번 주, 이번 달 등)의 시작을 낸다.
// UTC 오프셋은 UTC 하루의 처음과 끝에 묻고, 둘이 같으면 그날은 다시 묻지 않는다(재생 행마다 물으면 1년 치에 몇 초가 걸린다).
// 다르면(서머타임이 바뀌는 날) 그날은 UTC 한 시간마다 묻는다. 서머타임은 정시에 바뀐다고 본다.
// 주는 월요일에 시작한다

import { HOUR_MS } from "./listening.ts";

const DAY_MS = 86_400_000;

/** 통계의 기간. week: 이번 주(월요일부터), weeks4: 최근 28일, month: 이번 달, year: 올해, all: 전체 */
const PERIODS = ["week", "weeks4", "month", "year", "all"] as const;
type Period = (typeof PERIODS)[number];
const isPeriod = (v: unknown): v is Period => PERIODS.some((p) => p === v);

/** 현지 시각. day: 현지 날짜의 일련번호(1970-01-01이 0), weekday: 0이 월요일 */
type Local = { y: number; m: number; d: number; hour: number; weekday: number; day: number };

// 그 순간의 UTC 오프셋(밀리초). 현지 시각을 UTC로 읽은 값에서 그 순간을 뺀다
function offsetAt(ms: number, format: Intl.DateTimeFormat): number {
  const parts: Record<string, string> = {};
  for (const p of format.formatToParts(new Date(ms))) parts[p.type] = p.value;
  const wall = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
  return wall - (ms - (((ms % 60_000) + 60_000) % 60_000));
}

/** 시간대 하나의 시계. 결과 하나를 계산하는 동안 계속 쓴다(UTC 오프셋을 기억해 둔다) */
function clockOf(timeZone: string) {
  const format = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
  // UTC 하루마다의 오프셋. 그날 안에서 바뀌면 null(시간마다 묻는다)
  const days = new Map<number, number | null>();
  const hours = new Map<number, number>();
  const offset = (ms: number) => {
    const day = Math.floor(ms / DAY_MS);
    let whole = days.get(day);
    if (whole === undefined) {
      const first = offsetAt(day * DAY_MS, format);
      whole = first === offsetAt(day * DAY_MS + DAY_MS - HOUR_MS, format) ? first : null;
      days.set(day, whole);
    }
    if (whole !== null) return whole;
    const hour = Math.floor(ms / HOUR_MS) * HOUR_MS;
    let found = hours.get(hour);
    if (found === undefined) {
      found = offsetAt(hour, format);
      hours.set(hour, found);
    }
    return found;
  };
  return {
    timeZone,
    /** 그 순간의 현지 시각 */
    local(ms: number): Local {
      const wall = ms + offset(ms);
      const t = new Date(wall);
      return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), hour: t.getUTCHours(), weekday: (t.getUTCDay() + 6) % 7, day: Math.floor(wall / DAY_MS) };
    },
    /** 현지 날짜(y, m, d)가 시작하는 순간. 월이나 일이 범위를 넘으면 다음 달, 다음 해로 넘어간다(Date.UTC와 같다) */
    startOf(y: number, m: number, d: number): number {
      const wall = Date.UTC(y, m - 1, d);
      const guess = wall - offset(wall);
      return wall - offset(guess);
    },
  };
}
type Clock = ReturnType<typeof clockOf>;

/** 기간의 시작 순간(포함). 전체는 null. 끝은 지금이다 */
function periodStart(period: Period, now: number, clock: Clock): number | null {
  if (period === "all") return null;
  if (period === "weeks4") return now - 28 * DAY_MS;
  const today = clock.local(now);
  if (period === "week") return clock.startOf(today.y, today.m, today.d - today.weekday);
  if (period === "month") return clock.startOf(today.y, today.m, 1);
  return clock.startOf(today.y, 1, 1);
}

export { clockOf, periodStart, isPeriod, PERIODS, DAY_MS };
export type { Clock, Local, Period };
