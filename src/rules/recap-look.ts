// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡의 겉모습 고르기: 리캡마다 색 체계 변형과 카드 배경. 리캡 주인과 기간으로 만든 시드에서 정해, 같은 리캡은 늘 같고
// 다음 달, 다른 서버는 달라진다. 대시보드 이야기와 봇의 리캡 카드가 같이 쓴다. Node에 기대는 것이 없다

import { STORY_SCHEMES, type CardTone, type StoryScheme } from "./palette.ts";

/** 리캡 카드의 배경 고르기. art는 대표 색(이미지, 없으면 운영자 색)이 그대로 드러나는 채도 높은 배경, dark, light는 그 짜임 */
const CARD_STYLES = ["art", "dark", "light"] as const;
type CardStyle = (typeof CARD_STYLES)[number];
const TONE_OF_STYLE: Record<CardStyle, CardTone> = { art: "vivid", dark: "dark", light: "light" };

// 리캡 주인과 기간의 키 → 32비트 시드(FNV-1a)
function seedOfKey(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// 시드와 차례에서 정해지는 0 ~ 1 수(mulberry32 한 걸음)
function unit(seed: number, salt: number): number {
  let t = (seed + Math.imul(salt + 1, 0x6d2b79f5)) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** 색 체계 변형(리캡마다 하나. 이야기의 모든 페이지와 카드가 같이 쓴다) */
function storyScheme(key: string): StoryScheme {
  return STORY_SCHEMES[Math.floor(unit(seedOfKey(key), 991) * STORY_SCHEMES.length)] as StoryScheme;
}

/** 리캡 주인과 기간의 키. scope는 guild나 me, owner는 서버 id(서버 리캡)나 사람 id(내 리캡), period는 기간 키(recapKey) */
const lookKey = (scope: string, owner: string, period: string) => `${scope}:${owner}:${period}`;

const isCardStyle = (value: unknown): value is CardStyle => typeof value === "string" && (CARD_STYLES as readonly string[]).includes(value);

export { CARD_STYLES, TONE_OF_STYLE, storyScheme, lookKey, isCardStyle };
export type { CardStyle };
