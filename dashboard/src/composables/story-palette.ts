// 이야기 쪽마다의 색: 쪽 그림에서 뽑은 색 체계를 그 쪽 상자의 --md-*로 깐다. 나가는 쪽과 들어오는 쪽의 색이 달라 넘김이 보인다.
// 색 역할 이름(Tailwind)이 :root의 --md-*를 그대로 가리키므로(style.css의 @theme inline) 상자에 깐 값이 그 안에서 우선한다.
// 그림이 없거나, 아직 색을 뽑는 중이거나, 앨범아트 색을 껐으면 빈 값(전역 색을 물려받는다)

import { reactive } from "vue";
import { seedOf } from "../theme/art.ts";
import { paletteOf } from "../theme/palette.ts";
import { dark, prefs } from "../theme/theme.ts";

export function useStoryPalette() {
  const seeds = reactive(new Map<string, number | null>());

  /** 그림의 색을 미리 뽑아 둔다 */
  function want(url: string | null | undefined) {
    if (!url || seeds.has(url)) return;
    seeds.set(url, null);
    void seedOf(url).then((seed) => seeds.set(url, seed));
  }

  /** 그림의 색 체계({ "--md-primary": "#...", ... }). 아직 없으면 빈 값 */
  function varsOf(url: string | null | undefined): Record<string, string> {
    if (!url || !prefs.artColor) return {};
    want(url);
    const seed = seeds.get(url);
    return seed === null || seed === undefined ? {} : paletteOf(seed, dark.value);
  }

  return { want, varsOf };
}
