// 리캡의 겉모습 고르기: 쪽마다 바탕 장면(무늬)과 색 짜임, 리캡마다 색 체계 변형과 카드의 무늬. 리캡 주인과 기간으로 만든 씨앗에서 정해, 같은 리캡은 늘 같고
// 다음 달, 다른 서버는 달라진다. 대시보드 이야기와 봇의 리캡 카드가 같이 쓴다. Node에 기대는 것이 없다

import { STORY_POLARITIES, STORY_SCHEMES, type CardTone, type StoryPolarity, type StoryScheme } from "./palette.ts";

/** 바탕 장면. 쪽 화면(대시보드)이 그리고, 카드는 CARD_SCENES만 그린다 */
const SCENES = ["rings", "spectrum", "grid", "bigtype", "waves", "orbit", "stripes"] as const;
type SceneName = (typeof SCENES)[number];
/** 카드(그리기 워커)가 그리는 장면 */
const CARD_SCENES = ["rings", "grid", "waves", "stripes"] as const satisfies readonly SceneName[];
type CardScene = (typeof CARD_SCENES)[number];

/** 쪽 종류마다 어울리는 장면 후보. 앞 쪽과 같은 장면이 나오면 다음 후보로 */
const SCENES_OF: Record<string, readonly SceneName[]> = {
  total: ["rings", "bigtype", "spectrum"],
  quiz: ["grid", "stripes"],
  reveal: ["rings", "orbit"],
  ranks: ["spectrum", "stripes", "grid", "waves"],
  collection: ["grid", "waves", "stripes"],
  artist: ["orbit", "rings", "bigtype"],
  bars: ["spectrum", "stripes", "waves"],
  months: ["grid", "bigtype"],
  personality: ["rings", "orbit", "stripes"],
  day: ["orbit", "spectrum"],
  milestones: ["rings", "grid", "bigtype"],
  together: ["orbit", "waves"],
  awards: ["orbit", "rings", "stripes"],
  summary: ["waves", "grid"],
  end: ["waves", "grid"],
};

/** 리캡 카드의 바탕 고르기. art는 대표 색(그림, 없으면 운영자 색)이 그대로 드러나는 채도 높은 바탕, dark, light는 그 짜임 */
const CARD_STYLES = ["art", "dark", "light"] as const;
type CardStyle = (typeof CARD_STYLES)[number];
const TONE_OF_STYLE: Record<CardStyle, CardTone> = { art: "vivid", dark: "dark", light: "light" };

/** 글(리캡 주인과 기간의 열쇠) → 32비트 씨앗(FNV-1a) */
function seedOfKey(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// 씨앗과 차례에서 정해지는 0 ~ 1 수(mulberry32 한 걸음)
function unit(seed: number, salt: number): number {
  let t = (seed + Math.imul(salt + 1, 0x6d2b79f5)) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** 쪽 하나의 겉모습. variant는 장면 안의 배치를 바꾸는 0 ~ 1 수 */
type PageLook = { scene: SceneName; polarity: StoryPolarity; variant: number };

/**
 * 쪽 종류 목록(이야기 차례, 표지 제외) → 쪽마다 겉모습. 이웃한 두 쪽은 장면도 색 짜임도 다르다.
 * 같은 key와 같은 목록이면 늘 같은 결과다
 */
function pageLooks(key: string, kinds: readonly string[]): PageLook[] {
  const seed = seedOfKey(key);
  const out: PageLook[] = [];
  kinds.forEach((kind, i) => {
    const before = out[i - 1];
    const choices = SCENES_OF[kind] ?? SCENES;
    let at = Math.floor(unit(seed, i * 3) * choices.length);
    if (choices[at] === before?.scene) at = (at + 1) % choices.length;
    const polarities = STORY_POLARITIES.filter((p) => p !== before?.polarity);
    const polarity = polarities[Math.floor(unit(seed, i * 3 + 1) * polarities.length)] as StoryPolarity;
    out.push({ scene: choices[at] as SceneName, polarity, variant: unit(seed, i * 3 + 2) });
  });
  return out;
}

/** 색 체계 변형(리캡마다 하나. 이야기의 모든 쪽과 카드가 같이 쓴다) */
function storyScheme(key: string): StoryScheme {
  return STORY_SCHEMES[Math.floor(unit(seedOfKey(key), 991) * STORY_SCHEMES.length)] as StoryScheme;
}

/** 카드의 무늬(리캡마다 하나) */
function cardScene(key: string): CardScene {
  return CARD_SCENES[Math.floor(unit(seedOfKey(key), 997) * CARD_SCENES.length)] as CardScene;
}

/** 리캡 주인과 기간의 열쇠. scope는 guild나 me, owner는 서버 id(서버 리캡)나 사람 id(내 리캡), period는 기간 열쇠(recapKey) */
const lookKey = (scope: string, owner: string, period: string) => `${scope}:${owner}:${period}`;

const isCardStyle = (value: unknown): value is CardStyle => typeof value === "string" && (CARD_STYLES as readonly string[]).includes(value);

export { SCENES, CARD_SCENES, CARD_STYLES, TONE_OF_STYLE, pageLooks, cardScene, storyScheme, lookKey, seedOfKey, isCardStyle };
export type { SceneName, CardScene, CardStyle, PageLook };
