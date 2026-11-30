// 색 체계. 바탕색(seed) 하나로 머티리얼 3의 색 역할 전부를 만든다(2025 규격 = M3 Expressive). 화면(dashboard theme/palette)과
// 봇이 그리는 이미지(ui/system-card)가 같은 계산을 쓴다. 방식은 Tonal Spot: 면은 차분하게 두고 강조색만 살린다(matugen의 기본과 같다).
// 쓸 색이 없으면(흑백 앨범아트, 무채색 임베드 색) 회색 체계(Monochrome). Tonal Spot은 무채색에서도 색상을 계산해 엉뚱한 색(검정 → 분홍, 흰색, 회색 → 청록)을 낸다.
// 브라우저도 쓴다. Node에 기대는 것이 없다

import { Hct, MaterialDynamicColors, SchemeMonochrome, SchemeTonalSpot, TonalPalette, argbFromHex, hexFromArgb, type DynamicScheme } from "@material/material-color-utilities";
import { COLORLESS } from "./art-seed.ts";
import { CHROMA_FLOOR } from "./icon-tones.ts";

/** 운영자 색(임베드 색)이 없을 때의 바탕색(아치 리눅스 파랑) */
const DEFAULT_SEED = argbFromHex("#1793d1");

const roles = new MaterialDynamicColors().allColors;

/** 바탕색(ARGB, COLORLESS면 회색) → 색 역할 이름(primary, on_surface 등)마다 #rrggbb */
function schemeColors(seed: number, dark: boolean): Record<string, string> {
  const hct = Hct.fromInt(seed === COLORLESS ? argbFromHex("#808080") : seed);
  // 둘 다 DynamicScheme이다. 이 패키지의 scheme_*.d.ts는 부모 클래스를 확장자 없이 불러 Node 방식 타입 검사(루트)에서는 그것이 보이지 않는다
  const scheme = (seed === COLORLESS || hct.chroma < CHROMA_FLOOR ? new SchemeMonochrome(hct, dark, 0, "2025") : new SchemeTonalSpot(hct, dark, 0, "2025")) as unknown as DynamicScheme;
  const out: Record<string, string> = {};
  for (const role of roles) out[role.name] = hexFromArgb(scheme.getArgb(role));
  return out;
}

/**
 * 리캡 이야기 쪽과 리캡 카드의 색 짜임. dark는 거의 검은 바탕에 밝은 글자, light는 종이색 바탕에 짙은 글자, vivid는 채도 높은 바탕에 흰 글자.
 * 색조는 그림에서 오고 밝기는 짜임마다 정해 둔 톤이라, 갈색 그림이어도 탁한 중간 밝기가 깔리지 않고 글자 대비가 늘 4.5 이상이다
 */
type StoryPolarity = "dark" | "light" | "vivid";
const STORY_POLARITIES: readonly StoryPolarity[] = ["dark", "light", "vivid"];

/** 짜임마다 톤(HCT tone): 바탕, 글자, 강조, 강조 위 글자, 바탕 장식(scene). 장식 톤은 바탕과 글자 사이에서 글자 쪽과 멀리 두어 글자가 장식 위에 와도 대비가 지켜진다 */
const POLARITY_TONES: Record<StoryPolarity, { bg: number; fg: number; accent: number; onAccent: number; scene: number }> = {
  dark: { bg: 8, fg: 94, accent: 80, onAccent: 18, scene: 32 },
  light: { bg: 96, fg: 12, accent: 42, onAccent: 98, scene: 80 },
  vivid: { bg: 42, fg: 99, accent: 90, onAccent: 22, scene: 26 },
};
/** 강조색의 최소 채도. 그림의 채도가 낮아도 강조는 살린다(무채색 그림은 회색 그대로) */
const ACCENT_CHROMA = 48;
/** 바탕의 채도: dark, light는 살짝 물든 정도, vivid는 강조와 같이 */
const TINT_CHROMA = 14;

/**
 * 바탕색(ARGB) → 짜임의 색 역할(schemeColors와 같은 이름). 이야기 쪽이 쓰는 primary_container(바탕), on_primary_container(글자),
 * primary, secondary, tertiary(강조)를 짜임의 톤으로 바꾸고, 바탕 장식 색 scene, scene_alt 를 더한다. 나머지(버튼 등)는 짜임의 밝기에 맞는 체계 그대로다
 */
function storyColors(seed: number, polarity: StoryPolarity): Record<string, string> {
  const colorless = seed === COLORLESS || Hct.fromInt(seed).chroma < CHROMA_FLOOR;
  const hue = colorless ? 0 : Hct.fromInt(seed).hue;
  const chroma = colorless ? 0 : Math.max(ACCENT_CHROMA, Hct.fromInt(seed).chroma);
  const tone = POLARITY_TONES[polarity];
  const main = TonalPalette.fromHueAndChroma(hue, chroma);
  const tint = TonalPalette.fromHueAndChroma(hue, colorless ? 0 : polarity === "vivid" ? chroma : TINT_CHROMA);
  const second = TonalPalette.fromHueAndChroma((hue + 60) % 360, colorless ? 0 : chroma);
  const third = TonalPalette.fromHueAndChroma((hue + 300) % 360, colorless ? 0 : chroma);
  const hex = (palette: TonalPalette, t: number) => hexFromArgb(palette.tone(t));
  return {
    ...schemeColors(seed, polarity !== "light"),
    primary_container: hex(tint, tone.bg),
    on_primary_container: hex(main, tone.fg),
    primary: hex(main, tone.accent),
    on_primary: hex(main, tone.onAccent),
    secondary: hex(second, tone.accent),
    tertiary: hex(third, tone.accent),
    scene: hex(main, tone.scene),
    scene_alt: hex(second, tone.scene),
  };
}

export { DEFAULT_SEED, STORY_POLARITIES, schemeColors, storyColors };
export type { StoryPolarity };
