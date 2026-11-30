// 이야기 쪽마다의 색: 쪽 그림의 색조를 그 쪽의 색 짜임(어두움, 밝음, 강한 색. rules/palette의 storyColors)으로 만들어 쪽 상자의 --md-*로 깐다.
// 나가는 쪽과 들어오는 쪽의 색이 달라 넘김이 보인다. 색 역할 이름(Tailwind)이 :root의 --md-*를 그대로 가리키므로(style.css의 @theme inline) 상자에 깐 값이 그 안에서 우선한다.
// 색 체계 계산은 무거워(한 번에 수 ms, 휴대폰은 더) 그림, 짜임마다 한 번만 하고 기억한다. 템플릿이 다시 그려질 때마다 계산하면 넘김이 끊긴다.
// 그림이 없거나 아직 색을 뽑는 중이면 운영자 색으로, 앨범아트 색을 껐으면 운영자 색으로 같은 짜임을 만든다

import { reactive } from "vue";
import { seedOf } from "../theme/art.ts";
import { COLORLESS } from "../../../src/rules/art-seed.ts";
import { DEFAULT_SEED, storyColors, type StoryPolarity } from "../../../src/rules/palette.ts";
import { prefs } from "../theme/theme.ts";

const kebab = (name: string) => name.replaceAll("_", "-");
/** 기억하는 색 짜임 수(쪽 수 × 짜임보다 넉넉히) */
const KEEP = 120;
const made = new Map<string, Record<string, string>>();

function varsOfSeed(seed: number, polarity: StoryPolarity): Record<string, string> {
  const key = `${seed}:${polarity}`;
  let vars = made.get(key);
  if (!vars) {
    vars = Object.fromEntries(Object.entries(storyColors(seed, polarity)).map(([name, hex]) => [`--md-${kebab(name)}`, hex]));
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

  /** 그림의 색조로 만든 짜임의 색({ "--md-primary": "#...", ... }) */
  function varsOf(url: string | null | undefined, polarity: StoryPolarity): Record<string, string> {
    if (!url || !prefs.artColor) return varsOfSeed(fallback(), polarity);
    want(url);
    const seed = seeds.get(url);
    // 무채색 그림의 강한 색 짜임은 회색 면이 되어 운영자 색을 빌린다
    return varsOfSeed(seed === null || seed === undefined || (seed === COLORLESS && polarity === "vivid") ? fallback() : seed, polarity);
  }

  return { want, varsOf };
}
