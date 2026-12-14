// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 이야기 모드의 페이지 목록. 받은 장과 카드(rules/listening-recap)를 한 페이지에 하나씩 펼치고, 페이지마다 머무는 길이, 화면 색을 뽑을 이미지, 깔 곡을 정한다.
// 장은 차례만 정하고 화면에는 나오지 않는다. 1위 곡은 공개 전에는 앨범 아트, 소리 어디에도 나오지 않는다(1위 곡 페이지의 맞히기 동안만 먹먹하게 깐다)

import type { CardOf, RecapCard, RecapChapter, RecapEntry } from "../../../src/rules/listening-recap.ts";

// 종류를 함께 쓰는 카드("songs" | "artists")에서도 고른다
type Card<K extends RecapCard["kind"]> = CardOf<K>;

/**
 * 페이지 하나. ms: 머무는 길이(null이면 저절로 넘기지 않는다), art: 화면 색을 뽑을 이미지(undefined는 앞 페이지의 것을 잇는다),
 * clip: 깔 곡의 줄 키(clips의 키, null은 조용히, undefined는 앞 페이지의 곡을 잇는다). 1위 곡 페이지는 맞히기 동안 앞 페이지의 곡을 잇고 공개부터 이 곡이다(화면이 정한다)
 */
export type StoryPage = { ms: number | null; art: string | null | undefined; clip: string | null | undefined } & (
  | { kind: "cover" }
  | { kind: "total"; card: Card<"total"> }
  /** 1위 곡: quiz가 있으면 맞히기(QUIZ_MS 동안, 고르거나 시간이 다 되면 그 자리에서 공개), 없으면 처음부터 공개 */
  | { kind: "top"; card: Card<"topSong">; quiz: { options: RecapEntry[]; answer: string } | null }
  | { kind: "ranks"; card: Card<"songs" | "artists" | "channels" | "broadcasts">; also?: Card<"channels"> }
  | { kind: "artist"; card: Card<"topArtist">; others: RecapEntry[]; ranks?: Card<"artists"> }
  | { kind: "collection"; card: Card<"newSongs" | "newArtists" | "autoplayFound" | "mine" | "onlyOnce" | "faded"> }
  | { kind: "bars"; card: Card<"genres" | "decades">; also?: Card<"decades"> }
  | { kind: "months"; card: Card<"artistMonths"> }
  | { kind: "personality"; card: Card<"personality"> }
  | { kind: "day"; card: Card<"busiest"> }
  | { kind: "milestones"; card: Card<"milestones"> }
  | { kind: "together"; card: Card<"together"> }
  | { kind: "awards"; card: Card<"awards"> }
  | { kind: "summary"; card: Card<"summary">; last: boolean }
  | { kind: "end" }
);

/** 머무는 길이(ms). 읽을 것이 많은 페이지일수록 길다 */
export const STORY_MS = { total: 7000, top: 8000, ranks: 9000, artist: 8000, collection: 7500, bars: 8500, months: 9000, personality: 9500, day: 7500, milestones: 8000, together: 7000, awards: 10000, summary: 9000 } as const;

/** 모음 페이지, 작품 페이지를 내는 가장 적은 줄 수. 한 줄뿐이면 페이지를 내지 않는다 */
export const LIST_PAGE_MIN = 2;

/** 1위 가수 페이지의 티저에 띄우는 다른 가수 수 */
export const ARTIST_BUBBLES = 5;

/** 맞히기의 보기 수. 이보다 곡이 적으면 맞히기 없이 바로 공개한다 */
export const QUIZ_OPTIONS = 4;
/** 맞히기에 주는 시간(ms). 고르지 않으면 이 시간 뒤 그 자리에서 공개한다(1위 곡 페이지 길이는 이것과 공개 길이의 합) */
export const QUIZ_MS = 10_000;

// 보기 넷의 차례: 답의 자리를 기간마다 다르게(같은 기간이면 다시 봐도 같다)
function shuffled<T>(list: T[], seed: number): T[] {
  const out = [...list];
  let s = seed || 1;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

const firstOf = (entries: RecapEntry[]) => entries[0];

/** 카드 하나를 페이지로 만드는 것. 페이지로 만들지 않는 카드(목록이 비었을 때 등)는 null. top: 1위 곡의 줄 키, cards: 리캡의 모든 카드 */
type Builder = (card: RecapCard, top: string | null, cards: RecapCard[]) => StoryPage | null;
// 종류를 함께 쓰는 카드는 종류로 고른 뒤에도 타입이 좁혀지지 않아 고른 종류로 알려 준다
const as = <K extends RecapCard["kind"]>(card: RecapCard) => card as Card<K>;
const plain =
  (kind: "bars" | "months" | "personality" | "milestones" | "together", ms: number): Builder =>
  (card) => ({ kind, card: card as never, ms, art: undefined, clip: undefined });

// 순위 목록. 곡 목록은 1위가 아닌 곡을 깔고(1위는 앞 페이지에서 깔았다), 방송과 채널은 곡이 아니라 앞 페이지의 곡을 잇는다
const ranks: Builder = (card, top) => {
  const c = as<"songs" | "artists" | "channels" | "broadcasts">(card);
  const entries = c.entries as RecapEntry[];
  if (!entries.length) return null;
  const clip = c.kind === "songs" ? (entries.find((e) => e.key !== top)?.key ?? null) : c.kind === "channels" || c.kind === "broadcasts" ? undefined : firstOf(entries)?.key;
  return { kind: "ranks", card: c, ms: STORY_MS.ranks, art: firstOf(entries)?.thumbnail ?? undefined, clip };
};
// 모음. 딱 한 번 나온 곡은 목록이 비어도 수를 보여 준다, 멀어진 가수는 이미지와 곡이 없다
const collection: Builder = (card) => {
  const c = as<"newSongs" | "newArtists" | "autoplayFound" | "mine" | "onlyOnce" | "faded">(card);
  if (c.kind === "faded") return c.entries.length ? { kind: "collection", card: c, ms: STORY_MS.collection, art: undefined, clip: undefined } : null;
  if (c.kind !== "onlyOnce" && c.entries.length < LIST_PAGE_MIN) return null;
  return { kind: "collection", card: c, ms: STORY_MS.collection, art: firstOf(c.entries)?.thumbnail ?? undefined, clip: firstOf(c.entries)?.key };
};

const BUILDERS: Partial<Record<RecapCard["kind"], Builder>> = {
  total: (card) => {
    const c = as<"total">(card);
    return { kind: "total", card: c, ms: STORY_MS.total, art: c.first?.entry.thumbnail ?? undefined, clip: c.first?.entry.key ?? null };
  },
  songs: ranks,
  artists: ranks,
  channels: ranks,
  broadcasts: ranks,
  // 1위 가수 페이지는 티저 동안 띄울 다른 상위 가수(거품)를 함께 받는다
  topArtist: (card, _top, cards) => {
    const c = as<"topArtist">(card);
    const list = cards.find((one) => one.kind === "artists");
    const others = list && "entries" in list ? (list.entries as RecapEntry[]).filter((e) => e.key !== c.entry.key).slice(0, ARTIST_BUBBLES) : [];
    return { kind: "artist", card: c, others, ms: STORY_MS.artist, art: c.entry.thumbnail, clip: c.entry.key };
  },
  newSongs: collection,
  newArtists: collection,
  autoplayFound: collection,
  mine: collection,
  onlyOnce: collection,
  faded: collection,
  genres: plain("bars", STORY_MS.bars),
  decades: plain("bars", STORY_MS.bars),
  artistMonths: plain("months", STORY_MS.months),
  personality: plain("personality", STORY_MS.personality),
  milestones: plain("milestones", STORY_MS.milestones),
  together: plain("together", STORY_MS.together),
  busiest: (card) => {
    const c = as<"busiest">(card);
    return { kind: "day", card: c, ms: STORY_MS.day, art: c.song?.thumbnail ?? undefined, clip: c.song?.key ?? undefined };
  },
  awards: (card) => {
    const c = as<"awards">(card);
    return { kind: "awards", card: c, ms: STORY_MS.awards, art: c.awards[0]?.entry.thumbnail ?? undefined, clip: c.awards[0]?.entry.key ?? undefined };
  },
  summary: (card) => {
    const c = as<"summary">(card);
    return { kind: "summary", card: c, last: false, ms: STORY_MS.summary, art: c.topSong?.thumbnail ?? undefined, clip: c.topSong?.key ?? undefined };
  },
};

// 1위 곡 페이지: 곡이 넷 이상이면 맞히기(소리는 앞 페이지의 곡)로 시작해 그 자리에서 공개한다. 앨범 아트(페이지 색)는 공개부터 쓴다(호출하는 쪽이 맞히기 동안 가린다)
function topPage(card: Card<"topSong">, cards: RecapCard[], seed: number): StoryPage {
  const list = cards.find((c) => c.kind === "songs");
  const others = list && "entries" in list ? (list.entries as RecapEntry[]).filter((e) => e.key !== card.entry.key) : [];
  const page = { kind: "top" as const, card, art: card.entry.thumbnail, clip: card.entry.key };
  if (others.length < QUIZ_OPTIONS - 1) return { ...page, quiz: null, ms: STORY_MS.top };
  const options = shuffled([card.entry, ...others.slice(0, QUIZ_OPTIONS - 1)], seed);
  return { ...page, quiz: { options, answer: card.entry.key }, ms: QUIZ_MS + STORY_MS.top };
}

// 앞 페이지에 붙여 한 페이지로 만드는 카드: 방송 페이지 뒤의 채널(방송 아래 목록), 1위 가수 페이지 뒤의 상위 가수(공개 뒤 2위부터 한 줄),
// 장르 페이지 뒤의 연대(층 아래 한 줄 띠). 같은 짜임의 페이지가 이어지지 않고 페이지 수가 준다. 붙였으면 참
function fold(last: StoryPage | undefined, card: RecapCard): boolean {
  if (card.kind === "channels" && card.entries.length && last?.kind === "ranks" && last.card.kind === "broadcasts") last.also = as<"channels">(card);
  else if (card.kind === "artists" && last?.kind === "artist") last.ranks = as<"artists">(card);
  else if (card.kind === "decades" && last?.kind === "bars" && last.card.kind === "genres") last.also = as<"decades">(card);
  else return false;
  return true;
}

// 공개 전 페이지에서 1위 곡의 앨범 아트와 소리를 뺀다(소리는 곡 고르기가 다른 곡으로 채운다)
function hideTop(page: StoryPage, art: string | null, key: string | null) {
  if (art && page.art === art) page.art = null;
  if (key && page.clip === key) page.clip = undefined;
}

// 리캡에 나오는 곡과 가수 줄의 키(1위 곡은 뺀다). 곡 목록이 먼저
function sparesOf(cards: RecapCard[], top: string | null): string[] {
  const out: string[] = [];
  const add = (e: RecapEntry | null | undefined) => {
    if (e && e.key !== top && !out.includes(e.key)) out.push(e.key);
  };
  for (const card of [...cards].sort((a, b) => Number(b.kind === "songs") - Number(a.kind === "songs"))) {
    if ("entry" in card) add(card.entry);
    if (card.kind === "awards") card.awards.forEach((a) => add(a.entry));
    if (card.kind === "busiest") add(card.song);
    if ("entries" in card && card.kind !== "faded") (card.entries as RecapEntry[]).forEach(add);
  }
  return out;
}

/**
 * 페이지마다 깔 곡을 고른다(페이지 객체를 직접 고친다). playable: 소리가 있는 줄 키, spares: 남는 곡 차례.
 * 앞 페이지를 잇는 페이지, 소리가 없는 곡의 페이지, 앞에서 튼 곡을 다시 까는 페이지에는 아직 안 쓴 곡을 준다(남은 곡이 없으면 잇는다).
 * 바로 앞 페이지와 같은 곡은 이어서 튼다(맞히기에서 공개로). 표지와 끝 페이지는 건드리지 않는다
 */
function planSound(pages: StoryPage[], spares: string[], playable: ReadonlySet<string>) {
  const used = new Set<string>();
  let last: string | null = null;
  for (const page of pages) {
    if (page.kind === "cover" || page.kind === "end" || (page.kind === "summary" && page.last)) continue;
    let clip = page.clip;
    if (typeof clip === "string" && (!playable.has(clip) || (used.has(clip) && clip !== last))) clip = undefined;
    clip ??= spares.find((k) => playable.has(k) && !used.has(k));
    page.clip = clip;
    if (typeof clip === "string") used.add(clip);
    if (clip !== undefined) last = clip;
  }
}

/**
 * 장 목록을 페이지로. cover: 표지의 이미지, seed: 보기 차례를 섞는 수(기간마다 같게), playable: 소리가 있는 줄 키(주면 페이지마다 겹치지 않게 곡을 고른다).
 * 표지 다음에 장의 차례대로 카드마다 한 페이지(1위 곡은 맞히기와 공개가 한 페이지), 끝에 끝 페이지(첫 곡을 다시 튼다)
 */
export function storyPages(chapters: RecapChapter[], cover: string | null, seed = 1, playable?: ReadonlySet<string>): StoryPage[] {
  const cards = chapters.flatMap((c) => c.cards);
  const topSong = cards.find((c): c is Card<"topSong"> => c.kind === "topSong");
  const topKey = topSong?.entry.key ?? null;
  const topArt = topSong?.entry.thumbnail ?? null;
  const pages: StoryPage[] = [{ kind: "cover", ms: null, art: cover, clip: null }];
  let revealed = !topSong;
  for (const card of cards) {
    if (card.kind === "topSong") {
      pages.push(topPage(card, cards, seed));
      revealed = true;
      continue;
    }
    if (fold(pages.at(-1), card)) continue;
    const page = BUILDERS[card.kind]?.(card, topKey, cards);
    if (!page) continue;
    if (!revealed) hideTop(page, topArt, topKey);
    pages.push(page);
  }
  closeWith(pages, cards, topSong ?? null, playable);
  if (playable) planSound(pages, sparesOf(cards, topKey), playable);
  return pages;
}

// 끝: 요약 페이지가 마지막이면 그 페이지가 끝을 겸하고(머물러 있고 다음 할 일을 보여 준다), 아니면 끝 페이지를 붙인다. 끝은 첫 곡을 다시 튼다(소리가 없으면 1위 곡)
function closeWith(pages: StoryPage[], cards: RecapCard[], top: Card<"topSong"> | null, playable?: ReadonlySet<string>) {
  const first = cards.find((c): c is Card<"total"> => c.kind === "total")?.first?.entry.key;
  const reprise = (first && (!playable || playable.has(first)) ? first : top?.entry.key) ?? undefined;
  const last = pages.at(-1);
  if (last?.kind === "summary") Object.assign(last, { last: true, ms: null, clip: reprise });
  else pages.push({ kind: "end", ms: null, art: top?.entry.thumbnail ?? undefined, clip: reprise });
}

/** 앞 페이지의 것을 잇는 값(undefined)을 채운다: 페이지마다 실제로 쓸 이미지, 곡 */
export function carried<T>(values: (T | undefined)[], start: T): T[] {
  let last = start;
  return values.map((v) => (v === undefined ? last : (last = v)));
}

/** 페이지 이름의 열쇠(text의 story.pages). 목록, 모음, 장르 페이지는 카드 종류로 구분된다. 1위 곡 이름 같은 답은 담지 않는다 */
export function pageNameKey(page: StoryPage): string {
  return page.kind === "ranks" || page.kind === "collection" || page.kind === "bars" ? page.card.kind : page.kind;
}
