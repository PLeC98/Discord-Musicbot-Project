// 이야기 쪽마다의 색: 쪽 그림의 색으로 대시보드의 지금 모드(어두움, 밝음) 체계를 만들고, 그 쪽 바탕의 층(면 역할. rules/palette의 storyColors)을 골라 쪽 상자의 --md-*로 깐다.
// 모드를 바꾸면 다시 만든다.
// 체계 변형(Tonal Spot, Vibrant, Expressive)은 리캡마다 하나다. 나가는 쪽과 들어오는 쪽의 색이 달라 넘김이 보인다.
// 색 역할 이름(Tailwind)이 :root의 --md-*를 그대로 가리키므로(style.css의 @theme inline) 상자에 깐 값이 그 안에서 우선한다.
// 색 체계 계산은 무거워(한 번에 수 ms, 휴대폰은 더) 그림, 짜임, 변형마다 한 번만 하고 기억한다. 템플릿이 다시 그려질 때마다 계산하면 넘김이 끊긴다.
// 그림이 없거나 아직 색을 뽑는 중이거나 앨범아트 색을 껐으면 운영자 색으로 만든다. 무채색 그림은 회색 체계(storyColors의 규칙)

import { reactive } from "vue";
import { seedOf } from "../theme/art.ts";
import { DEFAULT_SEED, storyColors, type StoryPolarity, type StoryScheme } from "../../../src/rules/palette.ts";
import { dark, prefs } from "../theme/theme.ts";

const kebab = (name: string) => name.replaceAll("_", "-");
/** 기억하는 색 짜임 수(쪽 수 × 짜임보다 넉넉히) */
const KEEP = 120;
const made = new Map<string, Record<string, string>>();

function varsOfSeed(seed: number, polarity: StoryPolarity, scheme: StoryScheme): Record<string, string> {
  const key = `${seed}:${polarity}:${scheme}:${dark.value ? "dark" : "light"}`;
  let vars = made.get(key);
  if (!vars) {
    vars = Object.fromEntries(Object.entries(storyColors(seed, polarity, dark.value, scheme)).map(([name, hex]) => [`--md-${kebab(name)}`, hex]));
    made.set(key, vars);
    if (made.size > KEEP) made.delete(made.keys().next().value as string);
  }
  return vars;
}

export function useStoryPalette(fallback: () => number = () => DEFAULT_SEED) {
  const seeds = reactive(new Map<string, number | null>());

  /** 그림의 색을 미리 뽑아 둔다 */
  function want(url: string | null | undefined) {
    if (!url || seeds.has(url)) return;
    seeds.set(url, null);
    void seedOf(url).then((seed) => seeds.set(url, seed));
  }

  /** 그림의 색으로 만든 짜임의 색({ "--md-primary": "#...", ... }) */
  function varsOf(url: string | null | undefined, polarity: StoryPolarity, scheme: StoryScheme): Record<string, string> {
    if (!url || !prefs.artColor) return varsOfSeed(fallback(), polarity, scheme);
    want(url);
    const seed = seeds.get(url);
    return varsOfSeed(seed === null || seed === undefined ? fallback() : seed, polarity, scheme);
  }

  return { want, varsOf };
}
