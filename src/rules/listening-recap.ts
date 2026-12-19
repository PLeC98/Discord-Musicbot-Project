// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 판정: 청취 기록 리캡. 리캡 기간 하나의 재료(통계와 같은 재생, 시간 행, 항목)로 장(chapter)과 카드를 낸다. 카드는 문장이 아니라 값이다(문구는 화면과 디스코드가 붙인다).
// 장과 카드의 순서도 여기서 정한다. 대시보드와 디스코드는 받은 순서대로 그리기만 한다. 리캡 전체와 카드마다 최소 기준이 있어 못 채운 카드와 빈 장은 내지 않는다.
// 연간 리캡은 저장해 두고 다음 해 비교에서 읽으므로 형식을 바꾸면 RECAP_VERSION을 올린다

import { aggregate, counted, groupsOf, segmentPlaysOf, within, type SongPlay, type StatEntry, type StatHour, type StatItem, type StatPlay, type Stats, type StatsInput, type CoveredShares } from "./listening-stats.ts";
import { HOUR_MS } from "./listening.ts";
import { recapBefore, recapRange, type Clock, type RecapPeriod } from "./local-clock.ts";
import { nameKey } from "./track-info.ts";

const RECAP_VERSION = 5;

/** 리캡이 열리는 청취 시간(ms). YouTube Music Recap의 연 10시간을 바탕으로 한다 */
const OPEN_MS: Record<RecapPeriod["kind"], number> = { month: 2 * HOUR_MS, quarter: 5 * HOUR_MS, year: 10 * HOUR_MS };
/** 그 기간의 청취 시간(ms)으로 리캡이 열렸는가. 리캡, 지난 순위표, 새 리캡 알림이 같은 기준을 쓴다 */
const isOpened = (heardMs: number, kind: RecapPeriod["kind"]) => heardMs >= OPEN_MS[kind];
/** 목록 카드: LIST_PLAYS번 넘게 재생한 항목이 LIST_MIN개 이상 */
const LIST_PLAYS = 2;
const LIST_MIN = 3;
/** 카드 하나에 담는 줄 수 */
const CARD_ROWS = 5;
/**
 * 멀어진 가수: 지난 기간 상위 FADED_FROM 안이던 가수(FADED_PLAYS번 이상 들은)가 이번 상위 FADED_OUT 밖으로 밀려나고 재생 비중이 FADED_DROP 배 이하로 줄어든 것.
 * 적게 들으면 순위가 우연히 흔들려 순위만으로는 멀어졌다고 하지 않는다
 */
const FADED_FROM = 5;
const FADED_OUT = 10;
const FADED_PLAYS = 5;
const FADED_DROP = 0.25;
/** 내가 넣은 곡 카드: 내가 넣은 곡이 재생의 이 비율보다 적을 때만(혼자 들으면 모두 내가 넣은 곡이라 상위 곡 목록과 같다) */
const MINE_MAX = 0.9;
/** 방송 카드: 그 기간에 이만큼 들은 방송이 있어야 하고, 이틀 이상 들은 방송만 담는다 */
const BROADCAST_MS = 5 * HOUR_MS;
const BROADCAST_DAYS = 2;
/** 새로 들은 곡(카드, 성향의 새 곡 비율)을 따지려면 기록이 이만큼(기간 수) 앞서부터 있어야 한다. 기록을 켠 지 얼마 안 되면 늘 듣던 곡도 처음 듣는 곡으로 잡힌다 */
const NEW_HISTORY: Record<RecapPeriod["kind"], number> = { month: 4, quarter: 2, year: 1 };

/** 달력, 모여서 들은 날 카드에 필요한 들은 날 수 */
const DAYS_MIN = 7;
/** 모여서 들은 날 카드: 동시 청취자가 이 수 이상 모인 날이 있어야 한다 */
const GATHER_MIN = 2;
/** 성향 카드에 필요한 들은 날 수(기간마다). 적게 듣는 사람도 한 달에 며칠이면 성향을 받는다 */
const PERSONALITY_DAYS: Record<RecapPeriod["kind"], number> = { month: 4, quarter: 8, year: 12 };
/** 같이 들은 시간 카드에 필요한 시간(ms) */
const TOGETHER_MS = HOUR_MS;
/** 상(서버): 가장 많은 사람이 함께 들은 곡은 동시 청취자 수, 새벽의 곡과 끝까지 들은 곡은 최소 재생 수 */
const AWARD_MIN = 3;
/** 새벽의 곡으로 집계하는 시작 시각(현지 시각, 0시 ~ 5시) */
const DAWN_HOURS = new Set([0, 1, 2, 3, 4, 5]);
/** 마일스톤의 기준값(딱 떨어지는 수). 그 기간에 넘긴 것 중 가장 큰 것과 넘긴 때를 낸다 */
const MILESTONES = { plays: [100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000], hours: [10, 25, 50, 100, 250, 500, 1000, 2500], songs: [50, 100, 250, 500, 1000, 2500, 5000] } as const;

/**
 * 청취 성향의 재료와 기준. 재료마다 기준을 넘은 것 중 기준 대비 가장 큰 것이 성향이고, 넘은 것이 없으면 even.
 * night: 23 ~ 4시에 들은 비율, repeat: 상위 5곡의 재생 비율, discover: 새로 들은 곡의 재생 비율(기록이 NEW_HISTORY 만큼 앞서부터 없으면 계산하지 않는다),
 * together: 같이 들은 비율, dj: 함께 들은 시간 중 내가 넣은 곡의 비율(내 리캡만, 함께 들은 시간이 TOGETHER_MS 이상일 때. 혼자 들으면 모두 내가 넣은 곡이라 재지 않는다).
 * 기준은 듣는 모습이 다른 합성 청취 기록에서 유형마다 맞는 성향이 나오고 한 성향에 몰리지 않는 값이다
 */
const PERSONALITY_MIN = { night: 0.35, repeat: 0.4, discover: 0.4, together: 0.6, dj: 0.6 } as const;
type Personality = keyof typeof PERSONALITY_MIN | "even";
const NIGHT_HOURS = new Set([23, 0, 1, 2, 3, 4]);

/** 카드의 한 줄. keys: 그 줄의 재생 항목 키(소리 구간을 고른다. 채널 줄은 올린 사람 키) */
type RecapEntry = Omit<StatEntry, "songs" | "itemKeys"> & { keys: string[] };
/**
 * 순위 목록의 한 줄. move: 순위표 표기(빌보드식). 숫자는 바로 앞 같은 기간의 순위표에서 오른 순위(내려가면 음수, 그대로면 0),
 * re: 그 앞 같은 단위 기간의 순위표에 든 적이 있다, new: 처음 올랐다, null: 모른다(지난 순위표를 모르거나, 처음인지 확신할 만큼 앞선 기록이 없다)
 */
type RankedEntry = RecapEntry & { move: number | "re" | "new" | null };

/** 그 시각의 곡(기간의 첫 곡) */
type RecapMoment = { at: number; entry: RecapEntry };

/** 합계(지난 기간 비교). 저장된 연간 리캡에서도 읽는다 */
type Totals = { heardMs: number; plays: number; days: number };

/** 마일스톤 하나: what을 value만큼 넘긴 때(at) */
type Milestone = { what: keyof typeof MILESTONES; value: number; at: number };
/** 상 하나(서버). crowd: 가장 많은 사람이 함께 들은 곡(value는 동시 청취자), dawn: 새벽의 곡(재생 수), finished: 모두 끝까지 들은 곡(재생 수) */
type Award = { kind: "crowd" | "dawn" | "finished"; entry: RecapEntry; value: number };

type RecapCard =
  | { kind: "total"; heardMs: number; plays: number; days: number; longestStreak: number; before: Totals | null; first: RecapMoment | null; months?: Totals[] }
  | { kind: "topSong"; entry: RecapEntry; share: number; bestDay: { day: number; plays: number } | null }
  | { kind: "topArtist"; entry: RecapEntry; share: number; topMonths: number | null; calendar: number[] | null }
  | { kind: "songs" | "artists"; entries: RankedEntry[]; charted: boolean | null }
  | { kind: "channels" | "broadcasts" | "mine" | "autoplayFound" | "newSongs" | "newArtists"; entries: RecapEntry[] }
  | { kind: "faded"; entries: Array<{ title: string; rank: number }> }
  | { kind: "onlyOnce"; count: number; entries: RecapEntry[] }
  | { kind: "genres" | "decades"; shares: CoveredShares }
  | { kind: "artistMonths"; months: Array<{ m: number; artist: string | null; plays: number }> }
  | { kind: "personality"; type: Personality; value: number | null; metrics: Partial<Record<Exclude<Personality, "even">, number>> }
  | { kind: "busiest"; day: number; people: number; hour: number; song: RecapEntry | null }
  | { kind: "milestones"; items: Milestone[] }
  | { kind: "together"; togetherMs: number; share: number }
  | { kind: "awards"; awards: Award[] }
  | { kind: "summary"; heardMs: number; plays: number; days: number; topSong: RecapEntry | null; topArtist: RecapEntry | null; topBroadcast: RecapEntry | null; personality: Personality | null };

/** 장. intro: 여는 장, songs, artists, facets(장르와 연대), broadcasts(방송과 채널), habits(듣는 모습), together(함께), outro(요약) */
const CHAPTER_KINDS = ["intro", "songs", "artists", "facets", "broadcasts", "habits", "together", "outro"] as const;
type ChapterKind = (typeof CHAPTER_KINDS)[number];
type RecapChapter = { kind: ChapterKind; cards: RecapCard[] };

/**
 * 리캡 하나. opened: 열렸다(청취 시간이 OPEN_MS 이상), needMs: 열리려면 더 들어야 하는 시간.
 * 열리지 않으면 chapters가 비어 있다
 */
type Recap = { version: number; opened: boolean; heardMs: number; needMs: number; chapters: RecapChapter[] };

/**
 * 이전 같은 기간(지난달, 지난 분기, 작년). totals: 합계,
 * artistShares: 순위 차례의 가수 이름과 재생 비중(멀어진 가수, FADED_PLAYS번 이상 들은 가수만, 원본이 있을 때만)
 */
type Previous = { totals: Totals; artistShares: Array<{ title: string; share: number }> | null };

/** 한 기간의 순위표: 그 기간 리캡의 곡, 가수 순위 카드에 오른 키(차례대로). 리캡이 열리지 않았거나 카드가 나오지 않았으면 null */
type Chart = { songs: string[] | null; artists: string[] | null };
/**
 * 순위표 표기의 재료. last: 바로 앞 같은 기간(진행 중인 기간이어도 이미 끝난 앞 기간 전체)의 순위표(보관 기간 정리로 지워져 모르면 null),
 * earlier: 그보다 앞 같은 단위 기간들의 순위표에 든 적이 있는 키, fresh: 어느 순위표에도 없던 키를 NEW로 표기해도 되는가
 */
type Charts = { last: Chart | null; earlier: { songs: ReadonlySet<string>; artists: ReadonlySet<string> }; fresh: boolean };

/**
 * 리캡의 재료. 통계의 재료에 더해 period: 리캡 기간,
 * songsBefore, artistsBefore: 기간 전에 들은 곡 줄(방송 줄 포함)과 가수 줄의 열쇠(listening-stats 의 heardKeysOf). 이전 기록이 온전하지 않으면 둘 다 null(새로 들은 곡, 새로 만난 가수 카드를 내지 않는다),
 * previous: 이전 같은 기간(그 기록이 온전할 때만), charts: 순위표 표기의 재료(null이면 표기하지 않는다)
 */
type RecapInput = Omit<StatsInput, "keys"> & { period: RecapPeriod; songsBefore: ReadonlySet<string> | null; artistsBefore: ReadonlySet<string> | null; previous: Previous | null; charts: Charts | null; months?: Totals[] | null };

const entryOf = (e: StatEntry, channel = false): RecapEntry => {
  const { songs: _songs, itemKeys, ...rest } = e;
  return { ...rest, keys: channel ? [e.key] : (itemKeys ?? []) };
};
const enoughList = (list: StatEntry[]) => list.filter((e) => e.plays > LIST_PLAYS).length >= LIST_MIN;
const listCard = (kind: "channels" | "mine", list: StatEntry[], channel = false): RecapCard | null => (enoughList(list) ? { kind, entries: list.slice(0, CARD_ROWS).map((e) => entryOf(e, channel)) } : null);

// 순위 카드가 나오는가(곡은 3번 이상 들은 곡이 셋 이상, 가수는 셋 이상). 지난 기간의 순위표도 같은 기준으로 정한다
const ranks = (kind: "songs" | "artists", list: StatEntry[]) => (kind === "songs" ? enoughList(list) : list.length >= LIST_MIN);

/** 한 기간의 통계로 그 기간 리캡의 순위표를 정한다(리캡이 열리고 순위 카드가 나왔을 때만) */
function chartOf(stats: Stats, kind: RecapPeriod["kind"]): Chart {
  const opened = isOpened(stats.summary.heardMs, kind);
  const top = (which: "songs" | "artists") => (opened && ranks(which, stats[which]) ? stats[which].slice(0, CARD_ROWS).map((e) => e.key) : null);
  return { songs: top("songs"), artists: top("artists") };
}

// 순위표 표기: 바로 앞 순위표에 있으면 오른 순위, 그 앞 순위표에 든 적이 있으면 re, 처음이면 new(확신할 수 있을 때만)
function markOf(kind: "songs" | "artists", key: string, place: number, charts: Charts | null): RankedEntry["move"] {
  if (!charts) return null;
  const was = charts.last?.[kind]?.indexOf(key) ?? -1;
  if (was >= 0) return was + 1 - place;
  if (charts.earlier[kind].has(key)) return "re";
  return charts.fresh ? "new" : null;
}

// 순위 목록과 순위표 표기. charted: 바로 앞 기간의 순위표가 나왔는지(숫자 표기가 없는 줄은 그 순위표 밖이다), 모르면 null
function rankedCard(kind: "songs" | "artists", list: StatEntry[], charts: Charts | null): RecapCard | null {
  if (!ranks(kind, list)) return null;
  return { kind, entries: list.slice(0, CARD_ROWS).map((e, i): RankedEntry => ({ ...entryOf(e), move: markOf(kind, e.key, i + 1, charts) })), charted: charts?.last ? Boolean(charts.last[kind]) : null };
}

// 기간 안에 시작한 유효 재생(시작 순)
const validPlays = (input: RecapInput, plays: StatPlay[]) => plays.filter((p) => within(p.startedAt, input) && counted(p, input.personal)).sort((a, b) => a.startedAt - b.startedAt || (a.id < b.id ? -1 : 1));

// 재생 하나가 속한 곡 목록의 줄(통계의 곡 목록과 같은 키). 방송이면 null
// 재생이 들어가는 곡 줄(방송이면 방송 줄)의 열쇠
function listKeyOf(play: StatPlay, item: StatItem | undefined): string {
  const g = groupsOf(play, item);
  return g.song ?? g.broadcast ?? "";
}

function songOf(play: StatPlay, item: StatItem | undefined, stats: Stats): StatEntry | null {
  const key = groupsOf(play, item).song;
  return key ? (stats.songs.find((e) => e.key === key) ?? null) : null;
}

// 곡 목록, 가수 목록과 같은 기준의 곡 재생: 집계한 재생(방송이 아닐 때 그 재생 하나)과 기간 안의 곡 구간
function songPlaysOf(input: RecapInput, valid: StatPlay[], plays: StatPlay[]): SongPlay[] {
  const counts = new Set(valid.map((p) => p.id));
  return plays.flatMap((p) => {
    const item = input.items.get(p.itemKey);
    const g = groupsOf(p, item);
    return [...(counts.has(p.id) && g.song ? [{ at: p.startedAt, song: g.song, artists: g.artists, itemKey: p.itemKey, heardMs: p.heardMs, info: item?.info?.confirmed ? item.info : null }] : []), ...segmentPlaysOf(p, item, input)];
  });
}

/** 리캡의 카드를 장과 상관없이 순서대로 */
const cardsOf = (recap: Recap): RecapCard[] => recap.chapters.flatMap((c) => c.cards);

// 종류가 kind인 카드의 타입. 종류를 함께 쓰는 카드("songs" | "artists")에서도 고른다
type Narrow<C, K> = C extends { kind: infer X } ? (K extends X ? C & { kind: K } : never) : never;
type CardOf<K extends RecapCard["kind"]> = Narrow<RecapCard, K>;

/** 리캡에서 그 종류의 카드 하나 */
const cardOf = <K extends RecapCard["kind"]>(recap: Recap, kind: K) => cardsOf(recap).find((c) => c.kind === kind) as CardOf<K> | undefined;

// 줄(keys가 있는 것)의 재생 항목이 모두 지워졌나. 키가 없거나 채널 줄이면 지우지 않는다
const allGone = (value: unknown, gone: ReadonlySet<string>) => {
  const keys = (value as { keys?: unknown }).keys;
  return Array.isArray(keys) && keys.length > 0 && keys.every((key) => typeof key === "string" && gone.has(key));
};

// 지울 것이면 undefined. 줄은 그 줄이, 줄 하나를 담은 것(1위 카드, 상, 첫 곡)은 그것이 통째로 빠진다
function scrubbed(value: unknown, gone: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) return value.map((one) => scrubbed(one, gone)).filter((one) => one !== undefined);
  if (!value || typeof value !== "object") return value;
  if (allGone(value, gone)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [name, one] of Object.entries(value)) {
    const next = scrubbed(one, gone);
    if (next === undefined && name === "entry") return undefined;
    out[name] = next === undefined ? null : next;
  }
  return out;
}

/**
 * 저장된 리캡에서 기록을 지운 재생 항목(gone)의 줄을 뺀다. 원본이 없어 다시 계산할 수 없는 리캡에 쓴다.
 * 줄은 그 줄의 재생 항목이 모두 지워졌을 때만 빠지고(가수 줄은 그 가수의 곡이 모두 지워졌을 때), 합계와 분포는 그대로다. 카드가 없어진 장은 뺀다
 */
function withoutItems(recap: Recap, gone: ReadonlySet<string>): Recap {
  if (!gone.size || !recap.opened) return recap;
  const chapters = recap.chapters.map((c) => ({ ...c, cards: scrubbed(c.cards, gone) as RecapCard[] })).filter((c) => c.cards.length);
  return { ...recap, chapters };
}

/** 리캡을 계산한다 */
function recapOf(input: RecapInput): Recap {
  const { plays, hours } = input;
  // 한 번만 나온 곡, 마일스톤, 자동재생으로 들은 곡은 목록의 끝까지 본다(자르지 않는다)
  const stats = aggregate({ ...input, plays, hours, keys: true, limit: Infinity });
  const heardMs = stats.summary.heardMs;
  if (!isOpened(heardMs, input.period.kind)) return { version: RECAP_VERSION, opened: false, heardMs, needMs: OPEN_MS[input.period.kind] - heardMs, chapters: [] };
  const valid = validPlays(input, plays);
  const at = { input, stats, valid, plays, hours, songPlays: songPlaysOf(input, valid, plays) };
  const habits = habitsChapter(at);
  const chapters: RecapChapter[] = [{ kind: "intro", cards: [totalCard(at)] }, songsChapter(at), artistsChapter(at), { kind: "facets", cards: [stats.genres ? { kind: "genres" as const, shares: stats.genres } : null, stats.decades ? { kind: "decades" as const, shares: stats.decades } : null].filter(present) }, broadcastsChapter(stats), habits, togetherChapter(at), { kind: "outro", cards: [summaryCard(stats, habits)] }];
  const kept = chapters.filter((c) => c.cards.length);
  return { version: RECAP_VERSION, opened: true, heardMs, needMs: 0, chapters: broadcastFirst(stats) ? moveBroadcasts(kept) : kept };
}

/** 장 하나를 만드는 재료 */
type At = { input: RecapInput; stats: Stats; valid: StatPlay[]; plays: StatPlay[]; hours: StatsInput["hours"]; songPlays: SongPlay[] };

const present = <T>(card: T | null | undefined): card is T => card !== null && card !== undefined;

// 여는 장: 청취 시간, 재생 수, 들은 날, 최장 연속, 이전 같은 기간 합계, 기간의 첫 곡
function totalCard({ input, stats, valid }: At): RecapCard {
  const first = valid.map((p) => ({ p, entry: songOf(p, input.items.get(p.itemKey), stats) })).find((one) => one.entry);
  const { heardMs, plays, days, longestStreak } = stats.summary;
  return { kind: "total", heardMs, plays, days, longestStreak, before: input.previous?.totals ?? null, first: first?.entry ? { at: first.p.startedAt, entry: entryOf(first.entry) } : null, ...(input.months ? { months: input.months } : {}) };
}

// 곡 장: 1위 곡 카드, 상위 5곡(순위 변동), 새로 들은 곡, 딱 한 번 나온 곡(서버), 자동재생으로 만난 곡, 내가 넣은 곡(개인)
function songsChapter(at: At): RecapChapter {
  const { input, stats } = at;
  const fresh = input.songsBefore ? stats.songs.filter((e) => e.plays > LIST_PLAYS && !input.songsBefore?.has(e.key)) : [];
  const cards = [topSongCard(at), rankedCard("songs", stats.songs, input.charts), fresh.length >= LIST_MIN ? { kind: "newSongs" as const, entries: fresh.slice(0, CARD_ROWS).map((e) => entryOf(e)) } : null, input.personal ? mineCard(at) : onlyOnceCard(stats), autoplayFoundCard(at)];
  return { kind: "songs", cards: cards.filter(present) };
}

// 1위 곡: 전체 청취 시간 중 비중과 그 곡을 가장 많이 들은 날
function topSongCard(at: At): RecapCard | null {
  const { input, stats } = at;
  const top = stats.songs[0];
  if (!top || top.plays <= LIST_PLAYS) return null;
  const byDay = new Map<number, number>();
  for (const p of at.songPlays) {
    if (p.song !== top.key) continue;
    const day = input.clock.local(p.at).day;
    byDay.set(day, (byDay.get(day) ?? 0) + 1);
  }
  const [day, plays] = [...byDay].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] ?? [0, 0];
  return { kind: "topSong", entry: entryOf(top), share: top.heardMs / stats.summary.heardMs, bestDay: plays > 1 ? { day, plays } : null };
}

// 가수 장: 1위 가수 카드(연이면 1위였던 달 수와 들은 날), 상위 5명(순위 변동), 새로 만난 가수, 멀어진 가수, 달마다 1위(연)
function artistsChapter(at: At): RecapChapter {
  const { input, stats, songPlays } = at;
  const top = stats.artists[0];
  const year = input.period.kind === "year" && stats.summary.days >= DAYS_MIN;
  const { months, calendar } = year ? artistYear(input, songPlays, top?.key ?? null) : { months: [], calendar: [] };
  const fresh = input.artistsBefore ? stats.artists.filter((e) => e.plays > LIST_PLAYS && !input.artistsBefore?.has(e.key)) : [];
  const cards = [top && stats.artists.length >= LIST_MIN ? topArtistCard(top, stats, year ? { months, calendar } : null) : null, rankedCard("artists", stats.artists, input.charts), fresh.length ? { kind: "newArtists" as const, entries: fresh.slice(0, CARD_ROWS).map((e) => entryOf(e)) } : null, fadedCard(stats, input.previous), year && months.filter((m) => m.artist).length >= 2 ? { kind: "artistMonths" as const, months } : null];
  return { kind: "artists", cards: cards.filter(present) };
}

// 1위 가수: 전체 청취 시간 중 비중. 연간 리캡이면 월별 1위였던 달 수와 그 가수를 들은 날
function topArtistCard(top: StatEntry, stats: Stats, year: ReturnType<typeof artistYear> | null): RecapCard {
  const topMonths = year ? year.months.filter((m) => m.artist && top.title && nameKey(m.artist) === nameKey(top.title)).length : null;
  return { kind: "topArtist", entry: entryOf(top), share: top.heardMs / stats.summary.heardMs, topMonths, calendar: year?.calendar.length ? year.calendar : null };
}

// 멀어진 가수: 지난 기간 상위 FADED_FROM 안이던 가수 중 이번 상위 FADED_OUT 밖인 가수
function fadedCard(stats: Stats, previous: Previous | null): RecapCard | null {
  if (!previous?.artistShares) return null;
  const top = new Set(stats.artists.slice(0, FADED_OUT).map((e) => nameKey(e.title ?? "")));
  const plays = Math.max(1, stats.summary.plays);
  const share = new Map(stats.artists.map((e) => [nameKey(e.title ?? ""), e.plays / plays]));
  const entries = previous.artistShares.slice(0, FADED_FROM).flatMap(({ title, share: before }, i) => (top.has(nameKey(title)) || (share.get(nameKey(title)) ?? 0) > before * FADED_DROP ? [] : [{ title, rank: i + 1 }]));
  return entries.length ? { kind: "faded", entries } : null;
}

// 방송과 채널 장: 방송은 그 기간에 BROADCAST_MS 이상 들은 방송이 있을 때 이틀 이상 들은 것만(열 시간 방송 한 번이 1위가 되지 않게)
function broadcastsChapter(stats: Stats): RecapChapter {
  const long = stats.broadcasts.some((e) => e.heardMs >= BROADCAST_MS);
  const entries = long ? stats.broadcasts.filter((e) => e.days >= BROADCAST_DAYS).slice(0, CARD_ROWS) : [];
  return { kind: "broadcasts", cards: [entries.length ? { kind: "broadcasts" as const, entries: entries.map((e) => entryOf(e)) } : null, listCard("channels", stats.channels, true)].filter(present) };
}

// 음악보다 방송과 채널을 더 오래 들은 기록이면 방송과 채널 장을 곡 장 앞에 둔다
function broadcastFirst(stats: Stats): boolean {
  const sum = (list: StatEntry[]) => list.reduce((n, e) => n + e.heardMs, 0);
  return sum(stats.broadcasts) + sum(stats.channels) > sum(stats.songs.filter((e) => e.key.startsWith("song:")));
}
function moveBroadcasts(chapters: RecapChapter[]): RecapChapter[] {
  const at = chapters.findIndex((c) => c.kind === "broadcasts");
  if (at < 0) return chapters;
  const rest = chapters.filter((_, i) => i !== at);
  const songs = rest.findIndex((c) => c.kind === "songs" || c.kind === "artists");
  if (songs < 0) return chapters;
  return [...rest.slice(0, songs), chapters[at] as RecapChapter, ...rest.slice(songs)];
}

// 듣는 모습 장: 성향(근거 숫자), 가장 많이 모여서 들은 날(서버), 마일스톤
function habitsChapter(at: At): RecapChapter {
  const { input, stats } = at;
  const cards = [stats.summary.days >= PERSONALITY_DAYS[input.period.kind] ? personalityCard(at) : null, input.personal ? null : busiestCard(at), milestonesCard(at)];
  return { kind: "habits", cards: cards.filter(present) };
}

// 청취 성향의 재료를 계산하고, 기준 대비 가장 크게 넘은 것을 고른다. value는 고른 성향의 재료 값(근거로 표시한다)
function personalityCard({ input, stats, valid, hours }: At): RecapCard {
  const heardMs = stats.summary.heardMs;
  const night = stats.weekHours.reduce((sum, ms, i) => sum + (NIGHT_HOURS.has(i % 24) ? ms : 0), 0) / heardMs;
  // 상위 다섯 곡 비중의 분모는 곡 재생(라디오, 믹스 안의 곡 구간 포함)과 방송 재생의 합이다. 구간을 빼면 비중이 1을 넘고, 방송을 빼면 방송 위주로 듣는 사람이 반복형이 된다
  const plays = (list: StatEntry[]) => list.reduce((sum, e) => sum + e.plays, 0);
  const units = plays(stats.songs) + plays(stats.broadcasts);
  const metrics: Partial<Record<Exclude<Personality, "even">, number>> = { night, repeat: units ? plays(stats.songs.slice(0, 5)) / units : 0, together: stats.summary.togetherMs / heardMs };
  const before = input.songsBefore;
  if (before && valid.length) metrics.discover = valid.filter((p) => !before.has(listKeyOf(p, input.items.get(p.itemKey)))).length / valid.length;
  if (input.personal && stats.summary.togetherMs >= TOGETHER_MS) metrics.dj = djShare(valid, hours, input);
  let type: Personality = "even";
  let best = 1;
  for (const [name, value] of Object.entries(metrics) as Array<[Exclude<Personality, "even">, number]>) {
    const ratio = value / PERSONALITY_MIN[name];
    if (ratio >= best) {
      best = ratio;
      type = name;
    }
  }
  return { kind: "personality", type, value: type === "even" ? null : (metrics[type] ?? null), metrics };
}

// 함께 들은 시간(기간 안의 시간 행) 중 내가 넣은 곡의 비율
function djShare(valid: StatPlay[], hours: StatsInput["hours"], input: RecapInput): number {
  const mine = new Set(valid.filter((p) => p.mine).map((p) => p.id));
  const ids = new Set(valid.map((p) => p.id));
  let together = 0;
  let picked = 0;
  for (const h of hours) {
    if (!ids.has(h.playId) || !within(h.hour, input)) continue;
    together += h.togetherMs;
    if (mine.has(h.playId)) picked += h.togetherMs;
  }
  return together ? picked / together : 0;
}

// 마일스톤: 재생 수, 청취 시간, 서로 다른 곡 수마다 그 기간에 넘긴 가장 큰 기준값과 넘긴 때
function milestonesCard({ input, stats, valid }: At): RecapCard | null {
  const reached: Partial<Record<keyof typeof MILESTONES, { value: number; at: number }>> = {};
  const passed = (what: keyof typeof MILESTONES, count: number, when: number) => {
    const value = MILESTONES[what].filter((n) => n <= count).at(-1);
    if (value !== undefined && (reached[what]?.value ?? 0) < value) reached[what] = { value, at: when };
  };
  const songs = new Set<string>();
  let heard = 0;
  valid.forEach((p, i) => {
    heard += p.heardMs;
    const song = songOf(p, input.items.get(p.itemKey), stats);
    if (song) songs.add(song.key);
    passed("plays", i + 1, p.startedAt);
    passed("hours", Math.floor(heard / HOUR_MS), p.startedAt);
    passed("songs", songs.size, p.startedAt);
  });
  const items = (Object.keys(MILESTONES) as Array<keyof typeof MILESTONES>).flatMap((what) => (reached[what] ? [{ what, ...(reached[what] as { value: number; at: number }) }] : []));
  return items.length ? { kind: "milestones", items } : null;
}

// 가장 많이 모여서 들은 날: 동시 청취자가 가장 많았던 날(같으면 듣던 사람들의 시간 합이 큰 날, 그래도 같으면 이른 날).
// 시각은 그날 동시 청취자가 가장 많았던 재생의 시작 시각, 곡은 그날 듣던 사람들의 시간 합이 가장 큰 곡(동시 청취자가 가장 많았던 재생의 곡은 awards 카드가 맡는다).
// 서버 기록에는 누가 들었는지가 없어 그날 들은 사람 수는 셀 수 없다
function busiestCard({ input, stats, valid, hours }: At): RecapCard | null {
  if (stats.summary.days < DAYS_MIN) return null;
  const inPeriod = hours.filter((h) => within(h.hour, input));
  const gathered = gatheredDay(input.clock, valid, inPeriod);
  if (!gathered || gathered.people < GATHER_MIN) return null;
  const byPlay = new Map(valid.map((p) => [p.id, p]));
  const bySong = new Map<StatEntry, number>();
  for (const h of inPeriod) {
    const play = input.clock.local(h.hour).day === gathered.day ? byPlay.get(h.playId) : undefined;
    const song = play ? songOf(play, input.items.get(play.itemKey), stats) : null;
    if (song) bySong.set(song, (bySong.get(song) ?? 0) + h.listenerMs);
  }
  const song = [...bySong].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return { kind: "busiest", ...gathered, song: song ? entryOf(song) : null };
}

// 날마다 동시 청취자가 가장 많았던 재생(같으면 먼저 시작한 것)을 보고 가장 많이 모인 날을 고른다
function gatheredDay(clock: Clock, valid: StatPlay[], hours: StatHour[]): { day: number; people: number; hour: number } | null {
  const days = new Map<number, { people: number; at: number; listenerMs: number }>();
  for (const p of valid) {
    const day = clock.local(p.startedAt).day;
    const people = p.maxListeners ?? 0;
    const best = days.get(day);
    if (!best || people > best.people) days.set(day, { people, at: p.startedAt, listenerMs: 0 });
  }
  for (const h of hours) {
    const one = days.get(clock.local(h.hour).day);
    if (one) one.listenerMs += h.listenerMs;
  }
  const [day, top] = [...days].sort((a, b) => b[1].people - a[1].people || b[1].listenerMs - a[1].listenerMs || a[0] - b[0])[0] ?? [];
  return day === undefined || !top ? null : { day, people: top.people, hour: clock.local(top.at).hour };
}

// 함께 장: 같이 들은 시간, 상(서버)
function togetherChapter(at: At): RecapChapter {
  const { input, stats } = at;
  const together = stats.summary.togetherMs >= TOGETHER_MS ? { kind: "together" as const, togetherMs: stats.summary.togetherMs, share: stats.summary.togetherMs / stats.summary.heardMs } : null;
  return { kind: "together", cards: [together, input.personal ? null : awardsCard(at)].filter(present) };
}

// 상: 사람이 아니라 곡에 준다(서버 기록에는 사람이 없다)
function awardsCard({ input, stats, valid, songPlays }: At): RecapCard | null {
  const awards: Award[] = [];
  const crowd = valid.filter((p) => (p.maxListeners ?? 0) >= AWARD_MIN).sort((a, b) => (b.maxListeners ?? 0) - (a.maxListeners ?? 0) || a.startedAt - b.startedAt)[0];
  const crowdSong = crowd ? songOf(crowd, input.items.get(crowd.itemKey), stats) : null;
  if (crowd && crowdSong) awards.push({ kind: "crowd", entry: entryOf(crowdSong), value: crowd.maxListeners ?? 0 });
  const dawn = new Map<string, number>();
  for (const p of songPlays) if (DAWN_HOURS.has(input.clock.local(p.at).hour)) dawn.set(p.song, (dawn.get(p.song) ?? 0) + 1);
  const [dawnKey, dawnPlays] = [...dawn].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
  const dawnSong = stats.songs.find((e) => e.key === dawnKey);
  if (dawnSong && dawnPlays >= AWARD_MIN) awards.push({ kind: "dawn", entry: entryOf(dawnSong), value: dawnPlays });
  const finished = stats.completed.filter((e) => e.rate === 1 && e.completedPlays >= AWARD_MIN).sort((a, b) => b.completedPlays - a.completedPlays)[0];
  if (finished) awards.push({ kind: "finished", entry: entryOf(finished), value: finished.completedPlays });
  return awards.length ? { kind: "awards", awards } : null;
}

// 닫는 요약 카드(공유용): 청취 시간, 1위 곡, 가수, 방송, 성향
function summaryCard(stats: Stats, habits: RecapChapter): RecapCard {
  const personality = habits.cards.find((c): c is Extract<RecapCard, { kind: "personality" }> => c.kind === "personality");
  const first = (list: StatEntry[]) => (list[0] ? entryOf(list[0]) : null);
  return { kind: "summary", heardMs: stats.summary.heardMs, plays: stats.summary.plays, days: stats.summary.days, topSong: first(stats.songs), topArtist: first(stats.artists), topBroadcast: first(stats.broadcasts), personality: personality?.type ?? null };
}

// 내가 넣은 곡(내 리캡). 남이 넣은 곡도 들었을 때만
function mineCard({ stats, valid }: At): RecapCard | null {
  const mine = valid.filter((p) => p.mine).length;
  return valid.length && mine / valid.length < MINE_MAX ? listCard("mine", stats.mine) : null;
}

// 그 기간에 딱 한 번만 나온 곡의 수(LIST_MIN곡 이상일 때)와 그중 몇 곡
function onlyOnceCard(stats: Stats): RecapCard | null {
  const once = stats.songs.filter((e) => e.plays === 1);
  return once.length >= LIST_MIN ? { kind: "onlyOnce", count: once.length, entries: once.slice(0, CARD_ROWS).map((e) => entryOf(e)) } : null;
}

// 자동재생으로 처음 나온 뒤 누군가 직접 넣은 곡(개인은 자동재생으로 처음 듣고 나중에 내가 넣은 곡)
function autoplayFoundCard({ input, stats, valid }: At): RecapCard | null {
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

// 월마다 가장 많이 들은 가수(재생 수)와 그 해 1위 가수를 들은 날(현지 날짜의 일련번호)
function artistYear(input: RecapInput, plays: SongPlay[], topArtist: string | null) {
  const byMonth = new Map<number, Map<string, { name: string; plays: number }>>();
  const days = new Set<number>();
  for (const p of plays) {
    const local = input.clock.local(p.at);
    const month = byMonth.get(local.m) ?? new Map<string, { name: string; plays: number }>();
    byMonth.set(local.m, month);
    for (const [key, name] of p.artists) {
      const one = month.get(key) ?? { name, plays: 0 };
      one.plays++;
      month.set(key, one);
      if (key === topArtist) days.add(local.day);
    }
  }
  const months = Array.from({ length: 12 }, (_, i) => {
    const best = [...(byMonth.get(i + 1)?.values() ?? [])].sort((a, b) => b.plays - a.plays || (a.name < b.name ? -1 : 1))[0];
    return { m: i + 1, artist: best?.name ?? null, plays: best?.plays ?? 0 };
  });
  return { months, calendar: [...days].sort((a, b) => a - b) };
}

/** 이전 같은 기간의 재료(집계한 통계)에서 비교에 쓰는 것만 추린다 */
const previousOf = (stats: Stats): Previous => ({
  totals: { heardMs: stats.summary.heardMs, plays: stats.summary.plays, days: stats.summary.days },
  artistShares: stats.artists.filter((e) => e.plays >= FADED_PLAYS && e.title).map((e) => ({ title: e.title ?? "", share: e.plays / Math.max(1, stats.summary.plays) })),
});

/** 새로 들은 곡을 따지려면 기록이 시작돼 있어야 하는 때: 그 기간보다 NEW_HISTORY 기간 앞의 시작 */
function newSongsSince(period: RecapPeriod, clock: Clock): number {
  let p = period;
  for (let i = 0; i < NEW_HISTORY[period.kind]; i++) p = recapBefore(p);
  return recapRange(p, clock)[0];
}

export { recapOf, isOpened, previousOf, chartOf, withoutItems, newSongsSince, cardsOf, cardOf, validPlays, songPlaysOf, CHAPTER_KINDS, RECAP_VERSION, OPEN_MS, PERSONALITY_MIN, MILESTONES };
export type { CardOf, Recap, RecapCard, RecapChapter, ChapterKind, RecapEntry, RankedEntry, RecapInput, RecapMoment, Personality, Totals, Previous, Chart, Charts, Milestone, Award };
