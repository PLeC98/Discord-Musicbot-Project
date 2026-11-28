// 리캡 이야기 모드의 쪽 목록. 받은 장과 카드(rules/listening-recap)를 쪽으로 펼치고, 쪽마다 머무는 길이, 무대 색, 색을 뽑을 그림을 정한다.
// 1위 곡을 맞히기 전에는 그 곡의 그림이 색이나 표지에 나오지 않게 한다(맞히기의 답이 새지 않게)

import type { RecapCard, RecapChapter, RecapEntry } from "../../../src/rules/listening-recap.ts";

/** 무대 바탕의 색 역할. 쪽마다 바꿔 넘길 때 리듬을 준다 */
export type StoryTone = "primary" | "secondary" | "tertiary";

type TopSongCard = Extract<RecapCard, { kind: "topSong" }>;
type TotalCard = Extract<RecapCard, { kind: "total" }>;

/** 쪽 하나. chapter: 진행 막대의 몇 번째 칸(표지와 끝은 null) */
export type StoryPage = { chapter: number | null; tone: StoryTone; ms: number | null; art: string | null | undefined } & ({ kind: "cover" } | { kind: "chapter"; title: RecapChapter["kind"]; no: number } | { kind: "total"; card: TotalCard } | { kind: "quiz"; options: RecapEntry[]; answer: string } | { kind: "reveal"; card: TopSongCard } | { kind: "card"; card: RecapCard } | { kind: "end" });

/** 머무는 길이(ms). null은 자동 넘김을 하지 않는다(표지는 시작 버튼, 맞히기는 답, 끝은 닫기) */
export const STORY_MS = { chapter: 3000, total: 6500, reveal: 7500, card: 6000, list: 8000 } as const;

/** 맞히기의 보기 수. 이보다 곡이 적으면 맞히기 없이 바로 공개한다 */
export const QUIZ_OPTIONS = 4;

const LIST_KINDS = new Set<RecapCard["kind"]>(["songs", "artists", "channels", "broadcasts", "works", "mine", "autoplayFound", "newSongs", "newArtists", "faded", "genres", "decades", "artistMonths", "awards", "milestones", "summary"]);

// 카드의 주인공 그림(쪽 색의 씨앗). 없으면 앞 쪽의 색을 이어 간다(undefined)
function artOf(card: RecapCard): string | null | undefined {
  if (card.kind === "topSong" || card.kind === "topArtist") return card.entry.thumbnail;
  if ("entries" in card && Array.isArray(card.entries)) {
    const first = card.entries[0] as { thumbnail?: string | null } | undefined;
    return first?.thumbnail ?? undefined;
  }
  if (card.kind === "summary") return card.topSong?.thumbnail ?? undefined;
  return undefined;
}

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

const TONES: StoryTone[] = ["primary", "tertiary", "secondary"];

/**
 * 장 목록을 쪽으로. cover: 표지의 그림(서버 아이콘, 아바타), seed: 보기 차례를 섞는 수(기간마다 같게).
 * 여는 장은 표지와 들은 시간, 곡 장은 맞히기(곡이 넷 이상이면)와 공개를 앞에 두고, 요약 장 뒤에 끝 쪽
 */
export function storyPages(chapters: RecapChapter[], cover: string | null, seed = 1): StoryPage[] {
  const pages: StoryPage[] = [{ kind: "cover", chapter: null, tone: "primary", ms: null, art: cover }];
  const topSong = chapters.flatMap((c) => c.cards).find((c): c is TopSongCard => c.kind === "topSong");
  const spoiler = topSong?.entry.thumbnail ?? null;
  // 공개 전에는 1위 곡 그림에서 색을 뽑지 않는다
  let revealed = false;
  const safe = (art: string | null | undefined) => (!revealed && spoiler && art === spoiler ? null : art);
  let no = 0;
  let tone = 0;
  const nextTone = () => TONES[tone++ % TONES.length] as StoryTone;

  chapters.forEach((chapter, at) => {
    const titled = chapter.kind !== "intro" && chapter.kind !== "outro";
    if (titled) pages.push({ kind: "chapter", title: chapter.kind, no: ++no, chapter: at, tone: nextTone(), ms: STORY_MS.chapter, art: undefined });
    for (const card of chapter.cards) {
      if (card.kind === "total") {
        pages.push({ kind: "total", card, chapter: at, tone: nextTone(), ms: STORY_MS.total, art: safe(card.first?.entry.thumbnail ?? undefined) });
        continue;
      }
      if (card.kind === "topSong") {
        const list = chapter.cards.find((c) => c.kind === "songs");
        const others = list && "entries" in list ? (list.entries as RecapEntry[]).filter((e) => e.key !== card.entry.key) : [];
        if (others.length >= QUIZ_OPTIONS - 1) {
          const options = shuffled([card.entry, ...others.slice(0, QUIZ_OPTIONS - 1)], seed);
          pages.push({ kind: "quiz", options, answer: card.entry.key, chapter: at, tone: nextTone(), ms: null, art: null });
        }
        revealed = true;
        pages.push({ kind: "reveal", card, chapter: at, tone: "primary", ms: STORY_MS.reveal, art: card.entry.thumbnail });
        continue;
      }
      pages.push({ kind: "card", card, chapter: at, tone: nextTone(), ms: LIST_KINDS.has(card.kind) ? STORY_MS.list : STORY_MS.card, art: safe(artOf(card)) });
    }
  });
  pages.push({ kind: "end", chapter: null, tone: "primary", ms: null, art: topSong?.entry.thumbnail ?? undefined });
  return pages;
}

/** 쪽마다 실제로 깔 그림: undefined는 앞 쪽의 것을 이어 간다 */
export function pageArts(pages: StoryPage[]): (string | null)[] {
  let last: string | null = null;
  return pages.map((p) => (p.art === undefined ? last : (last = p.art)));
}
