// 색 체계. 바탕색(seed) 하나로 머티리얼 3의 색 역할 전부를 만든다(2025 규격 = M3 Expressive). 화면(dashboard theme/palette)과
// 봇이 그리는 이미지(ui/system-card)가 같은 계산을 쓴다. 방식은 Tonal Spot: 면은 차분하게 두고 강조색만 살린다(matugen의 기본과 같다).
// 쓸 색이 없으면(흑백 앨범아트, 무채색 임베드 색) 회색 체계(Monochrome). Tonal Spot은 무채색에서도 색상을 계산해 엉뚱한 색(검정 → 분홍, 흰색, 회색 → 청록)을 낸다.
// 브라우저도 쓴다. Node에 기대는 것이 없다

import { Hct, MaterialDynamicColors, SchemeExpressive, SchemeMonochrome, SchemeTonalSpot, SchemeVibrant, argbFromHex, hexFromArgb, type DynamicScheme } from "@material/material-color-utilities";
import { COLORLESS } from "./art-seed.ts";
import { CHROMA_FLOOR } from "./icon-tones.ts";

/** 운영자 색(임베드 색)이 없을 때의 바탕색(아치 리눅스 파랑) */
const DEFAULT_SEED = argbFromHex("#1793d1");

const allRoles = new MaterialDynamicColors().allColors;

/** 바탕색(ARGB, COLORLESS면 회색) → 색 역할 이름(primary, on_surface 등)마다 #rrggbb */
function schemeColors(seed: number, dark: boolean): Record<string, string> {
  const hct = Hct.fromInt(seed === COLORLESS ? argbFromHex("#808080") : seed);
  // 둘 다 DynamicScheme이다. 이 패키지의 scheme_*.d.ts는 부모 클래스를 확장자 없이 불러 Node 방식 타입 검사(루트)에서는 그것이 보이지 않는다
  const scheme = (seed === COLORLESS || hct.chroma < CHROMA_FLOOR ? new SchemeMonochrome(hct, dark, 0, "2025") : new SchemeTonalSpot(hct, dark, 0, "2025")) as unknown as DynamicScheme;
  const out: Record<string, string> = {};
  for (const role of allRoles) out[role.name] = hexFromArgb(scheme.getArgb(role));
  return out;
}

/**
 * 리캡 이야기 쪽 바탕의 층. 대시보드와 같이 지금 모드(어두움, 밝음)의 체계에서 면 역할만 바탕으로 쓴다(M3: 넓은 면은 surface, container는 버튼 같은 앞 요소의 채움).
 * 이웃한 쪽이 다른 층이라 넘김이 보인다. 색은 바탕이 아니라 장식, 숫자, 그림 같은 앞 요소가 낸다
 */
type StoryPolarity = "surface" | "low" | "high";
const STORY_POLARITIES: readonly StoryPolarity[] = ["surface", "low", "high"];
const SURFACE_OF: Record<StoryPolarity, string> = { surface: "surface", low: "surface_container_low", high: "surface_container_high" };

/** 리캡 카드(공유 그림)의 바탕. vivid는 밝은 체계의 primary_container 짝(카드만, 쪽에는 쓰지 않는다), dark, light는 그 모드의 면 */
type CardTone = "vivid" | "dark" | "light";

/** 체계 변형(M3의 Tonal Spot, Vibrant, Expressive). 리캡마다 하나를 골라 같은 그림이어도 기간마다 색 느낌이 달라진다. 원색을 그대로 쓰는 Fidelity, Content는 역할 짝의 대비가 깨져 쓰지 않는다 */
type StoryScheme = "tonalSpot" | "vibrant" | "expressive";
const STORY_SCHEMES: readonly StoryScheme[] = ["tonalSpot", "vibrant", "expressive"];
const SCHEME_OF = { tonalSpot: SchemeTonalSpot, vibrant: SchemeVibrant, expressive: SchemeExpressive } as const;

/** 면 바탕 위 장식 후보(차례로, 글자와 대비가 4.5 이상인 앞의 둘을 쓴다). 색 있는 컨테이너가 앞이라 대비가 되면 색이 장식에 실린다 */
const SURFACE_SCENES = ["primary_container", "tertiary_container", "secondary_container", "outline_variant", "surface_container_highest"];
/** 카드 vivid 바탕 위 장식 후보 */
const VIVID_SCENES = ["secondary_container", "surface", "primary_fixed_dim", "tertiary_container", "surface_container_highest"];
/** 화면 전체를 덮는 무늬(점 격자, 줄무늬)의 차분한 색 후보. 글 뒤에 깔리므로 색 있는 컨테이너는 쓰지 않는다 */
const MUTED_SCENES = ["surface_container_highest", "outline_variant", "surface_container_high"];
/** 장식 위 글자의 최소 대비 */
const SCENE_CONTRAST = 4.5;

// 두 색(#rrggbb)의 대비(WCAG)
function contrastOf(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

// 바탕색(ARGB) → 체계의 역할 전부에, 이야기와 카드가 바탕, 글자, 강조로 쓰는 primary_container, on_primary_container, primary 자리를 roles로 바꿔 넣고
// 바탕 장식 색 scene, scene_alt(글자와 대비가 지켜지는 후보)와 전체를 덮는 무늬의 scene_muted를 더한다. 무채색이면 체계 변형과 상관없이 Monochrome(schemeColors와 같은 규칙)
function colorsOf(seed: number, dark: boolean, variant: StoryScheme, roles: { bg: string; fg: string; accent: string; scenes: string[] }): Record<string, string> {
  const hct = Hct.fromInt(seed === COLORLESS ? argbFromHex("#808080") : seed);
  const colorless = seed === COLORLESS || hct.chroma < CHROMA_FLOOR;
  const Scheme = colorless ? SchemeMonochrome : SCHEME_OF[variant];
  const scheme = new Scheme(hct, dark, 0, "2025") as unknown as DynamicScheme;
  const all: Record<string, string> = {};
  for (const role of allRoles) all[role.name] = hexFromArgb(scheme.getArgb(role));
  const fg = all[roles.fg] as string;
  const bg = all[roles.bg] as string;
  const readable = (names: string[]) =>
    names
      .filter((name) => name !== roles.bg)
      .map((name) => all[name] as string)
      .filter((hex) => contrastOf(hex, fg) >= SCENE_CONTRAST);
  const scenes = readable(roles.scenes);
  const muted = readable(MUTED_SCENES);
  return { ...all, primary_container: bg, on_primary_container: fg, primary: all[roles.accent] as string, scene: scenes[0] ?? bg, scene_alt: scenes[1] ?? scenes[0] ?? bg, scene_muted: muted[0] ?? scenes[0] ?? bg };
}

/** 이야기 쪽의 색. dark: 대시보드가 지금 어두운 모드다 */
function storyColors(seed: number, polarity: StoryPolarity, dark: boolean, variant: StoryScheme = "tonalSpot"): Record<string, string> {
  return colorsOf(seed, dark, variant, { bg: SURFACE_OF[polarity], fg: "on_surface", accent: "primary", scenes: SURFACE_SCENES });
}

/** 리캡 카드의 색 */
function cardColors(seed: number, tone: CardTone, variant: StoryScheme = "tonalSpot"): Record<string, string> {
  if (tone === "vivid") return colorsOf(seed, false, variant, { bg: "primary_container", fg: "on_primary_container", accent: "on_primary_container", scenes: VIVID_SCENES });
  return colorsOf(seed, tone === "dark", variant, { bg: "surface", fg: "on_surface", accent: "primary", scenes: SURFACE_SCENES });
}

export { DEFAULT_SEED, STORY_POLARITIES, STORY_SCHEMES, cardColors, schemeColors, storyColors };
export type { CardTone, StoryPolarity, StoryScheme };
