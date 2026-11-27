// 판정: 청취 기록 리캡. 리캡 기간 하나의 재료(통계와 같은 재생, 시간 행, 항목)로 카드를 낸다. 카드는 문장이 아니라 값이다(문구는 화면과 디스코드가 붙인다).
// 리캡 전체와 카드마다 최소 기준이 있어 못 채운 카드는 내지 않는다. 연 리캡은 저장해 두고 다음 해 비교에서 읽으므로 형식을 바꾸면 RECAP_VERSION을 올린다

import { aggregate, counted, groupsOf, uploaderKeyOf, within, type StatEntry, type StatItem, type StatPlay, type Stats, type StatsInput, type CoveredShares } from "./listening-stats.ts";
import { HOUR_MS } from "./listening.ts";
import type { RecapPeriod } from "./local-clock.ts";
import { nameKey } from "./track-info.ts";

const RECAP_VERSION = 1;

/** 리캡이 열리는 들은 시간(ms). YouTube Music Recap의 연 10시간, 계절 4시간을 바탕으로 한다 */
const OPEN_MS: Record<RecapPeriod["kind"], number> = { month: 2 * HOUR_MS, season: 5 * HOUR_MS, year: 10 * HOUR_MS };
/** 목록 카드: LIST_PLAYS번 넘게 재생한 항목이 LIST_MIN개 이상 */
const LIST_PLAYS = 2;
const LIST_MIN = 3;
/** 카드 하나에 담는 줄 수 */
const CARD_ROWS = 5;
/** 방송 카드: 그 기간에 이만큼 들은 방송이 있어야 하고, 이틀 이상 들은 방송만 담는다 */
const BROADCAST_MS = 5 * HOUR_MS;
const BROADCAST_DAYS = 2;
/** 성향, 달력, 붐빈 날 카드에 필요한 들은 날 수 */
const DAYS_MIN = 7;
/** 같이 들은 시간 카드에 필요한 시간(ms) */
const TOGETHER_MS = HOUR_MS;
/** 리캡에서 뺄 키의 상한(개수, 키 하나의 길이) */
const RECAP_EXCLUDED_MAX = 200;
const RECAP_KEY_MAX = 300;
/** 이정표: 몇 번째 재생 */
const MILESTONE = 100;

/**
 * 듣는 성향의 재료와 기준. 재료마다 기준을 넘은 것 중 기준 대비 가장 큰 것이 성향이고, 넘은 것이 없으면 even.
 * night: 23 ~ 4시에 들은 비율, repeat: 상위 5곡의 재생 비율, discover: 새로 들은 곡의 재생 비율(이전 기록이 없으면 계산하지 않는다),
 * together: 같이 들은 비율, dj: 내가 넣은 곡의 재생 비율(내 리캡만). 숫자는 실제 기록을 보고 고칠 값이다
 */
const PERSONALITY_MIN = { night: 0.35, repeat: 0.4, discover: 0.6, together: 0.6, dj: 0.6 } as const;
type Personality = keyof typeof PERSONALITY_MIN | "even";
const NIGHT_HOURS = new Set([23, 0, 1, 2, 3, 4]);

/** 카드의 한 줄. keys: 리캡에서 뺄 때 저장하는 키(재생 항목 키, 채널 줄은 올린 사람 키) */
type RecapEntry = Omit<StatEntry, "songs" | "itemKeys"> & { keys: string[] };

/** 그 시각의 곡(첫 곡, 100번째 곡) */
type RecapMoment = { at: number; entry: RecapEntry };

type RecapCard =
  | { kind: "total"; heardMs: number; plays: number; days: number; longestStreak: number }
  | { kind: "songs" | "artists" | "channels" | "broadcasts" | "works" | "skipped" | "mine" | "mineSkipped" | "autoplayFound" | "newSongs"; entries: RecapEntry[] }
  | { kind: "share"; list: "songs" | "artists" | "channels" | "broadcasts"; entry: RecapEntry; share: number }
  | { kind: "personality"; type: Personality; metrics: Partial<Record<Exclude<Personality, "even">, number>> }
  | { kind: "milestones"; first: RecapMoment; hundredth: RecapMoment | null }
  | { kind: "together"; togetherMs: number; share: number }
  | { kind: "busiest"; day: number; dayListenerMs: number; hour: number; hourListenerMs: number; song: RecapEntry | null }
  | { kind: "onlyOnce"; count: number; entries: RecapEntry[] }
  | { kind: "genres" | "decades"; shares: CoveredShares }
  | { kind: "artistMonths"; months: Array<{ m: number; artist: string | null; plays: number }> }
  | { kind: "calendar"; artist: string; days: number[] }
  | { kind: "vsLastYear"; now: YearTotals; before: YearTotals };

/** 한 해의 합계(작년 비교). 저장된 연 리캡에서도 읽는다 */
type YearTotals = { heardMs: number; plays: number; days: number };

/**
 * 리캡 하나. opened: 열렸다(들은 시간이 OPEN_MS 이상), needMs: 열리려면 더 들어야 하는 시간.
 * 열리지 않으면 cards가 비어 있다
 */
type Recap = { version: number; opened: boolean; heardMs: number; needMs: number; cards: RecapCard[] };

/**
 * 리캡의 재료. 통계의 재료에 더해 period: 리캡 기간, excluded: 리캡에서 뺄 키(재생 항목 키, 올린 사람 키),
 * heardBefore: 기간 전에 들은 적이 있는 재생 항목(이전 기록이 온전하지 않으면 null, 새로 들은 곡 카드를 내지 않는다),
 * lastYear: 작년 합계(연 리캡, 작년 기록이 온전할 때만)
 */
type RecapInput = Omit<StatsInput, "keys"> & { period: RecapPeriod; excluded: ReadonlySet<string>; heardBefore: ReadonlySet<string> | null; lastYear: YearTotals | null };

const entryOf = (e: StatEntry, channel = false): RecapEntry => {
  const { songs: _songs, itemKeys, ...rest } = e;
  return { ...rest, keys: channel ? [e.key] : (itemKeys ?? []) };
};
const listCard = (kind: "songs" | "channels" | "mine", list: StatEntry[], channel = false): RecapCard | null => (list.filter((e) => e.plays > LIST_PLAYS).length >= LIST_MIN ? { kind, entries: list.slice(0, CARD_ROWS).map((e) => entryOf(e, channel)) } : null);

/** 리캡에서 뺄 재생(재생 항목 키나 올린 사람 키가 excluded에 있다)과 그 시간 행을 거른다 */
function withoutExcluded(rows: Pick<StatsInput, "plays" | "hours">, items: StatsInput["items"], excluded: ReadonlySet<string>): Pick<StatsInput, "plays" | "hours"> {
  if (!excluded.size) return rows;
  const plays = rows.plays.filter((p) => !excluded.has(p.itemKey) && !excluded.has(`channel:${uploaderKeyOf(items.get(p.itemKey))}`));
  const ids = new Set(plays.map((p) => p.id));
  return { plays, hours: rows.hours.filter((h) => ids.has(h.playId)) };
}

// 기간 안에 시작한 유효 재생(시작 순)
const validPlays = (input: RecapInput, plays: StatPlay[]) => plays.filter((p) => within(p.startedAt, input) && counted(p, input.personal)).sort((a, b) => a.startedAt - b.startedAt || (a.id < b.id ? -1 : 1));

// 재생 하나가 속한 곡 목록의 줄(통계의 곡 목록과 같은 키). 방송이면 null
function songOf(play: StatPlay, item: StatItem | undefined, stats: Stats): StatEntry | null {
  const key = groupsOf(play, item).song;
  return key ? (stats.songs.find((e) => e.key === key) ?? null) : null;
}

/** 리캡을 계산한다. 뺄 항목의 재생은 집계 전에 거른다 */
function recapOf(input: RecapInput): Recap {
  const { plays, hours } = withoutExcluded(input, input.items, input.excluded);
  // 한 번만 나온 곡, 이정표, 자동재생으로 들은 곡은 목록의 끝까지 본다(자르지 않는다)
  const stats = aggregate({ ...input, plays, hours, keys: true, limit: Infinity });
  const heardMs = stats.summary.heardMs;
  const openMs = OPEN_MS[input.period.kind];
  if (heardMs < openMs) return { version: RECAP_VERSION, opened: false, heardMs, needMs: openMs - heardMs, cards: [] };
  const valid = validPlays(input, plays);
  const cards = [
    { kind: "total", heardMs, plays: stats.summary.plays, days: stats.summary.days, longestStreak: stats.summary.longestStreak } as const,
    listCard("songs", stats.songs),
    stats.artists.length >= LIST_MIN ? { kind: "artists", entries: stats.artists.slice(0, CARD_ROWS).map((e) => entryOf(e)) } : null,
    listCard("channels", stats.channels, true),
    broadcastCard(stats),
    stats.works ? { kind: "works", entries: stats.works.slice(0, CARD_ROWS).map((e) => entryOf(e)) } : null,
    stats.genres ? { kind: "genres", shares: stats.genres } : null,
    stats.decades ? { kind: "decades", shares: stats.decades } : null,
    shareCard(stats),
    stats.summary.days >= DAYS_MIN ? personalityCard(input, stats, valid) : null,
    milestonesCard(input, stats, valid),
    stats.summary.togetherMs >= TOGETHER_MS ? { kind: "together", togetherMs: stats.summary.togetherMs, share: stats.summary.togetherMs / heardMs } : null,
    ...(input.personal ? [listCard("mine", stats.mine), stats.skipped.length >= LIST_MIN ? { kind: "mineSkipped", entries: stats.skipped.slice(0, CARD_ROWS).map((e) => entryOf(e)) } : null] : [busiestCard(input, stats, plays, hours), stats.skipped.length >= LIST_MIN ? { kind: "skipped", entries: stats.skipped.slice(0, CARD_ROWS).map((e) => entryOf(e)) } : null, onlyOnceCard(stats)]),
    autoplayFoundCard(input, stats, valid),
    ...(input.period.kind === "year" ? yearCards(input, stats, valid) : []),
  ];
  return { version: RECAP_VERSION, opened: true, heardMs, needMs: 0, cards: cards.filter((c): c is RecapCard => c !== null) };
}

// 방송: 그 기간에 BROADCAST_MS 이상 들은 방송이 있을 때, 이틀 이상 들은 것만(열 시간 방송 한 번이 1위가 되지 않게)
function broadcastCard(stats: Stats): RecapCard | null {
  if (!stats.broadcasts.some((e) => e.heardMs >= BROADCAST_MS)) return null;
  const entries = stats.broadcasts.filter((e) => e.days >= BROADCAST_DAYS).slice(0, CARD_ROWS);
  return entries.length ? { kind: "broadcasts", entries: entries.map((e) => entryOf(e)) } : null;
}

// 전체 시간 중 가장 큰 비중: 곡, 가수, 채널, 방송의 1위 중 들은 시간이 가장 긴 것
function shareCard(stats: Stats): RecapCard | null {
  const lists = (["songs", "artists", "channels", "broadcasts"] as const).flatMap((list) => (stats[list][0] ? [{ list, entry: [...stats[list]].sort((a, b) => b.heardMs - a.heardMs)[0] as StatEntry }] : []));
  const best = lists.sort((a, b) => b.entry.heardMs - a.entry.heardMs)[0];
  if (!best || !stats.summary.heardMs) return null;
  return { kind: "share", list: best.list, entry: entryOf(best.entry, best.list === "channels"), share: best.entry.heardMs / stats.summary.heardMs };
}

// 듣는 성향의 재료를 계산하고, 기준 대비 가장 크게 넘은 것을 고른다
function personalityCard(input: RecapInput, stats: Stats, valid: StatPlay[]): RecapCard {
  const heardMs = stats.summary.heardMs;
  const night = stats.weekHours.reduce((sum, ms, i) => sum + (NIGHT_HOURS.has(i % 24) ? ms : 0), 0) / heardMs;
  const top = stats.songs.slice(0, 5).reduce((sum, e) => sum + e.plays, 0);
  const metrics: Partial<Record<Exclude<Personality, "even">, number>> = { night, repeat: valid.length ? top / valid.length : 0, together: stats.summary.togetherMs / heardMs };
  if (input.heardBefore && valid.length) metrics.discover = valid.filter((p) => !input.heardBefore?.has(p.itemKey)).length / valid.length;
  if (input.personal && valid.length) metrics.dj = valid.filter((p) => p.mine).length / valid.length;
  let type: Personality = "even";
  let best = 1;
  for (const [name, value] of Object.entries(metrics) as Array<[Exclude<Personality, "even">, number]>) {
    const ratio = value / PERSONALITY_MIN[name];
    if (ratio >= best) {
      best = ratio;
      type = name;
    }
  }
  return { kind: "personality", type, metrics };
}

// 그 기간의 첫 곡과 MILESTONE번째 곡(유효 재생, 방송 제외)
function milestonesCard(input: RecapInput, stats: Stats, valid: StatPlay[]): RecapCard | null {
  const songs = valid.flatMap((p) => {
    const entry = songOf(p, input.items.get(p.itemKey), stats);
    return entry ? [{ at: p.startedAt, entry: entryOf(entry) }] : [];
  });
  const first = songs[0];
  return first ? { kind: "milestones", first, hundredth: songs[MILESTONE - 1] ?? null } : null;
}

// 가장 붐빈 날과 시(듣던 사람들의 시간 합이 가장 큰 날, 요일과 상관없는 시), 그날 가장 많은 사람이 함께 들은 곡
function busiestCard(input: RecapInput, stats: Stats, plays: StatPlay[], hours: StatsInput["hours"]): RecapCard | null {
  if (stats.summary.days < DAYS_MIN) return null;
  const days = new Map<number, number>();
  const byHour = new Array<number>(24).fill(0);
  for (const h of hours) {
    if (!within(h.hour, input)) continue;
    const local = input.clock.local(h.hour);
    days.set(local.day, (days.get(local.day) ?? 0) + h.listenerMs);
    byHour[local.hour] = (byHour[local.hour] ?? 0) + h.listenerMs;
  }
  const [day, dayListenerMs] = [...days].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] ?? [0, 0];
  if (!dayListenerMs) return null;
  const hour = byHour.indexOf(Math.max(...byHour));
  const crowded = plays.filter((p) => input.clock.local(p.startedAt).day === day && (p.maxListeners ?? 0) > 0).sort((a, b) => (b.maxListeners ?? 0) - (a.maxListeners ?? 0) || b.heardMs - a.heardMs)[0];
  const song = crowded ? songOf(crowded, input.items.get(crowded.itemKey), stats) : null;
  return { kind: "busiest", day, dayListenerMs, hour, hourListenerMs: byHour[hour] ?? 0, song: song ? entryOf(song) : null };
}

// 그 기간에 딱 한 번만 나온 곡의 수(LIST_MIN곡 이상일 때)와 그중 몇 곡
function onlyOnceCard(stats: Stats): RecapCard | null {
  const once = stats.songs.filter((e) => e.plays === 1);
  return once.length >= LIST_MIN ? { kind: "onlyOnce", count: once.length, entries: once.slice(0, CARD_ROWS).map((e) => entryOf(e)) } : null;
}

// 자동재생으로 처음 나온 뒤 누군가 직접 넣은 곡(개인은 자동재생으로 처음 듣고 나중에 내가 넣은 곡)
function autoplayFoundCard(input: RecapInput, stats: Stats, valid: StatPlay[]): RecapCard | null {
  const firstVia = new Map<string, boolean>();
  const found: StatEntry[] = [];
  for (const p of valid) {
    const entry = songOf(p, input.items.get(p.itemKey), stats);
    if (!entry) continue;
    const autoplay = p.addedVia === "autoplay";
    if (!firstVia.has(entry.key)) firstVia.set(entry.key, autoplay);
    else if (firstVia.get(entry.key) && !autoplay && (!input.personal || p.mine) && !found.includes(entry)) found.push(entry);
  }
  return found.length ? { kind: "autoplayFound", entries: found.slice(0, CARD_ROWS).map((e) => entryOf(e)) } : null;
}

// 연 리캡만: 월별 1위 가수, 그 해 1위 가수를 들은 날, 새로 들은 곡, 작년 비교
function yearCards(input: RecapInput, stats: Stats, valid: StatPlay[]): Array<RecapCard | null> {
  const enough = stats.summary.days >= DAYS_MIN;
  const topArtist = stats.artists[0]?.title ?? null;
  const { months, calendar } = artistYear(input, valid, topArtist);
  const fresh = input.heardBefore ? stats.songs.filter((e) => e.plays > LIST_PLAYS && (e.itemKeys ?? []).every((key) => !input.heardBefore?.has(key))) : [];
  const now: YearTotals = { heardMs: stats.summary.heardMs, plays: stats.summary.plays, days: stats.summary.days };
  return [enough && months.filter((m) => m.artist).length >= 2 ? { kind: "artistMonths", months } : null, enough && topArtist && calendar.length ? { kind: "calendar", artist: topArtist, days: calendar } : null, fresh.length >= LIST_MIN ? { kind: "newSongs", entries: fresh.slice(0, CARD_ROWS).map((e) => entryOf(e)) } : null, input.lastYear ? { kind: "vsLastYear", now, before: input.lastYear } : null];
}

// 월마다 가장 많이 들은 가수(재생 수)와 그 해 1위 가수를 들은 날(현지 날짜의 일련번호)
function artistYear(input: RecapInput, valid: StatPlay[], topArtist: string | null) {
  const byMonth = new Map<number, Map<string, { name: string; plays: number }>>();
  const days = new Set<number>();
  for (const p of valid) {
    const local = input.clock.local(p.startedAt);
    const month = byMonth.get(local.m) ?? new Map<string, { name: string; plays: number }>();
    byMonth.set(local.m, month);
    for (const [key, name] of groupsOf(p, input.items.get(p.itemKey)).artists) {
      const one = month.get(key) ?? { name, plays: 0 };
      one.plays++;
      month.set(key, one);
      if (topArtist && nameKey(name) === nameKey(topArtist)) days.add(local.day);
    }
  }
  const months = Array.from({ length: 12 }, (_, i) => {
    const best = [...(byMonth.get(i + 1)?.values() ?? [])].sort((a, b) => b.plays - a.plays || (a.name < b.name ? -1 : 1))[0];
    return { m: i + 1, artist: best?.name ?? null, plays: best?.plays ?? 0 };
  });
  return { months, calendar: [...days].sort((a, b) => a - b) };
}

export { recapOf, withoutExcluded, RECAP_VERSION, OPEN_MS, PERSONALITY_MIN, RECAP_EXCLUDED_MAX, RECAP_KEY_MAX };
export type { Recap, RecapCard, RecapEntry, RecapInput, RecapMoment, Personality, YearTotals };
