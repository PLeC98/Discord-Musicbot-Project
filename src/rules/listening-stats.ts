// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 판정: 청취 기록 통계의 집계. 재생, 재생 시간, 재생 항목과 곡 정보 행을 받아 요약 숫자, 목록, 분포를 낸다.
// 서버 통계와 내 통계가 같은 집계를 쓴다(청취 시간은 서버 통계에서는 한 명 이상 듣던 시간, 내 통계에서는 내가 들은 시간이다)

import { COUNTED_MS, requestNames, withShown, type PlayKind, type RequestMeta } from "./listening.ts";
import type { Clock } from "./local-clock.ts";
import { nameKey } from "./track-info.ts";

/** 재생 완료 기준: 들은 위치 구간이 (길이에서 건너뛴 구간을 뺀 것)의 이 비율 이상을 덮는다 */
const COMPLETE_SHARE = 0.9;
/** 끝까지 들은 비율 목록에 오르는 데 필요한 유효 재생 수(이보다 많아야 한다) */
const COMPLETED_MIN_PLAYS = 5;
/** 목록 하나에 담는 줄 수 */
const LIST_MAX = 100;
/** 장르, 연대 분포를 표시하는 기준: 값이 있는 비율의 하한(넘어야 보인다) */
const SHARES_MIN = 0.5;
/** 방송, 믹스 줄 하나에 담는 들은 곡 수의 상한 */
const INNER_MAX = 50;
/** 곡 구간을 곡으로 집계하는 종류 */
const SEGMENT_KINDS = new Set(["song", "cover", "derivative"]);
/** 종류 분포에서 음악으로 묶는 곡 정보의 종류 */
const MUSIC_KINDS = SEGMENT_KINDS;

type Span = [number, number];

/** 곡 구간 하나(라디오가 보낸 제목, 믹스의 챕터). at: 처음 들은 시각, heardMs: 청취 시간 */
type StatSegment = { title: string; at: number; heardMs: number; key?: string };

/** 재생 하나. heardMs: 서버는 한 명 이상 듣던 시간, 내 통계는 내가 들은 시간. heard: 들은 위치 구간(내 통계는 내가 들은 것). mine: 내가 넣은 곡 */
type StatPlay = {
  id: string;
  itemKey: string;
  kind: PlayKind;
  startedAt: number;
  playedMs: number;
  heardMs: number;
  lengthMs: number | null;
  endReason: string | null;
  addedVia: string | null;
  requestKey: string | null;
  mine: boolean;
  heard: Span[];
  skipped: Span[];
  request: RequestMeta | null;
  /** 라디오의 곡 구간(서버는 한 명 이상 듣던 시간, 내 통계는 내가 들은 시간) */
  segments?: StatSegment[];
  /** 동시 청취자의 최댓값(서버만, 리캡의 모여서 들은 날 카드와 상) */
  maxListeners?: number;
};

/** 재생 시간 한 행(그 재생의 UTC 한 시간). listenerMs: 듣던 사람들의 시간 합(서버만), togetherMs: 함께 들은 시간 */
type StatHour = { playId: string; hour: number; heardMs: number; listenerMs: number; togetherMs: number };

/** 통계에서 쓰는 곡 정보 한 행의 형식 */
type StatInfo = { kind: string; artists: string[]; title: string | null; songKey: string | null; confirmed: boolean; genre?: string | null; year?: number | null };

/** 재생 항목과 그 곡 정보(판정 전이면 info가 null). chapters: 믹스로 판정한 영상의 챕터(영상 안의 위치, ms) */
type StatItem = {
  key: string;
  platform: string | null;
  title: string | null;
  uploader: string | null;
  uploaderId: string | null;
  thumbnail: string | null;
  info: StatInfo | null;
  chapters?: Array<{ start: number; end: number; title: string; key?: string }>;
};

/** 목록의 한 줄. confirmed: 가수가 확인된 곡(아니면 영상 제목과 올린 사람 그대로), days: 들은 날 수 */
type StatEntry = {
  key: string;
  title: string | null;
  artists: string[];
  uploader: string | null;
  platform: string | null;
  thumbnail: string | null;
  confirmed: boolean;
  plays: number;
  heardMs: number;
  days: number;
  /** 방송, 믹스 줄 안에서 들은 곡(많이 들은 순, INNER_MAX까지) */
  songs?: StatEntry[];
  /** 그 줄에 속한 재생 항목 키(집계에 keys를 주었을 때만) */
  itemKeys?: string[];
};

/** 분포의 한 항목 */
type Share = { key: string; heardMs: number; plays: number };

/**
 * 값이 있을 때만 보이는 분포. coverage: 값이 생길 수 있는 재생(가수가 확인된 곡과 사운드트랙)의 청취 시간 중 값이 있는 비율(0 ~ 1),
 * unknownMs: 그 재생 중 값이 없는 곡의 청취 시간(화면의 알 수 없음 줄)
 */
type CoveredShares = { shares: Share[]; coverage: number; unknownMs: number };

/**
 * 통계 하나. avgListeners: 평균 동시 청취자(서버만), days: 들은 날 수, longestStreak: 가장 길게 연속으로 들은 날 수.
 * weekHours: 요일(월요일부터)과 시(0 ~ 23시)별 청취 시간(7 × 24), autoplayMs: 그중 자동재생 곡을 들은 시간.
 * completed: 끝까지 들은 비율이 높은 곡(rate: 0 ~ 1), mine: 내가 넣은 곡(내 통계만)
 */
type Stats = {
  summary: { heardMs: number; plays: number; togetherMs: number; avgListeners: number | null; days: number; longestStreak: number };
  songs: StatEntry[];
  artists: StatEntry[];
  channels: StatEntry[];
  broadcasts: StatEntry[];
  mine: StatEntry[];
  completed: Array<StatEntry & { completedPlays: number; rate: number }>;
  weekHours: number[];
  sources: Share[];
  kinds: Share[];
  autoplayMs: number;
  /** 장르 그룹(크기순, 기타는 끝)과 발매 연대(키는 1990 같은 10년의 첫해, 시간순). 값이 있는 비율이 SHARES_MIN 이하면 null */
  genres: CoveredShares | null;
  decades: CoveredShares | null;
};

/** 집계의 재료와 조건. segments: 곡 구간 제목(받은 문자열 그대로)의 곡 정보, from: 기간의 시작(포함, 전체면 null), to: 기간의 끝(제외, 지금까지면 없다), personal: 내 통계,
 * keys: 목록 줄마다 재생 항목 키를 담는다, limit: 목록 하나의 줄 수(기본 LIST_MAX, 리캡은 자르지 않은 목록을 본다) */
type StatsInput = { plays: StatPlay[]; hours: StatHour[]; items: Map<string, StatItem>; segments?: Map<string, StatInfo>; from: number | null; to?: number | null; clock: Clock; personal: boolean; keys?: boolean; limit?: number };

// 겹치는 구간을 합친다(정렬된 새 목록)
function union(spans: Span[]): Span[] {
  const sorted = spans.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: Span[] = [];
  for (const [a, b] of sorted) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

const total = (spans: Span[]) => spans.reduce((sum, [a, b]) => sum + (b - a), 0);
const clip = (spans: Span[], length: number): Span[] => spans.map(([a, b]): Span => [Math.max(0, a), Math.min(length, b)]);

// 구간에서 다른 구간을 뺀 길이
function minus(spans: Span[], cut: Span[]): number {
  let left = total(spans);
  for (const [a, b] of spans) for (const [c, d] of cut) left -= Math.max(0, Math.min(b, d) - Math.max(a, c));
  return left;
}

/** 재생 완료인가. 길이를 모르거나 라이브, 라디오면 null(판정하지 않는다) */
function completed(play: Pick<StatPlay, "kind" | "lengthMs" | "heard" | "skipped">): boolean | null {
  if (play.kind === "live" || play.kind === "radio" || !play.lengthMs || play.lengthMs <= 0) return null;
  const skipped = union(clip(play.skipped, play.lengthMs));
  const target = play.lengthMs - total(skipped);
  if (target <= 0) return null;
  return minus(union(clip(play.heard, play.lengthMs)), skipped) >= COMPLETE_SHARE * target;
}

/** 끝까지 들었는가: 재생 완료이고 재생 시간의 90% 이상을 누군가 듣고 있었다(위치 구간은 아무도 없어도 늘어난다). done: 이미 판정한 재생 완료 */
const heardThrough = (play: StatPlay, done = completed(play)) => done === true && play.playedMs > 0 && play.heardMs >= COMPLETE_SHARE * play.playedMs;

/** 한 번 들은 것으로 집계하는가(유효 재생): 30초 넘게 들었거나 끝까지 들었다. 내 통계는 재생이 흐른 동안 내내 들었으면 짧아도 집계한다. through: 이미 판정한 끝까지 들음 */
function counted(play: StatPlay, personal: boolean, through = heardThrough(play)): boolean {
  if (play.heardMs > COUNTED_MS || through) return true;
  return personal && play.playedMs > 0 && play.heardMs >= play.playedMs;
}

// 방송, 라디오, 믹스는 곡이 아니라 방송 목록에 시간으로 들어가고, 그 안의 곡은 곡 구간으로 집계한다
const isBroadcast = (play: StatPlay, item: StatItem | undefined) => play.kind === "live" || play.kind === "radio" || item?.info?.kind === "broadcast" || item?.info?.kind === "mix";

// 유튜브 라이브는 다시 시작할 때마다 영상이 바뀌고 제목 끝에 날짜가 붙는다. 날짜를 뗀 제목과 채널로 합친다
const liveTitle = (title: string) => title.replace(/\s*\d{4}-\d{2}-\d{2}(?:\s+\d{1,2}:\d{2})?\s*$/, "");

// 그 항목을 올린 사람의 키(플랫폼과 id, id가 없으면 이름)
const uploaderKeyOf = (item: StatItem | undefined) => `${item?.platform ?? ""}:${item?.uploaderId ?? item?.uploader ?? ""}`;

const broadcastKeyOf = (play: StatPlay, item: StatItem | undefined) => (play.kind === "live" && item?.title ? `live:${uploaderKeyOf(item)}:${nameKey(liveTitle(item.title))}` : `item:${play.itemKey}`);

/** 재생이 들어가는 목록의 키. artists: 가수 목록의 키와 이름 */
type Groups = { broadcast?: string; song?: string; artists: Array<[string, string]>; channel?: string };

// 재생이 들어가는 목록과 그 키. 방송이 아니면 곡 목록에 들어가고, 가수가 확인되면 가수 목록에, 아니면 채널 목록에 들어간다
function groupsOf(play: StatPlay, item: StatItem | undefined): Groups {
  if (isBroadcast(play, item)) return { broadcast: broadcastKeyOf(play, item), artists: [] };
  const songKey = item?.info?.confirmed ? item.info.songKey : null;
  if (songKey) return { song: `song:${songKey}`, artists: (item?.info?.artists ?? []).map((name): [string, string] => [`artist:${nameKey(name)}`, name]) };
  return { song: `item:${play.itemKey}`, artists: [], channel: `channel:${uploaderKeyOf(item)}` };
}

/** 목록 한 줄의 집계 값. thumb: 가장 오래 들은 재생 항목의 썸네일을 단다. inner: 방송, 믹스 줄 안에서 들은 곡 */
type Tally = { entry: StatEntry; days: Set<number>; best: number; thumb: boolean; completedPlays: number; validPlays: number; inner?: Map<string, Tally>; items?: Set<string> };

// 목록의 줄을 찾거나 만든다
function tallyOf(map: Map<string, Tally>, key: string, make: () => Omit<StatEntry, "plays" | "heardMs" | "days">, thumb = false): Tally {
  let t = map.get(key);
  if (!t) {
    t = { entry: { ...make(), plays: 0, heardMs: 0, days: 0 }, days: new Set(), best: -1, thumb, completedPlays: 0, validPlays: 0 };
    map.set(key, t);
  }
  return t;
}

/** 재생의 앨범 아트. 요청 측이 남긴 앨범 아트(재생 중 패널에 표시된 것)를 먼저 쓴다 */
const artOf = (play: StatPlay, item: StatItem | undefined) => play.request?.art ?? item?.thumbnail ?? null;

const itemEntry = (key: string, item: StatItem | undefined, play: StatPlay) => {
  const info = item?.info;
  const request = { extra: { request: play.request ?? undefined } };
  if (info?.confirmed) return () => ({ key, title: info.title ?? item?.title ?? requestNames(request.extra).title, artists: info.artists, uploader: item?.uploader ?? null, platform: item?.platform ?? null, thumbnail: artOf(play, item), confirmed: true });
  // 확인되지 않은 곡은 재생 한 줄과 같은 이름과 앨범 아트(요청 측이 준 것이 먼저)
  const shown = withShown(request, { title: item?.title ?? null, uploader: item?.uploader ?? null, thumbnail: item?.thumbnail ?? null });
  return () => ({ key, title: shown.title, artists: [], uploader: shown.uploader, platform: item?.platform ?? null, thumbnail: shown.thumbnail, confirmed: false });
};

// 정렬: 곡과 가수는 횟수, 채널과 방송은 시간이 먼저. 같으면 다른 쪽, 그다음 키(언어와 상관없이 같은 순서)
const byPlays = (a: StatEntry, b: StatEntry) => b.plays - a.plays || b.heardMs - a.heardMs || (a.key < b.key ? -1 : 1);
const byTime = (a: StatEntry, b: StatEntry) => b.heardMs - a.heardMs || b.plays - a.plays || (a.key < b.key ? -1 : 1);
const listOf = (map: Map<string, Tally>, order: (a: StatEntry, b: StatEntry) => number, more: (t: Tally) => Partial<StatEntry> = () => ({}), limit = LIST_MAX) =>
  [...map.values()]
    .map((t) => ({ ...t.entry, days: t.days.size, ...(t.items ? { itemKeys: [...t.items] } : {}), ...more(t) }))
    .sort(order)
    .slice(0, limit);

// 출처: Spotify 링크로 넣어 다른 곳에서 재생한 것과 라디오는 따로 집계한다
/**
 * 종류 분포의 키: music(곡, 커버, 파생, 사운드트랙, 믹스), broadcast(라이브, 라디오), not-music, unknown(판정 전, 모름).
 * 곡 정보의 세부 종류로 나누지 않는다. 곡과 사운드트랙은 들어온 경로(자동재생 후보의 작품 이름)에 따라 갈리고, 커버, 파생은 곡에 섞여 들어가는 것이 있다
 */
function contentKindOf(play: StatPlay, item: StatItem | undefined): string {
  if (item?.info?.kind === "mix") return "music";
  if (isBroadcast(play, item)) return "broadcast";
  const kind = item?.info?.kind;
  return kind && MUSIC_KINDS.has(kind) ? "music" : (kind ?? "unknown");
}

function sourceOf(play: StatPlay, item: StatItem | undefined): string {
  if (play.kind === "radio") return "radio";
  if (play.requestKey && /^(?:https?:\/\/open\.spotify\.com\/|spotify:)/.test(play.requestKey)) return "spotify";
  return item?.platform ?? "unknown";
}

function shareOf(map: Map<string, Share>, key: string): Share {
  let s = map.get(key);
  if (!s) {
    s = { key, heardMs: 0, plays: 0 };
    map.set(key, s);
  }
  return s;
}

// 가장 길게 이어진 날 수
function streakOf(days: Set<number>): number {
  let best = 0;
  for (const day of days) {
    if (days.has(day - 1)) continue;
    let length = 1;
    while (days.has(day + length)) length++;
    best = Math.max(best, length);
  }
  return best;
}

// 집계 중의 값
type Acc = {
  lists: Record<"songs" | "artists" | "channels" | "broadcasts" | "mine", Map<string, Tally>>;
  sources: Map<string, Share>;
  kinds: Map<string, Share>;
  genres: Map<string, Share>;
  decades: Map<string, Share>;
  /** 값이 생길 수 있는 재생과, 그중 장르와 연대가 있는 재생 각각의 청취 시간 */
  facetMs: { eligible: number; genre: number; decade: number };
  weekHours: number[];
  /** 항목별 목록 키(같은 항목을 여러 번 재생해도 이름 정규화는 한 번). 방송은 재생마다 정한다 */
  groups: Map<StatItem | string, Groups>;
  days: Set<number>;
  plays: number;
  heardMs: number;
  listenerMs: number;
  togetherMs: number;
  autoplayMs: number;
};

const newAcc = (): Acc => ({
  lists: { songs: new Map(), artists: new Map(), channels: new Map(), broadcasts: new Map(), mine: new Map() },
  sources: new Map(),
  kinds: new Map(),
  genres: new Map(),
  decades: new Map(),
  facetMs: { eligible: 0, genre: 0, decade: 0 },
  weekHours: new Array<number>(7 * 24).fill(0),
  groups: new Map(),
  days: new Set(),
  plays: 0,
  heardMs: 0,
  listenerMs: 0,
  togetherMs: 0,
  autoplayMs: 0,
});

// 재생이 들어갈 목록의 줄들
function rowsOf(acc: Acc, play: StatPlay, item: StatItem | undefined, personal: boolean): Tally[] {
  let g = isBroadcast(play, item) ? groupsOf(play, item) : acc.groups.get(item ?? play.itemKey);
  if (!g) {
    g = groupsOf(play, item);
    acc.groups.set(item ?? play.itemKey, g);
  }
  const rows: Tally[] = [];
  if (g.broadcast) rows.push(tallyOf(acc.lists.broadcasts, g.broadcast, itemEntry(g.broadcast, item, play), true));
  if (g.song) rows.push(tallyOf(acc.lists.songs, g.song, itemEntry(g.song, item, play), true));
  for (const [key, name] of g.artists) rows.push(tallyOf(acc.lists.artists, key, () => ({ key, title: name, artists: [name], uploader: null, platform: null, thumbnail: null, confirmed: true }), true));
  const channel = g.channel;
  if (channel) rows.push(tallyOf(acc.lists.channels, channel, () => ({ key: channel, title: item?.uploader ?? null, artists: [], uploader: item?.uploader ?? null, platform: item?.platform ?? null, thumbnail: null, confirmed: false }), true));
  if (personal && play.mine && g.song) rows.push(tallyOf(acc.lists.mine, g.song, itemEntry(g.song, item, play), true));
  return rows;
}

// 재생의 곡 구간: 라디오는 기록한 구간, 믹스는 들은 위치 구간과 챕터가 겹친 시간(챕터를 들은 때는 재생의 시작으로 둔다)
function segmentsOf(play: StatPlay, item: StatItem | undefined): StatSegment[] {
  if (play.segments?.length) return play.segments;
  if (item?.info?.kind !== "mix" || !item.chapters?.length) return [];
  const heard = union(play.heard);
  return item.chapters.map((c) => ({ title: c.title, at: play.startedAt, heardMs: heard.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, c.end) - Math.max(a, c.start)), 0), ...(c.key ? { key: c.key } : {}) }));
}

// 곡 구간이 들어갈 곡 줄의 키: 확인된 곡은 같은 곡 줄의 키, 아니면 받은 제목으로 만든 키
const segmentSongKey = (title: string, info: StatInfo) => (info.confirmed && info.songKey ? `song:${info.songKey}` : `seg:${nameKey(title)}`);

// 곡 구간 하나가 들어갈 줄: 곡(확인됐으면 같은 곡의 줄, 아니면 방송 이름과 함께 받은 제목 그대로), 확인된 가수, 방송 줄 안의 곡
function segmentRows(acc: Acc, title: string, info: StatInfo, item: StatItem | undefined, host: Tally | undefined): Tally[] {
  const key = segmentSongKey(title, info);
  const entry = () => (info.confirmed ? { key, title: info.title, artists: info.artists, uploader: null, platform: null, thumbnail: null, confirmed: true } : { key, title, artists: [], uploader: item?.title ?? null, platform: item?.platform ?? null, thumbnail: null, confirmed: false });
  // 곡, 가수 줄을 구간이 먼저 만들어도 뒤에 오는 일반 재생이 썸네일을 단다
  const rows = [tallyOf(acc.lists.songs, key, entry, true)];
  if (info.confirmed) for (const name of info.artists) rows.push(tallyOf(acc.lists.artists, `artist:${nameKey(name)}`, () => ({ key: `artist:${nameKey(name)}`, title: name, artists: [name], uploader: null, platform: null, thumbnail: null, confirmed: true }), true));
  if (host) rows.push(tallyOf((host.inner ??= new Map()), key, entry));
  return rows;
}

// 방송, 라디오, 믹스 안에서 들은 곡. 30초 넘게 들은 구간 하나를 한 번으로 집계하고, 기간 안에 들은 구간만 집계한다.
// 방송 이름과 같은 제목, 곡으로 읽지 못한 제목은 집계하지 않는다
function countSegments(acc: Acc, { play, item }: Seen, input: Pick<StatsInput, "segments" | "from" | "to" | "clock">, host: Tally | undefined) {
  for (const s of segmentsOf(play, item)) {
    const info = songOfSegment(s, item, input);
    if (!info) continue;
    const day = input.clock.local(s.at).day;
    for (const t of segmentRows(acc, s.title, info, item, host)) {
      t.entry.plays++;
      t.entry.heardMs += s.heardMs;
      t.days.add(day);
    }
    if (info.confirmed && info.kind === "song") countSegmentFacets(acc, info, s.heardMs);
  }
}

/** 곡 목록, 가수 목록에 집계한 곡 재생 하나. at: 들은 때, song: 곡 줄의 키, artists: 가수 줄의 키와 이름, itemKey: 그 재생의 항목, heardMs: 들은 시간, info: 곡 정보(확인된 곡만) */
type SongPlay = { at: number; song: string; artists: Array<[string, string]>; itemKey: string; heardMs: number; info: StatInfo | null };

/** 재생 하나의 곡 구간 가운데 곡 목록에 집계하는 것. 가수 목록에는 확인된 곡의 가수만 넣는다 */
function segmentPlaysOf(play: StatPlay, item: StatItem | undefined, input: Pick<StatsInput, "segments" | "from" | "to">): SongPlay[] {
  const out: SongPlay[] = [];
  for (const s of segmentsOf(play, item)) {
    const info = songOfSegment(s, item, input);
    if (info) out.push({ at: s.at, song: segmentSongKey(s.title, info), artists: info.confirmed ? info.artists.map((name): [string, string] => [`artist:${nameKey(name)}`, name]) : [], itemKey: play.itemKey, heardMs: s.heardMs, info: info.confirmed ? info : null });
  }
  return out;
}

// 곡으로 집계하는 구간의 곡 정보. 집계하지 않으면 null
function songOfSegment(s: StatSegment, item: StatItem | undefined, input: Pick<StatsInput, "segments" | "from" | "to">): StatInfo | null {
  if (s.heardMs <= COUNTED_MS || !within(s.at, input)) return null;
  if (item?.title && nameKey(s.title) === nameKey(item.title)) return null;
  const info = input.segments?.get(s.key ?? s.title);
  if (!info?.title || !SEGMENT_KINDS.has(info.kind) || (!info.confirmed && !info.artists.length)) return null;
  return info;
}

// 확인된 구간의 곡도 장르, 연대 분포에 넣는다
function countSegmentFacets(acc: Acc, info: StatInfo, heardMs: number) {
  acc.facetMs.eligible += heardMs;
  const decade = info.year ? String(Math.floor(info.year / 10) * 10) : null;
  for (const [map, value, field] of [
    [acc.genres, info.genre ?? null, "genre"],
    [acc.decades, decade, "decade"],
  ] as const) {
    if (!value) continue;
    acc.facetMs[field] += heardMs;
    const share = shareOf(map, value);
    share.plays++;
    share.heardMs += heardMs;
  }
}

/** 재생의 장르 그룹과 연대(값이 생길 수 있는 재생만 구한다. 아니면 eligible이 false) */
type Facets = { eligible: boolean; genre: string | null; decade: string | null };

function facetsOf(play: StatPlay, item: StatItem | undefined): Facets {
  const info = item?.info;
  if (!info?.confirmed || info.kind !== "song" || isBroadcast(play, item)) return { eligible: false, genre: null, decade: null };
  return { eligible: true, genre: info.genre ?? null, decade: info.year ? String(Math.floor(info.year / 10) * 10) : null };
}

/** 재생 하나와 그 항목, 그 재생이 들어간 목록의 줄, 출처, 장르와 연대(시간 행마다 다시 찾지 않게 묶어 둔다) */
type Seen = { play: StatPlay; item: StatItem | undefined; rows: Tally[]; source: string; kind: string; facets: Facets };

// 재생 하나의 횟수. 기간 안에 시작한 재생만 집계한다
function countPlay(acc: Acc, { play, rows, source, kind, facets }: Seen, personal: boolean) {
  const done = completed(play);
  const through = heardThrough(play, done);
  const valid = counted(play, personal, through);
  if (!valid) return;
  for (const t of rows) {
    t.entry.plays++;
    t.validPlays++;
    if (through) t.completedPlays++;
  }
  acc.plays++;
  shareOf(acc.sources, source).plays++;
  shareOf(acc.kinds, kind).plays++;
  if (facets.genre) shareOf(acc.genres, facets.genre).plays++;
  if (facets.decade) shareOf(acc.decades, facets.decade).plays++;
}

// 재생 시간 한 행의 시간
function countHour(acc: Acc, h: StatHour, { play, item, rows, source, kind, facets }: Seen, clock: Clock) {
  const local = clock.local(h.hour);
  acc.heardMs += h.heardMs;
  if (facets.eligible) acc.facetMs.eligible += h.heardMs;
  if (facets.genre) {
    acc.facetMs.genre += h.heardMs;
    shareOf(acc.genres, facets.genre).heardMs += h.heardMs;
  }
  if (facets.decade) {
    acc.facetMs.decade += h.heardMs;
    shareOf(acc.decades, facets.decade).heardMs += h.heardMs;
  }
  acc.listenerMs += h.listenerMs;
  acc.togetherMs += h.togetherMs;
  acc.weekHours[local.weekday * 24 + local.hour] += h.heardMs;
  acc.days.add(local.day);
  if (play.addedVia === "autoplay") acc.autoplayMs += h.heardMs;
  shareOf(acc.sources, source).heardMs += h.heardMs;
  shareOf(acc.kinds, kind).heardMs += h.heardMs;
  for (const t of rows) {
    t.entry.heardMs += h.heardMs;
    t.days.add(local.day);
    const art = artOf(play, item);
    if (t.thumb && art && h.heardMs > t.best) {
      t.best = h.heardMs;
      t.entry.thumbnail = art;
    }
  }
}

const visible = (map: Map<string, Tally>) => new Map([...map].filter(([, t]) => t.entry.plays > 0 || t.entry.heardMs > 0));
const sharesOf = (map: Map<string, Share>) => [...map.values()].filter((s) => s.heardMs > 0 || s.plays > 0).sort((a, b) => b.heardMs - a.heardMs || (a.key < b.key ? -1 : 1));

function resultOf(acc: Acc, personal: boolean, limit = LIST_MAX): Stats {
  const songs = [...visible(acc.lists.songs).values()];
  return {
    summary: { heardMs: acc.heardMs, plays: acc.plays, togetherMs: acc.togetherMs, avgListeners: personal || acc.heardMs === 0 ? null : acc.listenerMs / acc.heardMs, days: acc.days.size, longestStreak: streakOf(acc.days) },
    songs: listOf(visible(acc.lists.songs), byPlays, undefined, limit),
    artists: listOf(visible(acc.lists.artists), byPlays, undefined, limit),
    channels: listOf(visible(acc.lists.channels), byTime, undefined, limit),
    broadcasts: listOf(visible(acc.lists.broadcasts), byTime, (t) => (t.inner?.size ? { songs: listOf(t.inner, byPlays).slice(0, INNER_MAX) } : {}), limit),
    mine: listOf(visible(acc.lists.mine), byPlays, undefined, limit),
    completed: songs
      .filter((t) => t.validPlays > COMPLETED_MIN_PLAYS)
      .map((t) => ({ ...t.entry, days: t.days.size, completedPlays: t.completedPlays, rate: t.completedPlays / t.validPlays }))
      .sort((a, b) => b.rate - a.rate || byPlays(a, b))
      .slice(0, LIST_MAX),
    weekHours: acc.weekHours,
    sources: sharesOf(acc.sources),
    kinds: sharesOf(acc.kinds),
    autoplayMs: acc.autoplayMs,
    genres: coveredOf(
      sharesOf(acc.genres).sort((a, b) => Number(a.key === "other") - Number(b.key === "other")),
      acc.facetMs.genre,
      acc.facetMs.eligible,
    ),
    decades: coveredOf(
      sharesOf(acc.decades).sort((a, b) => Number(a.key) - Number(b.key)),
      acc.facetMs.decade,
      acc.facetMs.eligible,
    ),
  };
}

const coveredOf = (shares: Share[], valueMs: number, eligibleMs: number): CoveredShares | null => (eligibleMs > 0 && valueMs / eligibleMs > SHARES_MIN ? { shares, coverage: valueMs / eligibleMs, unknownMs: eligibleMs - valueMs } : null);

/** 주어진 재생에서 들은 곡 줄(방송 줄 포함)과 가수 줄의 키. 곡 구간(라디오 구간, 믹스와 앨범 통째 영상의 챕터)은 집계와 같은 기준으로 곡으로 센 것만 넣는다 */
function heardKeysOf(plays: StatPlay[], items: Map<string, StatItem>, segments: Map<string, StatInfo>): { songs: Set<string>; artists: Set<string> } {
  const songs = new Set<string>();
  const artists = new Set<string>();
  for (const play of plays) {
    const item = items.get(play.itemKey);
    const g = groupsOf(play, item);
    const own = g.song ?? g.broadcast;
    if (own) songs.add(own);
    for (const [key] of g.artists) artists.add(key);
    for (const s of segmentsOf(play, item)) {
      const info = songOfSegment(s, item, { segments, from: null });
      if (!info) continue;
      songs.add(segmentSongKey(s.title, info));
      if (info.confirmed) for (const name of info.artists) artists.add(`artist:${nameKey(name)}`);
    }
  }
  return { songs, artists };
}

// 그 시각이 기간 안이면 true
const within = (at: number, { from, to }: Pick<StatsInput, "from" | "to">) => (from === null || at >= from) && (to === undefined || to === null || at < to);

/** 재생 행과 재생 시간 행을 묶어 통계를 낸다. 기간 밖에서 시작한 재생은 시간만 집계하고, 기간 밖의 재생 시간 행과 곡 구간은 집계하지 않는다 */
function aggregate({ plays, hours, items, segments, from, to, clock, personal, keys = false, limit }: StatsInput): Stats {
  const acc = newAcc();
  const seen = new Map<string, Seen>();
  for (const play of plays) {
    const item = items.get(play.itemKey);
    const one: Seen = { play, item, rows: rowsOf(acc, play, item, personal), source: sourceOf(play, item), kind: contentKindOf(play, item), facets: facetsOf(play, item) };
    if (keys) for (const t of one.rows) (t.items ??= new Set()).add(play.itemKey);
    seen.set(play.id, one);
    if (within(play.startedAt, { from, to })) countPlay(acc, one, personal);
    countSegments(acc, one, { segments, from, to, clock }, isBroadcast(play, item) ? acc.lists.broadcasts.get(broadcastKeyOf(play, item)) : undefined);
  }
  for (const h of hours) {
    const one = seen.get(h.playId);
    if (!one || h.heardMs <= 0 || !within(h.hour, { from, to })) continue;
    countHour(acc, h, one, clock);
  }
  return resultOf(acc, personal, limit);
}

export { aggregate, heardKeysOf, completed, counted, union, groupsOf, segmentPlaysOf, uploaderKeyOf, isBroadcast, within, COMPLETE_SHARE, LIST_MAX, SHARES_MIN, INNER_MAX };
export type { Stats, StatsInput, StatPlay, StatHour, StatItem, StatInfo, StatEntry, StatSegment, SongPlay, Share, CoveredShares, Span };
