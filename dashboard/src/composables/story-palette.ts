// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 이야기 페이지마다의 색: 페이지 이미지의 색으로 대시보드의 지금 모드(어두움, 밝음) 체계를 만들고, 그 페이지 배경의 층(면 역할. rules/palette의 storyColors)을 골라 페이지 상자의 --md-*로 깐다.
// 모드를 바꾸면 다시 만든다.
// 체계 변형(Tonal Spot, Vibrant, Expressive)은 리캡마다 하나다. 나가는 페이지와 들어오는 페이지의 색이 달라 넘김이 보인다.
// 색 역할 이름(Tailwind)이 :root의 --md-*를 그대로 가리키므로(style.css의 @theme inline) 상자에 깐 값이 그 안에서 우선한다.
// 색 체계 계산은 무거워(한 번에 수 ms, 휴대폰은 더) 이미지, 짜임, 변형마다 한 번만 하고 기억한다. 템플릿이 다시 그려질 때마다 계산하면 넘김이 끊긴다.
// 이미지가 없거나 아직 색을 뽑는 중이거나 앨범 아트 색을 껐으면 운영자 색으로 만든다. 무채색 이미지는 회색 체계(storyColors의 규칙)

import { reactive } from "vue";
import { seedOf } from "../theme/art.ts";
import { DEFAULT_SEED, cardPaint, storyColors, type CardPaint, type CardTone, type StoryPolarity, type StoryScheme } from "../../../src/rules/palette.ts";
import { dark, prefs } from "../theme/theme.ts";

const kebab = (name: string) => name.replaceAll("_", "-");
/** 기억하는 색 짜임 수(페이지 수 × 짜임보다 넉넉히) */
const KEEP = 120;
const made = new Map<string, Record<string, string>>();

/** 시드의 색으로 만든 짜임의 색({ "--md-primary": "#...", ... }, 대시보드의 지금 모드). 같은 입력이면 같은 객체라 받은 쪽은 고치지 않는다 */
export function varsOfSeed(seed: number, polarity: StoryPolarity, scheme: StoryScheme): Record<string, string> {
  const key = `${seed}:${polarity}:${scheme}:${dark.value ? "dark" : "light"}`;
  let vars = made.get(key);
  if (!vars) {
    vars = Object.fromEntries(Object.entries(storyColors(seed, polarity, dark.value, scheme)).map(([name, hex]) => [`--md-${kebab(name)}`, hex]));
    made.set(key, vars);
    if (made.size > KEEP) made.delete(made.keys().next().value as string);
  }
  return vars;
}

// 리캡 카드의 색(봇이 그리는 카드 이미지와 같은 계산). 카드는 고른 배경이 밝기를 정하므로 대시보드의 모드를 따르지 않는다
const paints = new Map<string, CardPaint>();
function cardPaintOfSeed(seed: number, tone: CardTone, scheme: StoryScheme): CardPaint {
  const key = `${seed}:${tone}:${scheme}`;
  let paint = paints.get(key);
  if (!paint) {
    paint = cardPaint(seed, tone, scheme);
    paints.set(key, paint);
    if (paints.size > KEEP) paints.delete(paints.keys().next().value as string);
  }
  return paint;
}

export function useStoryPalette(fallback: () => number = () => DEFAULT_SEED) {
  const seeds = reactive(new Map<string, number | null>());

  /** 이미지의 색을 미리 뽑아 둔다 */
  function want(url: string | null | undefined) {
    if (!url || seeds.has(url)) return;
    seeds.set(url, null);
    void seedOf(url).then((seed) => seeds.set(url, seed));
  }

  /** 이미지의 색으로 만든 짜임의 색({ "--md-primary": "#...", ... }) */
  function varsOf(url: string | null | undefined, polarity: StoryPolarity, scheme: StoryScheme): Record<string, string> {
    if (!url || !prefs.artColor) return varsOfSeed(fallback(), polarity, scheme);
    want(url);
    const seed = seeds.get(url);
    return varsOfSeed(seed === null || seed === undefined ? fallback() : seed, polarity, scheme);
  }

  /** 이미지의 기준 색상(아직 뽑는 중이거나 이미지가 없으면 fallback) */
  function seedFor(url: string | null | undefined): number {
    if (!url) return fallback();
    want(url);
    return seeds.get(url) ?? fallback();
  }

  /** 리캡 카드의 색 역할. 공유 이미지와 같은 색이어야 하므로 앨범 아트 색 설정과 상관없이 이미지에서 뽑는다 */
  const cardPaintOf = (url: string | null | undefined, tone: CardTone, scheme: StoryScheme) => cardPaintOfSeed(seedFor(url), tone, scheme);

  /** 이미지의 색을 다 뽑으면 끝나는 Promise(그 뒤로 seedFor가 그 색을 돌려준다). 뽑지 못해도 끝난다 */
  const seeded = (url: string | null | undefined): Promise<void> => {
    want(url);
    return url ? seedOf(url).then(() => undefined) : Promise.resolve();
  };

  return { want, varsOf, seedFor, seeded, cardPaintOf };
}
