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
 * 리캡 이야기 쪽과 리캡 카드의 색 짜임. 모두 머티리얼 3 체계(2025 규격)의 역할 짝이다: dark는 어두운 체계의 면(surface, on_surface),
 * light는 밝은 체계의 면, vivid는 밝은 체계의 primary_container 짝. 어두운 체계의 primary_container는 2025 규격의 Vibrant, Expressive에서 밝아져 장식과 글자 대비를 지킬 역할이 없어 쓰지 않는다.
 * 역할 짝은 체계가 대비를 지킨다(바탕과 글자 6 이상). 바탕 장식(scene, scene_alt)도 글자와 대비가 지켜지는 역할이다
 */
type StoryPolarity = "dark" | "light" | "vivid";
const STORY_POLARITIES: readonly StoryPolarity[] = ["dark", "light", "vivid"];

/** 체계 변형(M3의 Tonal Spot, Vibrant, Expressive). 리캡마다 하나를 골라 같은 그림이어도 기간마다 색 느낌이 달라진다. 원색을 그대로 쓰는 Fidelity, Content는 역할 짝의 대비가 깨져 쓰지 않는다 */
type StoryScheme = "tonalSpot" | "vibrant" | "expressive";
const STORY_SCHEMES: readonly StoryScheme[] = ["tonalSpot", "vibrant", "expressive"];
const SCHEME_OF = { tonalSpot: SchemeTonalSpot, vibrant: SchemeVibrant, expressive: SchemeExpressive } as const;

/** 짜임마다 바탕, 글자, 강조의 역할과 장식 후보(차례로, 글자와 대비가 4.5 이상인 앞의 둘을 쓴다. 회색 체계는 컨테이너 밝기가 색 있는 체계와 뒤집혀 하나로 정해 두지 않는다) */
const ROLES_OF: Record<StoryPolarity, { dark: boolean; bg: string; fg: string; accent: string; scenes: string[] }> = {
  dark: { dark: true, bg: "surface", fg: "on_surface", accent: "primary", scenes: ["secondary_container", "outline_variant", "surface_container_highest"] },
  light: { dark: false, bg: "surface", fg: "on_surface", accent: "primary", scenes: ["secondary_container", "outline_variant", "surface_container_highest"] },
  vivid: { dark: false, bg: "primary_container", fg: "on_primary_container", accent: "on_primary_container", scenes: ["secondary_container", "surface", "primary_fixed_dim", "tertiary_container", "surface_container_highest"] },
};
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

/**
 * 바탕색(ARGB) → 짜임의 색 역할(schemeColors와 같은 이름). 이야기 쪽과 카드가 쓰는 primary_container(바탕), on_primary_container(글자),
 * primary(강조) 자리에 짜임의 역할을 넣고, 바탕 장식 색 scene, scene_alt를 더한다. 나머지(버튼 등)는 그 체계 그대로다.
 * 무채색이면 체계 변형과 상관없이 Monochrome(schemeColors와 같은 규칙)
 */
function storyColors(seed: number, polarity: StoryPolarity, variant: StoryScheme = "tonalSpot"): Record<string, string> {
  const roles = ROLES_OF[polarity];
  const hct = Hct.fromInt(seed === COLORLESS ? argbFromHex("#808080") : seed);
  const colorless = seed === COLORLESS || hct.chroma < CHROMA_FLOOR;
  const Scheme = colorless ? SchemeMonochrome : SCHEME_OF[variant];
  const scheme = new Scheme(hct, roles.dark, 0, "2025") as unknown as DynamicScheme;
  const all: Record<string, string> = {};
  for (const role of allRoles) all[role.name] = hexFromArgb(scheme.getArgb(role));
  const fg = all[roles.fg] as string;
  const scenes = roles.scenes.map((name) => all[name] as string).filter((hex) => contrastOf(hex, fg) >= SCENE_CONTRAST);
  const bg = all[roles.bg] as string;
  return {
    ...all,
    primary_container: bg,
    on_primary_container: fg,
    primary: all[roles.accent] as string,
    scene: scenes[0] ?? bg,
    scene_alt: scenes[1] ?? scenes[0] ?? bg,
  };
}

export { DEFAULT_SEED, STORY_POLARITIES, STORY_SCHEMES, schemeColors, storyColors };
export type { StoryPolarity, StoryScheme };
