// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 판정: 리캡 이야기 화면이 리캡 카드 밖에서 더 쓰는 집계. 리캡과 같은 재료, 같은 곡 재생(listening-recap의 songPlaysOf)으로 센다.
// 곡과 가수의 키는 리캡 줄의 키와 같다. 1위 곡은 공개 전 장면에 미리 드러나지 않게 곡을 고르는 곳(장르, 연대 대표 곡, 앨범 아트 벽)에서 뺀다

import { aggregate, groupsOf, type SongPlay, type StatEntry, type StatPlay, type Stats } from "./listening-stats.ts";
import { cardsOf, songPlaysOf, validPlays, type Recap, type RecapEntry, type RecapInput } from "./listening-recap.ts";

/** 줄 하나의 사실. first: 기간 안 첫 재생(ms), firstEver: 기록 전체의 첫 재생(기록이 기간보다 충분히 앞서 있지 않으면 null), buckets: 기간을 나눈 칸마다 재생 수(월 리캡은 주, 그 밖은 달), bucketStart: 첫 칸의 시작 */
type EntryFacts = { first: number; firstEver: number | null; buckets: number[]; bucketKind: "week" | "month"; bucketStart: number };

/** 소리를 붙일 수 있는 곡 하나(리캡 카드에 없는 곡도). key는 곡 줄의 키(소리 구간 표의 키) */
type ClipSong = { key: string; title: string | null; artist: string | null; thumbnail: string | null };

/** 가수 카드의 뒷면. first: 기간 안 첫 재생, songs: 들은 서로 다른 곡 수, top: 가장 오래 들은 곡, arts: 그 가수 곡의 그림(오래 들은 차례, 같은 그림은 한 번) */
type ArtistFacts = { first: number; songs: number; buckets: number[]; top: { key: string; title: string | null; thumbnail: string | null } | null; arts: string[] };

/**
 * 서버 안의 나(내 리캡만). 서버 재생 가운데 내가 채널에 없을 때 나온 것만 센다. name: 서버 이름, of: 비교한 서버 상위 곡 수, overlap: 그중 내가 기간에 들은 곡 수,
 * onlyMine: 내가 많이 들었지만 서버 상위에 없는 가수, missed: 서버에서 많이 나왔지만 내가 기간에 한 번도 안 들은 곡(plays: 서버에서 나온 수)
 */
type ServerFacts = {
  name: string;
  of: number;
  overlap: number;
  onlyMine: Array<{ key: string; title: string; thumbnail: string | null }>;
  missed: Array<ClipSong & { plays: number }>;
};

/** 더 보기 목록의 한 줄. song: 눌러 들을 곡의 키(없으면 null) */
type MoreRow = { key: string; title: string | null; sub: string | null; thumbnail: string | null; plays: number; heardMs: number; song: string | null };

type RecapExtras = {
  /** 장르마다 대표 곡(그 장르에서 가장 오래 들은 곡, 시상대 곡은 뺀다) */
  genreSongs: Record<string, ClipSong>;
  /** 기간에 들은 곡(많이 들은 차례, 1위 곡은 뺀다). 앨범 아트 벽 */
  wall: ClipSong[];
  /** 자동재생이 처음 틀어 준 뒤 내가 직접 넣은 곡(내 리캡만). at: 기간 안에서 자동재생으로 처음 들은 때, mine: 그 뒤 직접 넣은 횟수 */
  found: (ClipSong & { at: number; mine: number }) | null;
  entries: Record<string, EntryFacts>;
  artists: Record<string, ArtistFacts>;
  /** 들은 곡 발매 연도의 중앙값과 이전 같은 기간의 것 */
  era: { median: number | null; before: number | null };
  server: ServerFacts | null;
  /** 날마다(기간 첫날부터, 현지 날짜) 들은 시간(ms)과 1위 곡을 들은 횟수. start: 첫날의 일련번호(1970-01-01이 0) */
  daily: { start: number; heardMs: number[]; topPlays: number[] };
  /** 마일스톤마다 그 순간 듣던 곡("plays:500"처럼 what:value가 키). 1위 곡이었으면 top만 true이고 곡은 비운다 */
  moments: Record<string, { song: ClipSong | null; top: boolean }>;
  /** 연대마다 대표 곡(장르 대표 곡과 같은 고르기) */
  decadeSongs: Record<string, ClipSong>;
  /** 기간에 들은 서로 다른 곡, 가수 수 */
  counts: { songs: number; artists: number };
  /** 기록이 기간 시작 전부터 있다. false면 기간 첫 재생 이전이 비어 있는 것이 듣지 않아서인지 기록이 없어서인지 모른다 */
  recordedBefore: boolean;
  /**
   * 카드의 다섯 줄 밖까지 펼쳐 보는 순위(MORE_ROWS 줄까지). songs의 곡은 그 줄 자신(1위 곡도 넣는다. 화면이 1위 공개 뒤에만 연다),
   * artists, channels의 곡은 그 가수, 채널에서 가장 많이 들은 곡, broadcasts의 곡은 그 방송 안에서 확인된 곡 가운데 가장 많이 들은 곡(셋 다 시상대 곡은 뺀다)
   */
  more: { songs: MoreRow[]; artists: MoreRow[]; channels: MoreRow[]; broadcasts: MoreRow[] };
};

/** 앨범 아트 벽에 거는 곡 수의 상한 */
const WALL_SONGS = 24;
/** 더 보기 순위의 줄 수 */
const MORE_ROWS = 20;
/** 서버 안의 나: 서버에서 내가 없을 때 이만큼 이상 나온 곡만 서버 상위 곡으로 본다(한두 번 나온 곡은 한 사람의 재생이 드러난다) */
const SERVER_PLAYS_MIN = 3;
/** 서버 안의 나: 비교할 서버 상위 곡 수의 상한과 장면이 서는 최소 */
const SERVER_TOP = 30;
const SERVER_TOP_MIN = 5;
/** 서버 안의 나: 안 들은 곡, 나만 듣는 가수의 수 */
const MISSED_ROWS = 3;
const ONLY_MINE_ROWS = 2;
/** 나만 듣는 가수: 내 상위 가수 이만큼 안에서 고르고, 서버 상위 가수 이만큼 안에 없으면 나만 듣는 가수다 */
const MY_ARTISTS = 10;
const SERVER_ARTISTS = 20;
const WEEK_MS = 7 * 86_400_000;

/**
 * 더한 집계의 재료. 리캡의 재료에 더해 recap: 그 재료로 낸 리캡, firstHeard: 기간 전 기록에서 곡 줄마다 처음 들은 때(기록이 온전하지 않으면 null),
 * previousRows: 이전 같은 기간의 재료(음악 나이의 이전 값, 기록이 온전하지 않으면 null), recordedBefore: 기록이 기간 시작 전부터 있다
 */
type ExtrasInput = RecapInput & { recap: Recap; firstHeard: ReadonlyMap<string, number> | null; recordedBefore: boolean; previousRows: Pick<RecapInput, "plays" | "hours" | "items" | "segments" | "from" | "to" | "clock" | "personal"> | null };

const isSongKey = (key: string) => !/^(artist|channel|broadcast|live):/.test(key);
const median = (list: number[]) => (list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]! : null);
const clipOf = (e: Pick<StatEntry, "key" | "title" | "artists" | "uploader" | "thumbnail">): ClipSong => ({ key: e.key, title: e.title, artist: e.artists[0] ?? e.uploader, thumbnail: e.thumbnail });

/** 카드에 나오는 줄(키마다 하나) */
function entriesIn(recap: Recap): Map<string, RecapEntry> {
  const out = new Map<string, RecapEntry>();
  for (const card of cardsOf(recap)) {
    if ("entry" in card && card.entry) out.set(card.entry.key, card.entry);
    if (card.kind === "total" && card.first) out.set(card.first.entry.key, card.first.entry);
    if (card.kind === "busiest" && card.song) out.set(card.song.key, card.song);
    if (card.kind === "awards") for (const a of card.awards) out.set(a.entry.key, a.entry);
    if ("entries" in card && Array.isArray(card.entries)) for (const e of card.entries as RecapEntry[]) if (Array.isArray(e.keys)) out.set(e.key, e);
  }
  return out;
}

/** 기간을 나누는 칸: 월 리캡은 기간 시작부터 7일씩, 그 밖은 현지 달 */
function bucketsOf(input: Pick<RecapInput, "period" | "from" | "to" | "clock">) {
  const { from, to, clock } = input;
  const weekly = input.period.kind === "month";
  const monthOf = (t: number) => {
    const local = clock.local(t);
    return local.y * 12 + local.m - 1;
  };
  const count = weekly ? Math.ceil((to! - from!) / WEEK_MS) : monthOf(to! - 1) - monthOf(from!) + 1;
  const indexOf = (t: number) => Math.max(0, Math.min(count - 1, weekly ? Math.floor((t - from!) / WEEK_MS) : monthOf(t) - monthOf(from!)));
  const tally = (ats: number[]) => {
    const out = Array.from({ length: count }, () => 0);
    for (const at of ats) out[indexOf(at)]!++;
    return out;
  };
  return { kind: weekly ? ("week" as const) : ("month" as const), tally };
}

// 곡 재생의 발매 연도(확인된 곡만)
const yearsOf = (plays: SongPlay[]) => plays.flatMap((p) => (p.info?.year ? [p.info.year] : []));

// 그룹마다(장르, 연대) 가장 오래 들은 곡. skip: 고르지 않는 곡 줄
function bestBy(plays: SongPlay[], groupOf: (p: SongPlay) => string | null, skip: (song: string) => boolean): Map<string, string> {
  const heard = new Map<string, Map<string, number>>();
  for (const p of plays) {
    const group = groupOf(p);
    if (!group || skip(p.song)) continue;
    const m = heard.get(group) ?? new Map<string, number>();
    m.set(p.song, (m.get(p.song) ?? 0) + p.heardMs);
    heard.set(group, m);
  }
  return new Map([...heard].map(([group, m]) => [group, [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]![0]]));
}

/** 집계 하나를 만드는 재료. plays: 곡 재생(시간 차례), topKey: 1위 곡 줄, podium: 시상대(1 ~ 3위) 곡 줄 */
type At = { input: ExtrasInput; stats: Stats; valid: StatPlay[]; plays: SongPlay[]; songRow: Map<string, StatEntry>; entries: Map<string, RecapEntry>; topKey: string | null; podium: Set<string> };

const songOf = (at: At, key: string): ClipSong => {
  const e = at.songRow.get(key);
  return e ? clipOf(e) : { key, title: null, artist: null, thumbnail: null };
};

function entryFacts(at: At): Record<string, EntryFacts> {
  const { input, plays } = at;
  const buckets = bucketsOf(input);
  const out: Record<string, EntryFacts> = {};
  for (const key of at.entries.keys()) {
    const ats = isSongKey(key) ? plays.filter((p) => p.song === key).map((p) => p.at) : [];
    if (!ats.length) continue;
    const first = ats[0]!;
    const before = input.firstHeard ? (input.firstHeard.get(key) ?? first) : null;
    out[key] = { first, firstEver: before === null ? null : Math.min(before, first), buckets: buckets.tally(ats), bucketKind: buckets.kind, bucketStart: input.from! };
  }
  return out;
}

function artistFacts(at: At): Record<string, ArtistFacts> {
  const buckets = bucketsOf(at.input);
  const out: Record<string, ArtistFacts> = {};
  for (const key of at.entries.keys()) {
    const theirs = key.startsWith("artist:") ? at.plays.filter((p) => p.artists.some(([k]) => k === key)) : [];
    if (!theirs.length) continue;
    const heard = new Map<string, number>();
    for (const p of theirs) heard.set(p.song, (heard.get(p.song) ?? 0) + p.heardMs);
    const order = [...heard].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([k]) => k);
    const best = order[0] ? at.songRow.get(order[0]) : undefined;
    out[key] = {
      first: theirs[0]!.at,
      songs: heard.size,
      buckets: buckets.tally(theirs.map((p) => p.at)),
      top: best ? { key: best.key, title: best.title, thumbnail: best.thumbnail } : null,
      arts: [...new Set(order.map((k) => at.songRow.get(k)?.thumbnail).filter((a): a is string => Boolean(a)))],
    };
  }
  return out;
}

// 자동재생이 찾아 준 곡: 카드의 첫 줄(1위 곡이 아닌). 기간 안에서 자동재생으로 처음 나온 재생과 그 뒤 내가 직접 넣은 재생(내 리캡만)
function foundOf(at: At): RecapExtras["found"] {
  const { input, valid } = at;
  const card = cardsOf(input.recap).find((c) => c.kind === "autoplayFound");
  const entry = input.personal && card && "entries" in card ? (card.entries as RecapEntry[]).find((e) => e.key !== at.topKey) : undefined;
  if (!entry) return null;
  const own = valid.filter((p) => groupsOf(p, input.items.get(p.itemKey)).song === entry.key);
  const first = own.find((p) => p.addedVia === "autoplay");
  return first ? { ...clipOf(entry), at: first.startedAt, mine: own.filter((p) => p.startedAt > first.startedAt && p.addedVia !== "autoplay" && p.mine).length } : null;
}

// 날마다 들은 시간(재생 시간 행, 통계와 같은 계산)과 1위 곡 재생
function dailyOf(at: At): RecapExtras["daily"] {
  const { input } = at;
  const { clock } = input;
  const start = clock.local(input.from!).day;
  const length = clock.local(input.to! - 1).day - start + 1;
  const out = { start, heardMs: Array.from({ length }, () => 0), topPlays: Array.from({ length }, () => 0) };
  const ids = new Set(input.plays.map((p) => p.id));
  const add = (list: number[], when: number, value: number) => {
    const i = clock.local(when).day - start;
    if (i >= 0 && i < length) list[i]! += value;
  };
  for (const h of input.hours) if (h.heardMs > 0 && h.hour >= input.from! && h.hour < input.to! && ids.has(h.playId)) add(out.heardMs, h.hour, h.heardMs);
  for (const p of at.plays) if (p.song === at.topKey) add(out.topPlays, p.at, 1);
  return out;
}

// 마일스톤의 순간 곡: 넘긴 때나 그 앞에 마지막으로 시작한 곡 재생
function momentsOf(at: At): RecapExtras["moments"] {
  const out: RecapExtras["moments"] = {};
  const card = cardsOf(at.input.recap).find((c) => c.kind === "milestones");
  for (const m of card?.kind === "milestones" ? card.items : []) {
    const play = at.plays.findLast((p) => p.at <= m.at);
    out[`${m.what}:${m.value}`] = !play ? { song: null, top: false } : play.song === at.topKey ? { song: null, top: true } : { song: songOf(at, play.song), top: false };
  }
  return out;
}

// 장르, 연대마다 대표 곡(시상대 곡은 뺀다)
const facetSongs = (at: At, groupOf: (p: SongPlay) => string | null) => Object.fromEntries([...bestBy(at.plays, groupOf, (k) => at.podium.has(k))].map(([group, key]) => [group, songOf(at, key)]));

// 음악 나이: 이번 기간과 이전 같은 기간의 발매 연도 중앙값
function eraOf(at: At): RecapExtras["era"] {
  const { input } = at;
  const last = input.previousRows ? { ...input, ...input.previousRows } : null;
  return { median: median(yearsOf(at.plays)), before: last ? median(yearsOf(songPlaysOf(last, validPlays(last, last.plays), last.plays))) : null };
}

/** 리캡 이야기 화면의 더한 집계(서버 안의 나는 serverFactsOf가 따로 낸다). stats: 함께 낸 자르지 않은 통계(서버 안의 나, 소리 구간 표가 쓴다) */
function recapExtrasOf(input: ExtrasInput): Omit<RecapExtras, "server"> & { stats: Stats } {
  const stats = aggregate({ ...input, keys: true, limit: Number.POSITIVE_INFINITY });
  const valid = validPlays(input, input.plays);
  const top = cardsOf(input.recap).find((c) => c.kind === "topSong");
  const topKey = top?.kind === "topSong" ? top.entry.key : null;
  const ranked = cardsOf(input.recap).find((c) => c.kind === "songs");
  const podium = new Set([topKey, ...(ranked && "entries" in ranked ? (ranked.entries as RecapEntry[]).slice(0, 3).map((e) => e.key) : [])].filter((k): k is string => Boolean(k)));
  const at: At = { input, stats, valid, plays: songPlaysOf(input, valid, input.plays).sort((a, b) => a.at - b.at), songRow: new Map(stats.songs.map((e) => [e.key, e])), entries: entriesIn(input.recap), topKey, podium };
  return {
    stats,
    genreSongs: facetSongs(at, (p) => p.info?.genre ?? null),
    // 앨범 아트 벽: 곡 목록의 차례(1위 곡과 그림 없는 곡은 뺀다)
    wall: stats.songs
      .filter((e) => e.key !== topKey && e.thumbnail)
      .slice(0, WALL_SONGS)
      .map(clipOf),
    found: foundOf(at),
    entries: entryFacts(at),
    artists: artistFacts(at),
    era: eraOf(at),
    daily: dailyOf(at),
    moments: momentsOf(at),
    decadeSongs: facetSongs(at, (p) => (p.info?.year ? String(Math.floor(p.info.year / 10) * 10) : null)),
    counts: { songs: stats.songs.length, artists: stats.artists.length },
    recordedBefore: input.recordedBefore,
    more: moreOf(stats, podium),
  };
}

// 더 보기 순위. 각 줄의 곡은 가장 많이 들은 곡이고, 그림도 그 곡의 그림이다.
// 채널, 방송은 순위 공개 전에 나오므로 시상대 곡을 건너뛴다(그림이 미리 드러나지 않게). 가수는 공개 뒤라 그대로 둔다
function moreOf(stats: Stats, podium: ReadonlySet<string>): RecapExtras["more"] {
  const free = stats.songs.filter((e) => !podium.has(e.key));
  const same = (a: string | null, b: string | null) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());
  const row = (e: StatEntry, song: StatEntry | undefined, sub: string | null, thumbnail: string | null): MoreRow => ({ key: e.key, title: e.title, sub, thumbnail, plays: e.plays, heardMs: e.heardMs, song: song?.key ?? null });
  return {
    songs: stats.songs.slice(0, MORE_ROWS).map((e) => row(e, e, e.artists[0] ?? e.uploader, e.thumbnail)),
    artists: stats.artists.slice(0, MORE_ROWS).map((e) => {
      const song = stats.songs.find((x) => x.artists.some((a) => same(a, e.title)));
      return row(e, song, null, song?.thumbnail ?? null);
    }),
    channels: stats.channels.slice(0, MORE_ROWS).map((e) => {
      const song = free.find((x) => !x.confirmed && same(x.uploader, e.title));
      return row(e, song, null, song?.thumbnail ?? null);
    }),
    broadcasts: stats.broadcasts.slice(0, MORE_ROWS).map((e) =>
      row(
        e,
        (e.songs ?? []).find((x) => !podium.has(x.key) && x.confirmed),
        null,
        e.thumbnail,
      ),
    ),
  };
}

/**
 * 서버 안의 나. absent: 그 서버에서 내가 채널에 없을 때 나온 재생(서버 리캡과 같은 채널 필터링을 거친 것)과 그 재료, mine: 내 리캡의 더한 집계가 낸 곡 목록과 가수 목록.
 * 서버 상위 곡이 SERVER_TOP_MIN 곡보다 적으면 null(장면을 뺀다)
 */
function serverFactsOf(absent: Pick<RecapInput, "plays" | "hours" | "items" | "segments" | "from" | "to" | "clock">, mine: Pick<Stats, "songs" | "artists">): Omit<ServerFacts, "name"> | null {
  const server = aggregate({ ...absent, personal: false, limit: Number.POSITIVE_INFINITY });
  const top = server.songs.filter((e) => e.plays >= SERVER_PLAYS_MIN).slice(0, SERVER_TOP);
  if (top.length < SERVER_TOP_MIN) return null;
  const heard = new Set(mine.songs.map((e) => e.key));
  const missed = top.filter((e) => !heard.has(e.key));
  const theirs = new Set(server.artists.slice(0, SERVER_ARTISTS).map((e) => e.key));
  return {
    of: top.length,
    overlap: top.length - missed.length,
    onlyMine: mine.artists
      .slice(0, MY_ARTISTS)
      .filter((e) => !theirs.has(e.key))
      .slice(0, ONLY_MINE_ROWS)
      .map((e) => ({ key: e.key, title: e.title ?? "", thumbnail: e.thumbnail })),
    missed: missed.slice(0, MISSED_ROWS).map((e) => ({ ...clipOf(e), plays: e.plays })),
  };
}

/** 더한 집계가 가리키는 곡 줄의 키(소리 구간 표를 붙일 곳) */
function extrasSongKeys(extras: Omit<RecapExtras, "server"> & { server: Pick<ServerFacts, "missed"> | null }): Set<string> {
  const out = new Set<string>();
  const add = (key: string | null | undefined) => key && isSongKey(key) && out.add(key);
  for (const s of [...Object.values(extras.genreSongs), ...Object.values(extras.decadeSongs), ...extras.wall, ...(extras.server?.missed ?? [])]) add(s.key);
  for (const m of Object.values(extras.moments)) add(m.song?.key);
  for (const a of Object.values(extras.artists)) add(a.top?.key);
  add(extras.found?.key);
  for (const rows of Object.values(extras.more)) for (const r of rows) add(r.song);
  return out;
}

export { recapExtrasOf, serverFactsOf, extrasSongKeys, WALL_SONGS, MORE_ROWS, SERVER_PLAYS_MIN, SERVER_TOP_MIN };
export type { RecapExtras, EntryFacts, ArtistFacts, ServerFacts, ClipSong, MoreRow, ExtrasInput };
