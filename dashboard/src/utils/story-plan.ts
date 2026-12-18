// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 이야기의 장면 목록. 받은 카드와 덧붙인 집계(rules/recap-extras)에서 장면을 고르고, 장면마다 색의 출처, 깔 곡, 안쪽 박자 수를 정한다.
// 카드가 있으면 장면이 있다(장면 수를 목표로 줄이지 않는다). 데이터가 모자란 장면만 내지 않는다.
// 1위 곡은 1위 곡 장면의 공개 박자 전 어느 장면에도(그림, 소리, 색) 나오지 않는다. 1위 곡이 주인공인 장면(첫 곡, 그 순간 곡이 1위 곡인 기록)과
// 1위 곡이 주인공일 수 있는 서버의 붐빈 날과 상은 가려 두지 않고 공개 뒤로 옮긴다. 저절로 넘기지 않는다

import type { Award, CardOf, Milestone, RankedEntry, RecapCard, RecapChapter, RecapEntry } from "../../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { ArtistFacts, ClipSong, MoreRow, RecapExtras, ServerFacts } from "../../../src/rules/recap-extras.ts";

type Card<K extends RecapCard["kind"]> = CardOf<K>;
export type Share = { key: string; heardMs: number; plays: number };
/** 마일스톤 하나와 그 순간 듣던 곡 */
export type Moment = Milestone & { song: ClipSong | null };
/** 성향(고르게 들은 even은 장면을 내지 않는다) */
export type Leaning = Exclude<Card<"personality">["type"], "even">;
/** 이달의 코너. longest: 가장 오래 들은 곡이 횟수 상위 셋 밖, returned: 오래전에 처음 들은 곡이 상위로 돌아옴(firstEver: 처음 들은 때) */
export type Corner = { kind: "longest"; entry: RecapEntry; place: number } | { kind: "returned"; entry: RecapEntry; firstEver: number; place: number };
/** 팩 카드 한 장. fresh: 이번 기간에 처음 만난 가수, art: 그 가수 곡의 그림(가수 사진 대신. 1위 곡의 그림은 공개 전이라 쓰지 않는다) */
export type PackCard = { place: number; entry: RecapEntry; facts: ArtistFacts | null; fresh: boolean; art: string | null };

/**
 * 장면 하나. art: 색을 뽑을 이미지(null은 tintKey의 글자 색), clip: 깔 곡의 줄 키(null은 조용히로 표지만 쓴다, undefined는 앞 장면의 곡을 잇는다. 장면이 가리키는 곡에 소리가 없어도 앞의 곡을 잇는다),
 * steps: 장면 안 박자 수(다음으로 넘기면 박자부터 넘긴다), beatClips: 박자마다 깔 곡(있으면 clip 대신, undefined는 앞 박자의 곡을 잇는다),
 * tease: 첫 박자가 무엇을 보여 줄지 먼저 말하는 예고다(결과는 그다음 박자부터, 예고 박자는 저절로 넘어간다), flow: 마지막 박자 전까지 저절로 이어 간다(뒤로 가기는 흐르는 박자를 건너뛰고, 다음은 흐름이 끝나는 박자로 바로),
 * more: 더 보기로 펼칠 순위(줄의 곡은 이 장면에서 들려줘도 되는 것만 남기고 나머지는 null), listen: 화면 목록의 줄마다 들어 볼 곡(entries 순서, 없으면 null)
 */
export type StoryScene = { art: string | null; tintKey: string; clip: string | null | undefined; steps: number; beatClips?: Array<string | null | undefined>; tease?: boolean; flow?: boolean; more?: MoreRow[]; listen?: Array<string | null> } & (
  | { kind: "cover" }
  /** 기간의 첫 곡. late: 첫 곡이 1위 곡이라 1위 공개 뒤에 나온다. decoys: 여는 예고의 되감기에 흘려보내는 그림(시상대 곡과 첫 곡은 넣지 않는다) */
  | { kind: "first"; at: number; entry: RecapEntry; late: boolean; decoys: string[] }
  /** 들은 시간(카운트업되는 분과 달력). daily: 날마다 들은 시간(ms), elapsed: 지난 날 수(진행 중인 기간은 오늘까지) */
  | { kind: "minutes"; card: Card<"total">; daily: number[]; start: number; elapsed: number; year: boolean }
  /** 넘은 기록. 박자마다 하나(일어난 차례). late: 그 순간 곡이 1위 곡이라 공개 뒤 */
  | { kind: "milestones"; items: Moment[]; late: boolean }
  | { kind: "together"; card: Card<"together"> }
  /** 같이 들을 때 직접 넣은 곡(1위 곡은 뺐다). dj: 함께 들은 시간 중 내가 넣은 곡의 비율 */
  | { kind: "mine"; entries: RecapEntry[]; dj: number | null }
  /** 서버 안의 나. 박자: 겹친 곡, 아직 안 들은 곡 */
  | { kind: "server"; server: ServerFacts }
  | { kind: "found"; found: NonNullable<RecapExtras["found"]> }
  /** 처음 들은 곡(1위 곡은 뺐다) */
  | { kind: "fresh"; entries: RecapEntry[] }
  /** songs: 장르마다 들어 볼 곡의 줄 키(shares 차례, 없거나 1위 곡이면 null) */
  | { kind: "tuner"; shares: Share[]; songs: Array<string | null> }
  /** 연대. median: 들은 곡 발매 연도의 중간값, before: 지난 기간의 것 */
  /** songs: 연대마다 들어 볼 곡의 줄 키(shares 차례) */
  | { kind: "era"; shares: Share[]; songs: Array<string | null>; median: number | null; before: number | null }
  /** 켜 둔 방송(라디오, 라이브) */
  | { kind: "airwaves"; entries: RecapEntry[] }
  /** 곡 정보 없는 영상을 올린 채널 */
  | { kind: "channels"; entries: RecapEntry[] }
  /** 한 번만 들은 곡(1위 곡은 들 수 없다). count: 그런 곡 수 */
  | { kind: "once"; count: number; entries: RecapEntry[] }
  /** 새로 만난 가수 */
  | { kind: "met"; entries: RecapEntry[] }
  /** 듣는 성향과 그 재료. type even: 두드러진 쪽이 없다, metrics: 있는 재료만 */
  | { kind: "place"; type: Leaning | "even"; metrics: Partial<Record<Leaning, number>> }
  /** 멀어진 가수. rank: 지난 기간 순위 */
  | { kind: "faded"; entries: Array<{ title: string; rank: number }> }
  | { kind: "corner"; corner: Corner }
  /** 가수 카드 팩. 박자: 닫힘, 5위부터 1위. heard: 기간에 들은 가수 수 */
  | { kind: "pack"; cards: PackCard[]; heard: number; share: number }
  /** 가수 팩을 다 넘긴 뒤 다섯 명을 한 장에 모은 상위 가수(1위부터). share: 1위 가수가 들은 시간에서 차지한 몫 */
  | { kind: "roster"; cards: PackCard[]; share: number }
  /** 매달 1위 가수(연 리캡). top: 한 해 1위 가수 이름 */
  | { kind: "months"; months: Card<"artistMonths">["months"]; top: string | null; wins: number; overall: string | null }
  /** 가수에서 곡으로 넘어가는 장. count: 기간에 들은 서로 다른 곡 수, share: 상위 세 곡이 재생에서 차지한 몫, arts: 들은 곡의 그림(1위 곡, 2위, 3위 곡은 뺐다) */
  | { kind: "lineup"; count: number; share: number | null; arts: string[] }
  /** 3위, 2위. 기록이 적은 기간은 한 장에 둘(places가 둘) */
  /** decoys: 찾기의 미끼 그림(시상대 곡은 넣지 않는다) */
  | { kind: "rank"; places: number[]; entries: RecapEntry[]; above: RecapEntry | null; decoys: string[] }
  /** 1위 곡. 박자: 경쟁(곡이 하나뿐이면 예고), 공개. 저절로 이어진다. race: 1위부터 셋, days: 날마다 1위 곡 횟수 */
  | { kind: "top1"; card: Card<"topSong">; race: RecapEntry[]; days: number[]; decoys: string[]; start: number; elapsed: number }
  | { kind: "busiest"; card: Card<"busiest"> }
  | { kind: "award"; award: Award }
  /** 숨은 주인공(상)을 다 본 뒤 그 곡들을 한 장에 모은 것(둘 이상일 때) */
  | { kind: "trophies"; awards: Award[] }
  /** 상위 곡의 순위표(1위 공개 뒤). marks: 줄마다 순위표 표기 */
  | { kind: "mixtape"; entries: RankedEntry[]; marks: ChartMark[] }
  | { kind: "summary"; card: Card<"summary"> }
);
export type SceneKind = StoryScene["kind"];

/** 순위표 한 줄의 표기. 숫자: 지난 순위표 안에서 오른 칸 수(내려가면 음수, 0은 그대로), null: 지난 순위표에 없었거나 모른다 */
export type ChartMark = number | null;
/** 순위표의 줄 수(리캡 순위 카드의 줄 수와 같다) */
const CHART_ROWS = 5;
const chartMarks = (entries: RankedEntry[]): ChartMark[] => entries.map((e, i) => (typeof e.move === "number" && i + 1 + e.move <= CHART_ROWS ? e.move : null));

/** 팩에 넣는 가수 수 */
export const PACK_SIZE = 5;
/** 기록이 적은 기간: 들은 날이 이만큼 이하면 3위와 2위를 한 장으로 */
const THIN_DAYS = 7;
/** 돌아온 곡: 처음 들은 때가 기간 시작보다 이만큼(일) 앞 */
const RETURNED_DAYS = 90;
const DAY = 86_400_000;

const find = <K extends RecapCard["kind"]>(cards: RecapCard[], kind: K) => cards.find((c) => c.kind === kind) as Card<K> | undefined;
const entriesOf = (card: RecapCard | undefined): RecapEntry[] => (card && "entries" in card ? (card.entries as RecapEntry[]) : []);

/** 장면 한 박자의 글(문구는 언어 폴더의 recap-story). roll: 큰 글 아래에서 숫자가 굴러가다 멈추는 줄(예고의 날짜) */
export type Copy = { tab?: string; head: string; count?: { to: number; unit: string }; lines: string[]; joke?: string; roll?: string };
/**
 * index: 변주를 돌리는 기간 번호, ongoing: 아직 끝나지 않은 기간, start: 기간 시작(ms), recordedBefore: 기록이 기간 시작 전부터 있다(더한 집계가 없어 모르면 null),
 * byTime: 들은 시간 차례의 상위 곡, fresh: 처음 들은 곡의 키, genre: 장르 키의 이름
 */
export type CopyContext = { period: RecapPeriod; name: string; guild: boolean; index: number; ongoing: boolean; start: number; recordedBefore: boolean | null; byTime: RecapEntry[]; fresh: ReadonlySet<string>; genre: (key: string) => string };

/**
 * 장면을 고르는 재료. index: 변주를 돌리는 기간 번호, playable: 소리가 있는 줄 키, songOf: 그 키의 소리에 해당하는 곡(없으면 null. 가수 줄의 소리가 시상대 곡일 수 있다),
 * guild: 서버 리캡, range: 기간 [시작, 끝), now: 지금(진행 중인 기간의 지난 날)
 */
export type PlanInput = { index: number; playable: ReadonlySet<string>; songOf: (key: string) => string | null; guild: boolean; range: [number, number]; now: number };

// 장면 고르기가 같이 쓰는 재료. others: 1위 곡 밖의 곡 줄(앞의 둘이 2위, 3위), podiumSongs: 2위, 3위 곡의 소리
type Base = {
  input: PlanInput;
  extras: RecapExtras | null;
  cards: RecapCard[];
  top: Card<"topSong"> | undefined;
  topKey: string | null;
  topThumb: string | null;
  topSong: string | null;
  songs: RecapEntry[];
  others: RecapEntry[];
  podiumSongs: Set<string>;
  daily: RecapExtras["daily"] | null;
  elapsed: number;
  year: boolean;
};

function baseOf(chapters: RecapChapter[], extras: RecapExtras | null, input: PlanInput): Base {
  const { songOf, range, now } = input;
  const cards = chapters.flatMap((c) => c.cards);
  const top = find(cards, "topSong");
  const topKey = top?.entry.key ?? null;
  const songs = entriesOf(find(cards, "songs"));
  const others = songs.filter((e) => e.key !== topKey);
  const podiumSongs = new Set(others.slice(0, 2).flatMap((e) => songOf(e.key) ?? []));
  const daily = extras?.daily ?? null;
  const elapsed = Math.max(1, Math.min(daily?.heardMs.length ?? 1, Math.ceil((Math.min(now, range[1]) - range[0]) / DAY)));
  return { input, extras, cards, top, topKey, topThumb: top?.entry.thumbnail ?? null, topSong: songOf(topKey ?? ""), songs, others, podiumSongs, daily, elapsed, year: (range[1] - range[0]) / DAY > 120 };
}

type Keys = Array<string | null | undefined>;
type Key = string | null | undefined;

// 장면마다 깔 곡과 그림을 고르는 도구. 1위 곡은 공개 전 장면에 나오지 않고, 2위, 3위 곡은 그 장면 전에 들리지 않는다
function toolsOf(b: Base) {
  const { input, top, topKey, topSong, songs, others, podiumSongs, extras } = b;
  const { playable, songOf } = input;
  const [second, third] = others;
  const more = (key: Key) => (key ? (extras?.more.artists.find((r) => r.key === key)?.song ?? null) : null);
  const notTop = (e: RecapEntry) => e.key !== topKey && !(e.keys.length && top?.entry.keys.some((k) => e.keys.includes(k)));
  // 가수의 그림은 그 가수 곡의 그림(오래 들은 곡부터). 가수 장면은 순위 공개 뒤라 시상대 곡의 그림도 쓴다
  const artistArt = (e: RecapEntry): string | null => {
    const f = extras?.artists[e.key];
    const theirs = songs.filter((x) => e.title && x.artists.includes(e.title)).map((x) => x.thumbnail);
    return [f?.top?.thumbnail, ...(f?.arts ?? []), e.thumbnail, ...theirs].find((a): a is string => Boolean(a)) ?? null;
  };
  const can = (...keys: Keys) => keys.find((k): k is string => Boolean(k && playable.has(k) && k !== topKey && (topSong === null || songOf(k) !== topSong)));
  // 장면이 가리키는 곡, 가수의 소리가 없으면 조용히 둔다(앞 곡을 이으면 화면의 이름과 들리는 곡이 어긋난다)
  const own = (...keys: Keys) => can(...keys) ?? null;
  // 1위 곡 공개 뒤의 장면(1위 곡을 가려 두지 않는다)
  const ownTop = (key: Key) => (key && playable.has(key) ? key : null);
  // 시상대 장면 전에 들려줄 수 있는 곡: 1위 곡도, 3위, 2위 곡도 아니다(그 장면에서 처음 들리게)
  const pre = (key: Key) => {
    const k = own(key);
    return k && k !== second?.key && k !== third?.key && !podiumSongs.has(songOf(k) ?? "") ? k : null;
  };
  return {
    notTop,
    artistArt,
    can,
    own,
    ownTop,
    pre,
    // 장면, 박자에 깔 곡: 구간이 없으면 조용히 두지 않고 앞의 곡을 잇는다
    keep: (...keys: Keys) => own(...keys) ?? undefined,
    keepTop: (key: Key) => ownTop(key) ?? undefined,
    // 순위 공개 뒤의 가수 장면에 깔 그 가수의 곡: 가수 줄의 소리(다른 줄이 쓰지 않은 곡), 더 보기 줄의 곡, 가장 오래 들은 곡 순서.
    // 가수 줄의 소리는 1위 곡을 받지 못하므로(공개 전 장면을 위한 서버 규칙), 1위 곡뿐인 가수는 가장 오래 들은 곡에서 찾는다
    artistSong: (key: Key) => ownTop(key) ?? ownTop(more(key)) ?? ownTop(key ? extras?.artists[key]?.top?.key : null) ?? undefined,
    // 곡이 주제가 아닌 공개 전 장면(장르, 연대)에 깔 곡: 시상대 곡이면 앞 곡을 잇는다
    keepPre: (key: Key) => pre(key) ?? undefined,
    // 더 보기 줄의 곡 중 이 장면에서 들려줘도 되는 것만 남긴다. 못 들려주는 곡의 그림도 함께 뺀다(곡 그림이 가수, 채널의 그림이다)
    moreOf: (rows: MoreRow[] | undefined, ok: (key: string | null) => string | null, art = false): MoreRow[] => (rows ?? []).map((r) => ({ ...r, song: ok(r.song), thumbnail: art && !ok(r.song) ? null : r.thumbnail })),
    // 장르 분포를 더 보기 줄로(줄의 곡과 그림은 대표 곡)
    shareRows: (shares: Share[], reps: Record<string, ClipSong> | undefined): MoreRow[] =>
      shares.map((x) => {
        const song = pre(reps?.[x.key]?.key);
        return { key: x.key, title: x.key, sub: null, thumbnail: song ? (reps?.[x.key]?.thumbnail ?? null) : null, plays: x.plays, heardMs: x.heardMs, song };
      }),
    songOfRow: (rows: MoreRow[] | undefined, key: string) => rows?.find((r) => r.key === key)?.song ?? null,
  };
}
type Plan = Base & ReturnType<typeof toolsOf>;

/** 장 목록과 덧붙인 집계를 장면으로 */
export function storyScenes(chapters: RecapChapter[], extras: RecapExtras | null, input: PlanInput): StoryScene[] {
  const base = baseOf(chapters, extras, input);
  const p: Plan = { ...base, ...toolsOf(base) };
  const out: StoryScene[] = [{ kind: "cover", art: null, tintKey: "cover", clip: null, steps: 1 }];
  const late: StoryScene[] = [];
  openingScenes(p, out, late);
  tasteScenes(p, out);
  findScenes(p, out);
  rankScenes(p, out);
  out.push(...late);
  awardScenes(p, out);
  artistScenes(p, out);
  socialScenes(p, out);
  const summary = find(p.cards, "summary");
  if (summary) out.push({ kind: "summary", card: summary, art: p.topThumb, tintKey: "summary", clip: undefined, steps: 1 });
  poolClips(out, extras?.wall ?? [], input.index, (key) => Boolean(p.can(key)), [p.others[0]?.key, p.others[1]?.key]);
  return out;
}

// 여는 장: 첫 곡, 들은 시간, 넘은 기록. 1위 곡이 주인공인 것은 late(1위 공개 뒤)로
function openingScenes(p: Plan, out: StoryScene[], late: StoryScene[]): void {
  const { cards, topKey, topSong, daily, input } = p;
  const total = find(cards, "total");
  if (total?.first) {
    const entry = total.first.entry;
    const isLate = entry.key === topKey || (topSong !== null && input.songOf(entry.key) === topSong);
    // 이야기의 첫 장면이면 날짜가 굴러가 첫 재생 때에 멈추는 예고를 앞에 두고, 곡은 공개와 함께 울린다
    const scene: StoryScene = isLate
      ? { kind: "first", at: total.first.at, entry, late: true, decoys: [], art: entry.thumbnail, tintKey: entry.key, clip: p.keepTop(entry.key), steps: 1 }
      : // 곡은 예고부터 깐다(스테이지가 공개 전까지 먹먹하게 붙잡는다)
        { kind: "first", at: total.first.at, entry, late: false, decoys: [], art: entry.thumbnail, tintKey: entry.key, clip: p.keep(entry.key), steps: 2, tease: true, flow: true };
    (isLate ? late : out).push(scene);
  }
  if (total) out.push({ kind: "minutes", card: total, daily: daily?.heardMs ?? [], start: daily?.start ?? Math.floor(input.range[0] / DAY), elapsed: p.elapsed, year: p.year, art: null, tintKey: `minutes:${input.index}`, clip: undefined, steps: 2, tease: true, flow: true });
  milestoneScenes(p, out, late);
}

function milestoneScenes(p: Plan, out: StoryScene[], late: StoryScene[]): void {
  const { top, topKey, topThumb, extras } = p;
  const milestones = find(p.cards, "milestones");
  if (!milestones?.items.length) return;
  const items = [...milestones.items].sort((a, b) => a.at - b.at).map((m) => ({ ...m, ...(extras?.moments[`${m.what}:${m.value}`] ?? { song: null, top: false }) }));
  const topSong: ClipSong | null = top ? { key: top.entry.key, title: top.entry.title, artist: top.entry.artists[0] ?? top.entry.uploader, thumbnail: top.entry.thumbnail } : null;
  const now = items.filter((m) => !m.top).map(({ top: _top, ...m }) => m);
  const after = items.filter((m) => m.top).map(({ top: _top, ...m }) => ({ ...m, song: m.song ?? topSong }));
  const lead = now.find((m) => m.song)?.song ?? null;
  // 기록마다 그 순간 듣던 곡을 깐다
  if (now.length) out.push({ kind: "milestones", items: now, late: false, art: lead?.thumbnail ?? null, tintKey: lead?.key ?? "milestones", clip: undefined, steps: now.length + 1, tease: true, beatClips: [undefined, ...now.map((m) => p.keep(m.song?.key))] });
  if (after.length) late.push({ kind: "milestones", items: after, late: true, art: topThumb, tintKey: topKey ?? "milestones", clip: p.keepTop(topKey), steps: after.length + 1, tease: true });
}

// 함께, 붐빈 날, 서버, 봇. 순위 공개 뒤라 1위 곡도 그대로 튼다
function socialScenes(p: Plan, out: StoryScene[]): void {
  const { cards, input } = p;
  const together = find(cards, "together");
  if (together) out.push({ kind: "together", card: together, art: null, tintKey: `together:${input.index}`, clip: undefined, steps: 2, tease: true, flow: true });
  const busiest = find(cards, "busiest");
  if (busiest) out.push(busiestScene(p, busiest));
  if (input.guild) return;
  const mine = entriesOf(find(cards, "mine"));
  if (mine.length >= 3) out.push(mineScene(p, mine));
  meScenes(p, out);
}

function busiestScene(p: Plan, card: Card<"busiest">): StoryScene {
  const song = card.song;
  return { kind: "busiest", card, art: song?.thumbnail ?? null, tintKey: song?.key ?? "busiest", clip: p.keepTop(song?.key), steps: 1 };
}

function mineScene(p: Plan, mine: RecapEntry[]): StoryScene {
  const first = mine[0];
  return { kind: "mine", entries: mine, dj: find(p.cards, "personality")?.metrics.dj ?? null, art: first?.thumbnail ?? null, tintKey: first?.key ?? "mine", clip: p.keepTop(first?.key), steps: 1, listen: mine.map((e) => p.ownTop(e.key)) };
}

// 내 리캡만: 서버 안의 나, 자동재생이 찾아 준 곡
function meScenes(p: Plan, out: StoryScene[]): void {
  const { extras } = p;
  const server = extras?.server;
  if (server && (server.missed.length || server.overlap)) {
    const missed = server.missed[0];
    out.push({ kind: "server", server, art: missed?.thumbnail ?? null, tintKey: missed?.key ?? "server", clip: p.keepTop(missed?.key), steps: server.missed.length ? 2 : 1 });
  }
  const found = extras?.found;
  if (found) out.push({ kind: "found", found, art: found.thumbnail, tintKey: found.key, clip: p.keepTop(found.key), steps: 1 });
}

// 취향: 장르, 연대, 방송, 채널, 성향(서버는 방송, 채널부터)
function tasteScenes(p: Plan, out: StoryScene[]): void {
  const make: Record<string, () => StoryScene | null> = {
    tuner: () => tunerScene(p),
    era: () => eraScene(p),
    air: () => listScene(p, "airwaves"),
    channels: () => listScene(p, "channels"),
    place: () => placeScene(p),
  };
  const order = p.input.guild ? ["air", "channels", "era", "tuner", "place"] : ["tuner", "era", "air", "channels", "place"];
  for (const name of order) {
    const scene = make[name]!();
    if (scene) out.push(scene);
  }
}

// 곡 발견: 처음 들은 곡, 한 번만 들은 곡, 코너
function findScenes(p: Plan, out: StoryScene[]): void {
  for (const scene of [freshScene(p), onceScene(p)]) if (scene) out.push(scene);
  cornerScenes(p, out);
}

function freshScene(p: Plan): StoryScene | null {
  const fresh = entriesOf(find(p.cards, "newSongs")).filter(p.notTop);
  return fresh.length >= 2 ? { kind: "fresh", entries: fresh, art: fresh[0]?.thumbnail ?? null, tintKey: fresh[0]?.key ?? "fresh", clip: p.keep(fresh[0]?.key), steps: 1 } : null;
}

function tunerScene(p: Plan): StoryScene | null {
  const all = (find(p.cards, "genres")?.shares.shares ?? []).filter((s) => s.key !== "unknown");
  const shares = all.filter((s) => s.key !== "other").slice(0, 5);
  if (shares.length < 2) return null;
  const reps = p.extras?.genreSongs;
  const lead = reps?.[shares[0]!.key];
  return { kind: "tuner", shares, songs: shares.map((x) => p.pre(reps?.[x.key]?.key)), art: null, tintKey: `tuner:${shares[0]!.key}`, clip: p.keepPre(lead?.key), steps: 2, tease: true, flow: true, more: p.shareRows(all, reps) };
}

function eraScene(p: Plan): StoryScene | null {
  const shares = find(p.cards, "decades")?.shares.shares ?? [];
  if (shares.length < 2) return null;
  const { extras } = p;
  const median = extras?.era.median ?? null;
  const lead = median !== null ? extras?.decadeSongs[String(Math.floor(median / 10) * 10)] : undefined;
  return { kind: "era", shares, songs: shares.map((x) => p.pre(extras?.decadeSongs[x.key]?.key)), median, before: extras?.era.before ?? null, art: null, tintKey: `era:${median ?? ""}`, clip: p.keepPre(lead?.key), steps: 2, tease: true, flow: true };
}

// 켜 둔 방송(하나부터), 곡 정보 없는 영상을 올린 채널(둘부터). 줄마다 들어 볼 곡은 그 방송, 채널에서 가장 많이 들은 곡
function listScene(p: Plan, kind: "airwaves" | "channels"): StoryScene | null {
  const air = kind === "airwaves";
  const entries = entriesOf(find(p.cards, air ? "broadcasts" : "channels"));
  const rows = air ? p.extras?.more.broadcasts : p.extras?.more.channels;
  if (entries.length < (air ? 1 : 2)) return null;
  const listen = entries.map((e) => p.pre(p.songOfRow(rows, e.key)));
  return air ? { kind, entries, art: entries[0]?.thumbnail ?? null, tintKey: entries[0]?.key ?? "airwaves", clip: undefined, steps: 1, more: p.moreOf(rows, p.pre), listen } : { kind, entries, art: null, tintKey: `channels:${entries[0]?.key ?? ""}`, clip: undefined, steps: 1, more: p.moreOf(rows, p.pre, true), listen };
}

function onceScene(p: Plan): StoryScene | null {
  const onlyOnce = find(p.cards, "onlyOnce");
  if (!onlyOnce || onlyOnce.count < 3) return null;
  const entries = onlyOnce.entries.filter(p.notTop);
  return { kind: "once", count: onlyOnce.count, entries, art: null, tintKey: `once:${p.input.index}`, clip: p.keep(...entries.map((e) => e.key)), steps: 1, listen: entries.map((e) => p.pre(e.key)) };
}

function placeScene(p: Plan): StoryScene | null {
  // 두드러진 쪽이 없어도(even) 장면을 만든다. 고르게 듣는 것도 그달의 성향이다
  const personality = find(p.cards, "personality");
  if (!personality) return null;
  const metrics = Object.fromEntries(Object.entries(personality.metrics).filter(([, v]) => typeof v === "number")) as Partial<Record<Leaning, number>>;
  return Object.keys(metrics).length >= 3 ? { kind: "place", type: personality.type, metrics, art: null, tintKey: `place:${personality.type}`, clip: undefined, steps: 2, tease: true, flow: true } : null;
}

function fadedScene(p: Plan): StoryScene | null {
  const faded = find(p.cards, "faded");
  return faded?.entries.length ? { kind: "faded", entries: faded.entries, art: null, tintKey: `faded:${faded.entries[0]?.title ?? ""}`, clip: undefined, steps: 1 } : null;
}

// 코너(가장 오래 들은 곡, 다시 돌아온 곡): 서는 후보 가운데 기간 번호로 둘까지(상위 셋은 순위 장면이 맡으니 넷째부터)
function cornerScenes(p: Plan, out: StoryScene[]): void {
  const { songs, others, topKey, input } = p;
  const thin = (find(p.cards, "total")?.days ?? 0) <= THIN_DAYS;
  const corners: Corner[] = [];
  const longest = [...songs].sort((a, b) => b.heardMs - a.heardMs)[0];
  const placeOf = (e: RecapEntry) => songs.findIndex((s) => s.key === e.key) + 1;
  if (longest && longest.key !== topKey && placeOf(longest) > 3) corners.push({ kind: "longest", entry: longest, place: placeOf(longest) });
  const returned = others.find((e) => {
    const first = p.extras?.entries[e.key]?.firstEver;
    return first !== undefined && first !== null && first < input.range[0] - RETURNED_DAYS * DAY && placeOf(e) > 3;
  });
  if (returned) corners.push({ kind: "returned", entry: returned, firstEver: p.extras!.entries[returned.key]!.firstEver!, place: placeOf(returned) });
  const take = thin ? 1 : 2;
  for (let i = 0; i < Math.min(take, corners.length); i++) {
    const corner = corners[(input.index + i) % corners.length] as Corner;
    out.push({ kind: "corner", corner, art: corner.entry.thumbnail, tintKey: corner.entry.key, clip: p.keep(corner.entry.key), steps: 1 });
  }
}

// 가수: 새 가수, 팩, 상위 가수, 매달 1위(연), 멀어진 가수. 숨은 주인공 뒤라 시상대 곡도 그대로 튼다
function artistScenes(p: Plan, out: StoryScene[]): void {
  const { cards, extras, input } = p;
  const met = entriesOf(find(cards, "newArtists")).map((e) => ({ ...e, thumbnail: p.artistArt(e) }));
  if (met.length) out.push({ kind: "met", entries: met, art: null, tintKey: `met:${met[0]?.key ?? ""}`, clip: p.keepTop(met[0]?.key), steps: 1, listen: met.map((e) => p.ownTop(p.extras?.artists[e.key]?.top?.key)) });
  const topArtist = find(cards, "topArtist");
  const artists = entriesOf(find(cards, "artists")).slice(0, PACK_SIZE);
  const metKeys = new Set(met.map((e) => e.key));
  if (topArtist && artists.length >= PACK_SIZE) {
    const packCards = artists.map((e, i) => ({ place: i + 1, entry: e, facts: extras?.artists[e.key] ?? null, fresh: metKeys.has(e.key), art: p.artistArt(e) })).reverse();
    // 닫힌 팩은 앞 곡을 잇고, 카드마다 그 가수의 곡을 깐다(없으면 앞 카드의 곡을 잇는다)
    const beat = (c: PackCard) => p.artistSong(c.entry.key);
    out.push({ kind: "pack", cards: packCards, heard: extras?.counts.artists ?? artists.length, share: topArtist.share, art: null, tintKey: `pack:${input.index}`, clip: undefined, steps: packCards.length + 1, beatClips: [undefined, ...packCards.map(beat)] });
    // 다 넘긴 뒤 한 장에 모은다. 곡은 1위 가수 카드의 곡을 잇는다. 더 보기(긴 가수 순위)는 이 장이 맡는다
    const ranked = [...packCards].reverse();
    out.push({ kind: "roster", cards: ranked, share: topArtist.share, art: null, tintKey: `roster:${input.index}`, clip: undefined, steps: 1, more: p.moreOf(extras?.more.artists, p.ownTop, true), listen: ranked.map((c) => beat(c) ?? null) });
  }
  monthsScene(p, out, artists);
  const faded = fadedScene(p);
  if (faded) out.push(faded);
}

function monthsScene(p: Plan, out: StoryScene[], artists: RecapEntry[]): void {
  const { cards } = p;
  const topArtist = find(cards, "topArtist");
  const months = find(cards, "artistMonths");
  if (!months) return;
  // 주인공은 가장 많은 달을 차지한 가수(같으면 먼저 차지한 쪽). 한 해 전체 1위 가수와 다를 수 있다
  const wins = new Map<string, number>();
  for (const m of months.months) if (m.artist) wins.set(m.artist, (wins.get(m.artist) ?? 0) + 1);
  const [top, most] = [...wins].reduce<[string | null, number]>((a, b) => (b[1] > a[1] ? b : a), [null, 0]);
  const lead = artists.find((e) => e.title === top) ?? entriesOf(find(cards, "artists")).find((e) => e.title === top);
  out.push({ kind: "months", months: months.months, top, wins: most, overall: topArtist?.entry.title ?? null, art: null, tintKey: "months", clip: p.artistSong(lead?.key), steps: 1 });
}

// 라인업 벽과 찾기의 미끼: 시상대 곡과 그 그림, 같은 제목의 다른 영상은 빼서 1위, 다음 순위가 미리 보이지 않는다
function wallArts(p: Plan): string[] {
  const [second, third] = p.others;
  const entry = p.top?.entry;
  const podium = new Set([entry?.key, second?.key, third?.key]);
  const shown = new Set([entry?.thumbnail, second?.thumbnail, third?.thumbnail]);
  const titled = new Set([entry?.title, second?.title, third?.title].flatMap((x) => (x ? [x.toLowerCase()] : [])));
  return [...new Set((p.extras?.wall ?? []).filter((w) => !podium.has(w.key) && w.thumbnail && !shown.has(w.thumbnail) && !titled.has((w.title ?? "").toLowerCase())).map((w) => w.thumbnail as string))].slice(0, 15);
}

// 순위: 곡 수를 세는 문턱, 3위, 2위, 1위, 순위표
function rankScenes(p: Plan, out: StoryScene[]): void {
  const arts = wallArts(p);
  openingDecoys(p, out, arts);
  lineupScene(p, out, arts);
  const { top, others, input } = p;
  const total = find(p.cards, "total");
  if (!top) return;
  podiumScenes(p, out, arts, (total?.days ?? 0) <= THIN_DAYS);
  const race = [top.entry, ...others.slice(0, 2)];
  const daily = p.daily;
  out.push({ kind: "top1", card: top, race, days: p.extras?.daily.topPlays ?? [], decoys: arts, start: daily?.start ?? Math.floor(input.range[0] / DAY), elapsed: p.elapsed, art: top.entry.thumbnail, tintKey: top.entry.key, clip: undefined, steps: 2, flow: true, beatClips: [undefined, p.keepTop(top.entry.key)] });
  // 1위 공개 바로 뒤에 상위 곡을 돌아본다. 1위 곡을 이어서 깐다
  const ranked = (find(p.cards, "songs")?.entries ?? []) as RankedEntry[];
  if (ranked.length >= 3) out.push({ kind: "mixtape", entries: ranked, marks: chartMarks(ranked), art: top.entry.thumbnail, tintKey: top.entry.key, clip: p.keepTop(top.entry.key), steps: 1, more: p.moreOf(p.extras?.more.songs, p.ownTop), listen: ranked.map((e) => p.ownTop(e.key)) });
}

// 여는 첫 곡의 미끼는 그림 벽의 그림에서 첫 곡을 뺀다(되감기가 서기 전에 보이면 공개가 김빠진다)
function openingDecoys(p: Plan, out: StoryScene[], arts: string[]): void {
  const opening = out.find((s): s is Extract<StoryScene, { kind: "first" }> => s.kind === "first");
  if (!opening) return;
  const { entry } = opening;
  const title = (entry.title ?? "").toLowerCase();
  opening.decoys = [...new Set((p.extras?.wall ?? []).filter((w) => w.thumbnail && arts.includes(w.thumbnail) && w.key !== entry.key && w.thumbnail !== entry.thumbnail && (w.title ?? "").toLowerCase() !== title).map((w) => w.thumbnail as string))];
}

// 순위로 들어가는 문턱. share: 상위 세 곡이 재생에서 차지한 몫
function lineupScene(p: Plan, out: StoryScene[], arts: string[]): void {
  const { top, songs, input } = p;
  const [second, third] = p.others;
  if (!top || !second || !third) return;
  const plays = find(p.cards, "total")?.plays ?? 0;
  const share = plays ? (top.entry.plays + second.plays + third.plays) / plays : null;
  out.push({ kind: "lineup", count: p.extras?.counts.songs ?? songs.length, share, arts, art: null, tintKey: `lineup:${input.index}`, clip: undefined, steps: 1 });
}

// 3위, 2위. 기록이 적은 기간(thin)은 한 장에 둘
function podiumScenes(p: Plan, out: StoryScene[], arts: string[], thin: boolean): void {
  const [second, third] = p.others;
  const above = p.top!.entry;
  if (third && second && thin) {
    out.push({ kind: "rank", places: [3, 2], entries: [third, second], above, decoys: [], art: second.thumbnail ?? third.thumbnail, tintKey: second.key, clip: p.keep(second.key, third.key), steps: 1, listen: [third.key, second.key].map((k) => p.own(k)) });
    return;
  }
  if (third && second) out.push({ kind: "rank", places: [3], entries: [third], above: second, decoys: arts, art: third.thumbnail, tintKey: third.key, clip: p.keep(third.key), steps: 1 });
  if (second) out.push({ kind: "rank", places: [2], entries: [second], above, decoys: arts, art: second.thumbnail, tintKey: second.key, clip: p.keep(second.key), steps: 1 });
}

// 상위 곡 뒤의 숨은 주인공
function awardScenes(p: Plan, out: StoryScene[]): void {
  // 둘 이상이면 곡들을 모은 장을 잇는다(하나면 그 장이 곧 모은 것이다)
  const awards = find(p.cards, "awards")?.awards ?? [];
  for (const award of awards) out.push({ kind: "award", award, art: award.entry.thumbnail, tintKey: award.entry.key, clip: p.keepTop(award.entry.key), steps: 1 });
  if (awards.length >= 2) out.push({ kind: "trophies", awards, art: null, tintKey: `trophies:${p.input.index}`, clip: undefined, steps: 1, listen: awards.map((a) => p.ownTop(a.entry.key)) });
}

/** 곡을 가리키지 않는 장면(그 장면에 깔 곡이 따로 없는 것) */
const LOOSE = new Set<SceneKind>(["minutes", "together", "airwaves", "channels", "place", "faded", "lineup"]);

/**
 * 곡을 가리키지 않는 장면, 닫힌 팩, 이을 곡이 아직 없는 장면에는 그 기간에 들은 곡을 하나씩 깐다. 기간 번호로 출발점을 정해 같은 리캡은 늘 같은 곡이다.
 * 다른 장면이 주인공으로 쓰는 곡과 3위, 2위 곡은 아껴 두고(그 장면에서 처음 들리게), 한 이야기 안에서 같은 곡을 두 번 고르지 않는다. 남은 곡이 모자라면 처음부터 다시 돈다
 */
function poolClips(scenes: StoryScene[], wall: ClipSong[], index: number, ok: (key: string) => boolean, saved: Array<string | undefined>): void {
  const featured = new Set<string>(saved.filter((k): k is string => Boolean(k)));
  for (const s of scenes) for (const k of [s.clip, ...(s.beatClips ?? [])]) if (k) featured.add(k);
  const fresh = wall.filter((w) => ok(w.key) && !featured.has(w.key));
  const pool = fresh.length ? fresh : wall.filter((w) => ok(w.key));
  if (!pool.length) return;
  let at = index % pool.length;
  const take = () => (pool[at++ % pool.length] as ClipSong).key;
  let heard = false;
  for (const s of scenes) {
    if (s.kind === "cover") continue;
    fillClip(s, heard, take);
    heard ||= [s.clip, ...(s.beatClips ?? [])].some(Boolean);
  }
}

// 장면 하나에 곡 하나를 깐다. 앞에서 깐 곡이 아직 없는 장면(첫 곡의 소리가 없는 여는 장면 등)도 이을 곡이 없어 조용해지니 하나를 깐다
function fillClip(s: StoryScene, heard: boolean, take: () => string): void {
  if (LOOSE.has(s.kind) && s.clip === undefined) s.clip = take();
  else if (s.kind === "pack" && s.beatClips && s.beatClips[0] === undefined) s.beatClips[0] = take();
  else if (!heard && (s.beatClips ? s.beatClips[0] : s.clip) === undefined) {
    if (s.beatClips) s.beatClips[0] = take();
    else s.clip = take();
  }
}

/** 박자마다 깔 곡의 줄 키(장면 차례, 박자 차례). 앞 박자의 곡을 잇는 값(undefined)을 채운다 */
export function beatClips(scenes: StoryScene[]): Array<Array<string | null>> {
  let last: string | null = null;
  return scenes.map((s) =>
    Array.from({ length: s.steps }, (_, k) => {
      const want = s.beatClips ? s.beatClips[k] : k === 0 ? s.clip : undefined;
      if (want !== undefined) last = want;
      return last;
    }),
  );
}

/** 변주를 돌리는 기간 번호: 이웃한 기간이 1씩 다르다. 주인 몫을 더해 같은 기간의 다른 사람, 서버는 출발점이 갈린다 */
export function periodIndex(p: { kind: "month"; y: number; m: number } | { kind: "quarter"; y: number; q: number } | { kind: "year"; y: number }, owner: string): number {
  let h = 7;
  for (let i = 0; i < owner.length; i++) h = (h * 31 + owner.charCodeAt(i)) >>> 0;
  // 분기, 연은 1, 2를 더해 같은 날 열리는 달, 분기, 연이 겹치지 않게
  const base = p.kind === "month" ? p.y * 12 + p.m : p.kind === "quarter" ? p.y * 4 + p.q + 1 : p.y + 2;
  return base + (h % 60);
}
