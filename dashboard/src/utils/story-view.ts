// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 이야기의 장면 한 박자를 스테이지에 거는 묶음: 짜임 종류, 무늬 계열, 맞는 짜임들, 주인공, 막대, 색의 출처, 무늬 낱말, 글.
// 무늬 계열은 장면의 뜻이 정한다(모양은 주인공을 받칠 때, 큰 낱말은 제목이나 낱말이 주인공일 때, 물결은 시간의 흐름, 도장은 1위 공개)

import type { RankedEntry, RecapEntry } from "../../../src/rules/listening-recap.ts";
import type { Comp } from "../components/stage/stage-layout.ts";
import { MIN_ARTS, searchModeOf, type Search } from "../components/stage/stage-search.ts";
import { text as screenText } from "../text/index.ts";
import { compareText, formatNumber } from "./locale.ts";
const V = screenText.recapStory.view;
import type { Copy, CopyContext, StoryScene } from "./story-plan.ts";

export type Family = "shape" | "type" | "bands" | "stamps";
export type ListLook = "rows" | "shelf" | "lead";
/** 목록 한 줄. badge: 순위 변동 표시("same"은 순위 그대로), glyph: 그림이 없을 때 그리는 것(없으면 레코드판), round: 사람(원), song: 눌러 들어 볼 곡의 줄 키 */
export type Row = { key: string; art: string | null; title: string; sub: string; badge?: string; glyph?: "radio" | "channel"; round?: boolean; song?: string | null };
/** 더 보기: 장면의 마지막 박자에 여는 순위 목록. button: 여는 버튼 문구(첫 공백 앞뒤를 두 줄로 나눠 쓴다), title: 목록 제목, rows의 value는 줄 끝의 값 */
export type More = { button: string; title: string; rows: Array<Row & { place: number; value: string }> };
/** 주인공. plate: 아트 판(그림이 없으면 레코드판), calendar: 들은 날, list: 줄 목록, stamp: 기록 도장, faces: 사람 원, months: 달별 칸, wall: 그림 벽 */
export type Focal =
  | { kind: "none" }
  /** weeks: 그림이 없을 때 판을 그릴 칸별 재생 수(월 리캡은 주, 그 밖은 달), place: 시상대 순위, search: 미끼 사이에서 찾아내며 꺼낸다(없으면 순위 표가 먼저 찍히고 판이 들어온다),
   *  fill: 판 대신 그림이 구멍을 채운다(구멍을 그림 비율에 맞춘다) */
  | { kind: "plate"; key: string; art: string | null; title: string; by: string; round?: boolean; weeks?: number[] | null; place?: number; search?: Search; fill?: boolean }
  | { kind: "calendar"; values: number[]; first: number; weeks: boolean }
  /** look: 줄(rows), 나란히 선 진열(shelf), 첫 줄을 크게 앞세우기(lead) */
  | { kind: "list"; rows: Row[]; ranked?: boolean; look?: ListLook }
  | { kind: "stamp"; text: string; sub: string; art: string | null }
  | { kind: "faces"; rows: Row[] }
  | { kind: "months"; months: Array<{ m: number; artist: string | null }>; top: string | null }
  /** 곡 그림을 깐 벽(그림 차례는 들은 차례) */
  | { kind: "wall"; arts: string[] }
  /** 그달의 세계에 빗댄 전표(영수증, 편성표, 운동 일지). rows의 lead는 고른 성향, stamp는 끝에 찍히는 도장 */
  | { kind: "slip"; icon: "local_convenience_store" | "sensors" | "local_fire_department"; title: string; rows: Array<{ label: string; sub: string; value: string; lead: boolean }>; stamp: string };
/** 막대 한 개. value: 0 ~ 1(높이), text: 막대 머리의 큰 글, label: 그 아래 작은 글, song: 눌러 들어 볼 곡의 줄 키 */
export type Bar = { value: number; text: string; label: string; song?: string | null };
// 경쟁 막대의 자리(왼쪽부터). 순위 차례로 두면 자리만 보고 1위를 알아서 기간마다 섞는다. 셋이면 오름차순, 내림차순, 시상대 차례는 쓰지 않는다.
// 1위가 정해지면 시상대(가운데 1위, 왼쪽 2위, 오른쪽 3위)로, 둘이면 1위가 왼쪽으로 자리를 바꾼다
const SLOTS_3 = [
  [1, 2, 0],
  [2, 0, 1],
  [0, 2, 1],
];
const PODIUM_3 = [1, 0, 2];
function raceSlots(n: number, index: number): { order?: number[]; sorted?: number[] } {
  if (n === 3) return { order: SLOTS_3[index % SLOTS_3.length], sorted: PODIUM_3 };
  if (n === 2) return { order: index % 2 ? [1, 0] : [0, 1], sorted: [0, 1] };
  return {};
}
// 미끼가 모자라면 찾기 없이 판만 들어온다
function searchOf(arts: string[], place: 1 | 2 | 3, index: number): Search | undefined {
  const mode = searchModeOf(place, index);
  return arts.length >= MIN_ARTS[mode] ? { arts, mode, seed: index * 7 + place } : undefined;
}
/** 막대마다 차례의 자리: 0이 첫째 */
const ranks = (keys: number[]): number[] => {
  const by = keys.map((_, i) => i).sort((a, b) => (keys[a] ?? 0) - (keys[b] ?? 0) || a - b);
  return keys.map((_, i) => by.indexOf(i));
};

/** layout: 짜임 종류(prompt는 장면의 예고 박자). color: 색의 출처(art가 있으면 그 그림, 없으면 key의 글자 색, calm은 채도를 누른 색) */
/** order: 막대마다 처음 놓을 자리(왼쪽부터, 없으면 막대 차례), sorted: 다 선 뒤 옮길 자리(없으면 옮기지 않는다) */
/** search: 1위 공개의 아트를 미끼 사이에서 찾아내며 꺼낸다, rewind: 여는 예고의 구멍에 거꾸로 흘러가는 그림들 */
export type View = { layout: "text" | "bars" | "pack" | "tease" | "race" | "hero" | "prompt"; family: Family; comps: Comp[]; focal: Focal; bars: Bar[]; color: { key: string; art: string | null; calm: boolean }; word: string; copy: Copy; order?: number[]; sorted?: number[]; search?: Search; rewind?: Rewind; more?: More };
/** 되감기: 흘러가는 그림(미끼), 서는 칸의 그림(첫 곡), 기간마다 바뀌는 배치의 씨앗 */
export type Rewind = { arts: string[]; pick: string; seed: number };
/** 되감기에 필요한 그림 수. 모자라면 구멍은 비운다 */
const REWIND_MIN = 6;

const TEXT: Comp[][] = [
  ["top", "side", "bottom"],
  ["bottom", "top", "side"],
  ["side", "bottom", "top"],
];
const BARS: Comp[] = ["top"];
const LIST_LOOKS: ListLook[] = ["rows", "shelf", "lead"];
const pctOf = (v: number, total: number) => {
  const p = Math.round((v / Math.max(1, total)) * 100);
  // 들은 적이 있으면 반올림해 0이어도 0%라 하지 않는다
  return p === 0 && v > 0 ? "<1%" : `${p}%`;
};
const byOf = (e: RecapEntry) => e.artists[0] ?? e.uploader ?? "";
// 순위표 표기(빌보드식): 오르내림은 화살표와 오르내린 순위, 그대로는 가로 막대, 이전 순위표에 든 적이 있으면 RE, 처음이면 NEW, 모르면 표시하지 않는다
const badgeOf = (m: RankedEntry["move"]) => (m === null ? undefined : m === "new" ? "NEW" : m === "re" ? "RE" : m === 0 ? "same" : m > 0 ? `▲${m}` : `▼${-m}`);
const rowOf = (e: RecapEntry, sub: string, extra: Partial<Row> = {}): Row => ({ key: e.key, art: e.thumbnail, title: e.title ?? V.untitled, sub, ...extra });
const times = (n: number) => V.times(formatNumber(n));

const hoursOf = (ms: number) => (ms >= 3_600_000 ? V.hours(Math.round(ms / 3_600_000)) : V.minutes(Math.max(1, Math.round(ms / 60_000))));
/** 장면마다 화면에 이미 보이는 줄 수. 더 보기는 이보다 줄이 많을 때만 연다 */
const SHOWN: Partial<Record<StoryScene["kind"], number>> = { mixtape: 5, roster: 5, tuner: 5, channels: 3, airwaves: 3 };

// 더 보기 목록(장면의 마지막 박자에만)
function moreOf(s: StoryScene, step: number): More | undefined {
  const rows = s.more ?? [];
  if (step < s.steps - 1 || rows.length <= (SHOWN[s.kind] ?? Infinity)) return undefined;
  const total = rows.reduce((a, r) => a + r.heardMs, 0);
  const n = rows.length;
  const line = (r: (typeof rows)[number], i: number, title: string, value: string, extra: Partial<Row> = {}) => ({ key: r.key, place: i + 1, art: r.thumbnail, title, sub: r.sub ?? "", value, song: r.song, ...extra });
  switch (s.kind) {
    case "mixtape":
      return { button: V.moreButton(n), title: V.more.songs(n), rows: rows.map((r, i) => line(r, i, r.title ?? V.untitled, times(r.plays))) };
    case "roster":
      return { button: V.moreButton(n), title: V.more.artists(n), rows: rows.map((r, i) => line(r, i, r.title ?? "", times(r.plays), { round: true })) };
    case "channels":
      return { button: V.moreButton(n), title: V.more.channels(n), rows: rows.map((r, i) => line(r, i, r.title ?? "", hoursOf(r.heardMs), { round: true, glyph: "channel" })) };
    case "airwaves":
      return { button: V.moreButton(n), title: V.more.broadcasts(n), rows: rows.map((r, i) => line(r, i, r.title ?? "", hoursOf(r.heardMs), { glyph: "radio" })) };
    case "tuner":
      return { button: V.genresButton, title: V.genresTitle, rows: rows.map((r, i) => line(r, i, screenText.bot.recapCard.genres[r.key] ?? r.key, pctOf(r.heardMs, total))) };
    default:
      return undefined;
  }
}

/** 장면 밖에서 오는 재료. timeZone: 리캡의 시간대, weeksOf: 곡 줄의 칸별 재생 수, shows: 표시할 수 있는 그림인가(사라진 영상의 대체 이미지면 false) */
export type ViewEnv = { ctx: CopyContext; timeZone: string; weeksOf: (key: string) => number[] | null; shows: (url: string) => boolean };

/** 장면 하나의 박자 하나. at: 장면 차례(짜임 출발점을 장면마다 달리한다) */
export function viewOf(s: StoryScene, step: number, at: number, env: ViewEnv): View {
  return { ...sceneView(s, step, at, env), more: moreOf(s, step) };
}

// 장면별 짜임이 같이 쓰는 도구
type Kit = {
  step: number;
  ctx: CopyContext;
  shows: (url: string) => boolean;
  copy: Copy;
  text: (focal: Focal, family?: Family, word?: string) => View;
  bars: (list: Bar[], family: Family, word: string) => View;
  plate: (e: { key: string; thumbnail: string | null; title: string | null }, by: string, round?: boolean) => Extract<Focal, { kind: "plate" }>;
  listLook: () => ListLook;
};
type Scene<K extends StoryScene["kind"]> = Extract<StoryScene, { kind: K }>;

function sceneView(s: StoryScene, step: number, at: number, env: ViewEnv): View {
  const { ctx, timeZone, weeksOf, shows } = env;
  const copy = screenText.recapStory.copyOf(s, step, ctx, timeZone);
  // 예고는 결과 박자와 색, 무늬, 판의 방향이 같다(결과로 바뀔 때 판만 줄어들며 이어진다). 주인공과 막대는 아직 없다
  if (s.tease && step === 0) {
    // 여는 예고는 구멍에서 그 기간의 그림들이 거꾸로 흘러가다 날짜가 서면 느려져 첫 곡에 선다
    const arts = s.kind === "first" ? s.decoys.filter(shows) : [];
    const rewind = s.kind === "first" && s.entry.thumbnail && shows(s.entry.thumbnail) && arts.length >= REWIND_MIN ? { arts, pick: s.entry.thumbnail, seed: ctx.index } : undefined;
    return { ...sceneView(s, 1, at, env), layout: "prompt", focal: { kind: "none" }, bars: [], order: undefined, sorted: undefined, search: undefined, rewind, copy };
  }
  const comps = TEXT[at % TEXT.length] as Comp[];
  const color = { key: s.tintKey, art: s.art, calm: false };
  const kit: Kit = {
    step,
    ctx,
    shows,
    copy,
    text: (focal, family = "shape", word = "") => ({ layout: "text", family, comps, focal, bars: [], color, word, copy }),
    bars: (list, family, word) => ({ layout: "bars", family, comps: BARS, focal: { kind: "none" }, bars: list, color, word, copy }),
    plate: (e, by, round = false) => ({ kind: "plate", key: e.key, art: e.thumbnail, title: e.title ?? V.untitled, by, round, weeks: weeksOf(e.key), fill: Boolean(e.thumbnail) && !round && (ctx.index + at) % 2 === 0 }),
    // 줄 목록의 모양: 같은 기간의 목록 장면끼리, 같은 장면의 다른 기간끼리 서로 다르다
    listLook: () => LIST_LOOKS[(ctx.index + at) % LIST_LOOKS.length]!,
  };
  return (VIEWS[s.kind] as (s: StoryScene, k: Kit) => View)(s, kit);
}

const none = (_: StoryScene, k: Kit) => k.text({ kind: "none" });
const plated = (e: RecapEntry, k: Kit, family: Family = "shape") => k.text(k.plate(e, byOf(e)), family, e.title ?? "");

const VIEWS: { [K in StoryScene["kind"]]: (s: Scene<K>, k: Kit) => View } = {
  cover: none,
  summary: none,
  first: (s, k) => plated(s.entry, k),
  minutes: (s, k) => {
    const max = Math.max(1, ...s.daily);
    return k.text({ kind: "calendar", values: s.daily.slice(0, Math.max(s.elapsed, 1)).map((v) => v / max), first: (s.start + 4) % 7, weeks: s.year || s.daily.length > 42 }, "bands", k.ctx.name);
  },
  milestones: (s, k) => {
    const m = s.items[s.tease ? k.step - 1 : k.step] ?? s.items[0]!;
    return { ...k.text({ kind: "stamp", text: k.copy.head, sub: m.song?.title ?? "", art: m.song?.thumbnail ?? null }, "shape"), color: { key: m.song?.key ?? s.tintKey, art: m.song?.thumbnail ?? null, calm: false } };
  },
  together: (s, k) => {
    // 막대 높이는 둘 중 큰 쪽과 비교한다(몫 그대로면 반반일 때 막대가 판의 절반에서 멈춰 위가 빈다)
    const alone = Math.max(0, 1 - s.card.share);
    const most = Math.max(s.card.share, alone, 0.01);
    return k.bars(
      [
        { value: s.card.share / most, text: pctOf(s.card.share, 1), label: V.together },
        { value: alone / most, text: pctOf(alone, 1), label: V.alone },
      ],
      "bands",
      "",
    );
  },
  mine: (s, k) => k.text({ kind: "list", look: k.listLook(), rows: s.entries.slice(0, 3).map((e, i) => rowOf(e, `${byOf(e)}, ${times(e.plays)}`, { song: s.listen?.[i] })) }, "shape", s.entries[0]?.title ?? ""),
  server: (s, k) => {
    const v = s.server;
    if (k.step === 0)
      return k.bars(
        [
          { value: v.overlap / Math.max(1, v.of), text: V.songs(v.overlap), label: V.heardToo },
          { value: 1, text: V.songs(v.of), label: V.serverHits },
        ],
        "shape",
        "",
      );
    const m = v.missed[0]!;
    return k.text(k.plate(m, m.artist ?? ""), "shape", m.title ?? "");
  },
  found: (s, k) => k.text(k.plate(s.found, s.found.artist ?? ""), "shape", s.found.title ?? ""),
  fresh: (s, k) => plated(s.entries[0]!, k),
  tuner: (s, k) => {
    // 장르는 가나다 차례로 서서 오르고 다 선 뒤 큰 차례로 자리를 바꾼다(처음부터 큰 차례면 자리만 보고 1위를 안다)
    const total = s.shares.reduce((a, x) => a + x.heardMs, 0);
    const max = Math.max(...s.shares.map((x) => x.heardMs));
    const labels = s.shares.map((x) => screenText.bot.recapCard.genres[x.key] ?? x.key);
    const abc = labels.map((l, i) => labels.filter((o, j) => compareText(o, l) < 0 || (o === l && j < i)).length);
    const list = s.shares.map((x, i) => ({ value: x.heardMs / max, text: pctOf(x.heardMs, total), label: labels[i]!, song: s.songs[i] }));
    return { ...k.bars(list, "bands", ""), order: abc, sorted: ranks(s.shares.map((x) => -x.heardMs)) };
  },
  era: (s, k) => {
    const total = s.shares.reduce((a, x) => a + x.heardMs, 0);
    const max = Math.max(...s.shares.map((x) => x.heardMs));
    return k.bars(
      s.shares.map((x, i) => ({ value: x.heardMs / max, text: pctOf(x.heardMs, total), label: V.decade(x.key.slice(2)), song: s.songs[i] })),
      "bands",
      "",
    );
  },
  airwaves: (s, k) => k.text({ kind: "list", look: k.listLook(), rows: s.entries.slice(0, 3).map((e, i) => rowOf(e, V.hours(Math.round(e.heardMs / 3_600_000)), { glyph: "radio", song: s.listen?.[i] })) }, "bands", s.entries[0]?.title ?? ""),
  channels: (s, k) => k.text({ kind: "list", look: k.listLook(), rows: s.entries.slice(0, 3).map((e, i) => rowOf(e, `${times(e.plays)}`, { round: true, glyph: "channel", song: s.listen?.[i] })) }, "type", s.entries[0]?.title ?? ""),
  once: (s, k) => k.text({ kind: "list", look: k.listLook(), rows: s.entries.slice(0, 3).map((e, i) => rowOf(e, byOf(e), { song: s.listen?.[i] })) }, "type", String(s.count)),
  met: (s, k) => k.text({ kind: "faces", rows: s.entries.slice(0, 5).map((e, i) => rowOf(e, times(e.plays), { round: true, song: s.listen?.[i] })) }, "shape", s.entries[0]?.title ?? ""),
  place: (s, k) => k.text({ kind: "slip", ...screenText.recapStory.slipOf(s.type, s.metrics, k.ctx) }, "shape", ""),
  faded: (s, k) => {
    // 가수가 한 명이면 지난 순위를 도장으로 크게 찍는다(그림 없는 한 줄은 판 대부분이 빈다)
    if (s.entries.length === 1) return k.text({ kind: "stamp", text: V.rank(s.entries[0]!.rank), sub: "", art: null }, "type", s.entries[0]!.title);
    return k.text({ kind: "list", rows: s.entries.slice(0, 3).map((e) => ({ key: e.title, art: null, title: e.title, sub: V.rankWas(e.rank), round: true })) }, "type", s.entries[0]?.title ?? "");
  },
  corner: (s, k) => plated(s.corner.entry, k, s.corner.kind === "longest" ? "type" : "shape"),
  lineup: (s, k) => ({ ...k.text({ kind: "wall", arts: s.arts.filter(k.shows) }, "bands"), comps: ["bottom"], color: { key: s.tintKey, art: null, calm: true } }),
  pack: (s, k) => ({ layout: "pack", family: "shape", comps: ["bottom"], focal: { kind: "none" }, bars: [], color: { key: s.tintKey, art: null, calm: false }, word: "", copy: k.copy }),
  months: (s, k) => k.text({ kind: "months", months: s.months, top: s.top }, "bands", s.top ?? ""),
  rank: (s, k) => {
    const e = s.entries.at(-1)!;
    if (s.entries.length > 1) return k.text({ kind: "list", rows: s.entries.map((x, i) => rowOf(x, V.rankTimes(s.places[i]!, times(x.plays)), { song: s.listen?.[i] })) }, "shape", e.title ?? "");
    // 3위와 2위는 같은 짜임이어야 두 장이 한 벌로 읽힌다
    const place = s.places[0] === 3 ? 3 : 2;
    return { ...k.text({ ...k.plate(e, byOf(e)), fill: false, place, search: e.thumbnail ? searchOf(s.decoys.filter(k.shows), place, k.ctx.index) : undefined }, "shape", e.title ?? ""), comps: ["bottom"] };
  },
  top1: (s, k) => {
    const entry = s.card.entry;
    const base = { family: "bands" as Family, comps: ["bottom"] as Comp[], focal: { kind: "none" } as Focal, word: "", copy: k.copy };
    if (k.step >= 1) return { ...base, layout: "hero", family: "stamps", bars: [], color: { key: entry.key, art: entry.thumbnail, calm: false }, word: entry.title ?? "", search: entry.thumbnail ? searchOf(s.decoys.filter(k.shows), 1, k.ctx.index) : undefined };
    const calm = { key: `month:${k.ctx.index}`, art: null, calm: true };
    const slots = raceSlots(s.race.length, k.ctx.index);
    const plays = s.race.map((e) => e.plays);
    if (s.race.length >= 2) return { ...slots, ...base, layout: "race", bars: plays.map((p, i) => ({ value: p / (plays[0] ?? 1), text: String(p), label: i === 0 ? "" : (s.race[i]?.title ?? "") })), color: calm };
    return { ...slots, ...base, layout: "tease", bars: [], color: calm };
  },
  busiest: (s, k) => k.text(s.card.song ? k.plate(s.card.song, byOf(s.card.song)) : { kind: "none" }, "shape", s.card.song?.title ?? ""),
  award: (s, k) => plated(s.award.entry, k),
  // 모은 장은 기간마다 모양을 돌리지 않는다. 상위 가수는 상위 곡과 같은 순위표다
  roster: (s, k) => k.text({ kind: "list", ranked: true, rows: s.cards.map((c, i) => ({ key: c.entry.key, art: c.art, title: c.entry.title ?? "", sub: times(c.entry.plays), round: true, song: s.listen?.[i] })) }, "shape", s.cards[0]?.entry.title ?? ""),
  trophies: (s, k) => k.text({ kind: "list", look: "shelf", rows: s.awards.map((a, i) => rowOf(a.entry, screenText.recapStory.frame.awards[a.kind], { song: s.listen?.[i] })) }, "shape", ""),
  mixtape: (s, k) => k.text({ kind: "list", ranked: true, rows: s.entries.slice(0, 5).map((e, i) => rowOf(e, byOf(e), { badge: badgeOf(e.move), song: s.listen?.[i] })) }, "shape", ""),
};
