// 판정: 통계의 현지 시각. 시간대 하나로 UTC 밀리초를 현지 날짜, 요일, 시로 바꾸고 기간의 시작을 낸다. 주는 월요일에 시작한다

import { HOUR_MS } from "./listening.ts";

const DAY_MS = 86_400_000;

/** 통계의 기간. week: 이번 주(월요일부터), weeks4: 최근 28일, month: 이번 달, year: 올해, all: 전체 */
const PERIODS = ["week", "weeks4", "month", "year", "all"] as const;
type Period = (typeof PERIODS)[number];
const isPeriod = (v: unknown): v is Period => PERIODS.some((p) => p === v);

/** 현지 시각. day: 현지 날짜의 일련번호(1970-01-01이 0), weekday: 0이 월요일 */
type Local = { y: number; m: number; d: number; hour: number; weekday: number; day: number };

// 그 순간의 UTC 오프셋(밀리초)
function offsetAt(ms: number, format: Intl.DateTimeFormat): number {
  const parts: Record<string, string> = {};
  for (const p of format.formatToParts(new Date(ms))) parts[p.type] = p.value;
  const wall = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
  return wall - (ms - (((ms % 60_000) + 60_000) % 60_000));
}

/** 시간대 하나의 시계. 결과 하나를 계산하는 동안 계속 쓴다(UTC 오프셋을 기억해 둔다) */
function clockOf(timeZone: string) {
  const format = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
  // UTC 날짜별 오프셋. 재생 행마다 Intl로 계산하면 느려서 그날 처음과 끝의 오프셋이 같으면 그 값 하나를 쓴다.
  // 그날 중에 바뀌면(서머타임) null이고 한 시간마다 계산한다. 서머타임은 정시에 바뀐다고 본다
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
    /** 현지 날짜(y, m, d)가 시작하는 순간. 월이나 일이 범위를 벗어나면 Date.UTC처럼 앞뒤 달, 해로 넘어간다 */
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

/**
 * 리캡의 기간. month: y년 m월, season: y년의 계절(0 봄 3 ~ 5월, 1 여름 6 ~ 8월, 2 가을 9 ~ 11월, 3 겨울 12 ~ 2월. 겨울은 12월이 속한 해의 것), year: y년
 */
type RecapPeriod = { kind: "month"; y: number; m: number } | { kind: "season"; y: number; s: number } | { kind: "year"; y: number };
const RECAP_KINDS = ["month", "season", "year"] as const;

/** 리캡 기간의 [시작, 끝) 시각 */
function recapRange(p: RecapPeriod, clock: Clock): [number, number] {
  if (p.kind === "month") return [clock.startOf(p.y, p.m, 1), clock.startOf(p.y, p.m + 1, 1)];
  if (p.kind === "season") return [clock.startOf(p.y, 3 + p.s * 3, 1), clock.startOf(p.y, 6 + p.s * 3, 1)];
  return [clock.startOf(p.y, 1, 1), clock.startOf(p.y + 1, 1, 1)];
}

/** 그 시각이 속한 리캡 기간 */
function recapAt(kind: RecapPeriod["kind"], ms: number, clock: Clock): RecapPeriod {
  const { y, m } = clock.local(ms);
  if (kind === "month") return { kind, y, m };
  if (kind === "year") return { kind, y };
  // 1, 2월은 전년도 겨울이다
  return m < 3 ? { kind, y: y - 1, s: 3 } : { kind, y, s: Math.floor((m - 3) / 3) };
}

/** 직전 리캡 기간 */
function recapBefore(p: RecapPeriod): RecapPeriod {
  if (p.kind === "month") return p.m === 1 ? { kind: "month", y: p.y - 1, m: 12 } : { kind: "month", y: p.y, m: p.m - 1 };
  if (p.kind === "season") return p.s === 0 ? { kind: "season", y: p.y - 1, s: 3 } : { kind: "season", y: p.y, s: p.s - 1 };
  return { kind: "year", y: p.y - 1 };
}

/** 주소와 디스코드 메뉴에 쓰는 키: month:2026-10, season:2026-2, year:2026 */
function recapKey(p: RecapPeriod): string {
  if (p.kind === "month") return `month:${p.y}-${String(p.m).padStart(2, "0")}`;
  if (p.kind === "season") return `season:${p.y}-${p.s}`;
  return `year:${p.y}`;
}

/** recapKey로 만든 글을 읽는다. 형식이 틀렸거나 범위 밖이면 null */
function parseRecap(text: string): RecapPeriod | null {
  const found = /^(month|season|year):(\d{4})(?:-(\d{1,2}))?$/.exec(text);
  if (!found) return null;
  const [, kind, year, part] = found;
  const y = Number(year);
  const n = part === undefined ? null : Number(part);
  if (kind === "year") return n === null ? { kind, y } : null;
  if (kind === "month") return n !== null && n >= 1 && n <= 12 ? { kind, y, m: n } : null;
  return n !== null && n >= 0 && n <= 3 ? { kind: "season", y, s: n } : null;
}

export { clockOf, periodStart, isPeriod, recapRange, recapAt, recapBefore, recapKey, parseRecap, PERIODS, RECAP_KINDS, DAY_MS };
export type { Clock, Local, Period, RecapPeriod };
