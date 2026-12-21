// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 색 체계. 바탕색(seed) 하나로 머티리얼 3의 색 역할 전부를 만든다(2025 규격 = M3 Expressive). 화면(dashboard theme/palette)과
// 봇이 그리는 이미지(ui/system-card)가 같은 계산을 쓴다. 방식은 Tonal Spot: 면은 차분하게 두고 강조색만 살린다(matugen의 기본과 같다).
// 쓸 색이 없으면(흑백 앨범 아트, 무채색 임베드 색) 회색 체계(Monochrome). Tonal Spot은 무채색에서도 색상을 계산해 엉뚱한 색(검정 → 분홍, 흰색, 회색 → 청록)을 낸다.
// 브라우저도 쓴다. Node에 기대는 것이 없다

import { Hct, MaterialDynamicColors, SchemeExpressive, SchemeMonochrome, SchemeTonalSpot, SchemeVibrant, TonalPalette, argbFromHex, hexFromArgb, type DynamicScheme } from "@material/material-color-utilities";
import { COLORLESS } from "./art-seed.ts";
import { CHROMA_FLOOR } from "./icon-tones.ts";

/** 운영자 색(임베드 색)이 없을 때의 바탕색(아치 리눅스 파랑) */
const DEFAULT_SEED = argbFromHex("#1793d1");

const allRoles = new MaterialDynamicColors().allColors;

/** 바탕색(ARGB, COLORLESS면 회색) → 색 역할 이름(primary, on_surface 등)마다 #rrggbb */
function schemeColors(seed: number, dark: boolean): Record<string, string> {
  const hct = Hct.fromInt(seed === COLORLESS ? argbFromHex("#808080") : seed);
  // 둘 다 DynamicScheme이다. 이 패키지의 scheme_*.d.ts는 부모 클래스를 확장자 없이 import해 Node 방식 타입 검사(루트)에서는 그것이 보이지 않는다
  const scheme = (seed === COLORLESS || hct.chroma < CHROMA_FLOOR ? new SchemeMonochrome(hct, dark, 0, "2025") : new SchemeTonalSpot(hct, dark, 0, "2025")) as unknown as DynamicScheme;
  const out: Record<string, string> = {};
  for (const role of allRoles) out[role.name] = hexFromArgb(scheme.getArgb(role));
  return out;
}

/**
 * 리캡 이야기 페이지 배경의 층. 대시보드와 같이 지금 모드(어두움, 밝음)의 체계에서 면 역할만 배경으로 쓴다(M3: 넓은 면은 surface, container는 버튼 같은 앞 요소의 채움).
 * 이웃한 페이지가 다른 층이라 넘김이 보인다. 색은 배경이 아니라 장식, 숫자, 이미지 같은 앞 요소가 낸다
 */
type StoryPolarity = "surface" | "low" | "high";
const STORY_POLARITIES: readonly StoryPolarity[] = ["surface", "low", "high"];
const SURFACE_OF: Record<StoryPolarity, string> = { surface: "surface", low: "surface_container_low", high: "surface_container_high" };

/** 리캡 카드(공유 이미지)의 배경. vivid는 채도 높은 중간 밝기, dark, light는 그 모드의 밝기(역할의 밝기는 cardPaint) */
type CardTone = "vivid" | "dark" | "light";

/** 체계 변형(M3의 Tonal Spot, Vibrant, Expressive). 리캡마다 하나를 골라 같은 이미지여도 기간마다 색 느낌이 달라진다. 원색을 그대로 쓰는 Fidelity, Content는 역할 짝의 대비가 깨져 쓰지 않는다 */
type StoryScheme = "tonalSpot" | "vibrant" | "expressive";
const STORY_SCHEMES: readonly StoryScheme[] = ["tonalSpot", "vibrant", "expressive"];
const SCHEME_OF = { tonalSpot: SchemeTonalSpot, vibrant: SchemeVibrant, expressive: SchemeExpressive } as const;

/** 면 배경 위 장식 후보(차례로, 글자와 대비가 4.5 이상인 앞의 둘을 쓴다). 색 있는 컨테이너가 앞이라 대비가 되면 색이 장식에 실린다 */
const SURFACE_SCENES = ["primary_container", "tertiary_container", "secondary_container", "outline_variant", "surface_container_highest"];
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

// 바탕색(ARGB) → 체계의 역할 전부에, 이야기와 카드가 배경, 글자, 강조로 쓰는 primary_container, on_primary_container, primary 자리를 roles로 바꿔 넣고
// 배경 장식 색 scene, scene_alt(글자와 대비가 지켜지는 후보)와 전체를 덮는 무늬의 scene_muted를 더한다. 무채색이면 체계 변형과 상관없이 Monochrome(schemeColors와 같은 규칙)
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

/** 이야기 페이지의 색. dark: 대시보드가 지금 어두운 모드다 */
function storyColors(seed: number, polarity: StoryPolarity, dark: boolean, variant: StoryScheme = "tonalSpot"): Record<string, string> {
  return colorsOf(seed, dark, variant, { bg: SURFACE_OF[polarity], fg: "on_surface", accent: "primary", scenes: SURFACE_SCENES });
}

/**
 * 리캡 카드(공유 이미지)의 색 역할. 체계의 색조 팔레트(주, 보조, 제3, 중립)에서 밝기만 골라 여러 색조를 같이 쓴다(한 역할 쌍만 쓰면 거의 단색이 된다).
 * field: 배경, blobs: 배경에 번지는 색 셋, ink: 배경 위 글자(채운 띠 안 글자는 field), display: 거대한 기간 글자(큰 글자라 대비 3 이상), hot: 강조 면(1위 받침판, 청취 시간 모양), onHot: 그 위 글자,
 * panel: 목록 블록, onPanel: 그 안의 이름, panelSoft: 그 안의 머리글과 순위, panelHot: 그 안의 1위 번호(강조색을 블록 위 대비에 맞춘 것), paper: 숫자 칸과 라벨 띠, 주변 이미지의 테두리(글자는 ink), empty, emptyMark: 이미지 없는 자리의 면과 음표
 */
type CardPaint = { field: string; blobs: [string, string, string]; ink: string; display: string; hot: string; onHot: string; panel: string; onPanel: string; panelSoft: string; panelHot: string; paper: string; empty: string; emptyMark: string };

/** 카드 글자의 최소 대비(배경 위, 블록 안, 강조 면 위 모두)와 거대한 글자의 최소 대비(WCAG 큰 글자) */
const CARD_CONTRAST = 4.5;
const DISPLAY_CONTRAST = 3;
/** 어두운 밝기에서 흙빛이 되는 색조 구간(HCT 색조, 도)과 어두운 역할로 보는 밝기의 상한 */
const MUDDY = [60, 120] as const;
const DARK_TONE = 40;
/** 맞은편 색조 팔레트의 채도 */
const OPPOSITE_CHROMA = 40;
/** 대표 색, 밝은 배경에서 팔레트 채도의 상한. Vibrant(74)를 그대로 쓰면 원색처럼 튄다 */
const CARD_CHROMA_MAX = 48;
/** 보조, 제3 팔레트가 주 색조에서 벗어날 수 있는 폭(도). Expressive의 제3은 맞은편 가까이 돌아가 배경과 부딪힌다 */
const HUE_REACH = 75;
/** 아트 채도가 이 값 아래면 그만큼 카드 채도를 줄인다(칙칙한 아트에서 쨍한 카드가 나오지 않게), 가장 많이 줄여도 FAINT_SHARE 배 */
const ART_CHROMA_FULL = 48;
const FAINT_SHARE = 0.5;
/** 대표 색 배경에서 흙빛(카키, 올리브)이 되는 색조 구간(도)과 그 배경, 번짐을 올리는 밝기(맑은 노랑, 연두로) */
const MUDDY_MID = [55, 145] as const;
const MUDDY_LIFT = 20;
/** 팔레트 이름: p 주, s 보조, t 제3, n 중립 */
type Tone = [palette: "p" | "s" | "t" | "n", tone: number];
/** 배경마다 역할의 밝기. vivid는 채도 높은 중간 밝기 배경에 어두운 글자, dark는 어두운 배경에 밝은 글자, light는 밝은 배경에 어두운 글자 */
const PAINT_TONES: Record<CardTone, Record<Exclude<keyof CardPaint, "blobs" | "panelHot">, Tone> & { blobs: [Tone, Tone, Tone] }> = {
  vivid: {
    field: ["p", 60],
    blobs: [
      ["t", 60],
      ["s", 56],
      ["p", 50],
    ],
    ink: ["p", 10],
    display: ["p", 95],
    hot: ["t", 80],
    onHot: ["t", 10],
    panel: ["p", 20],
    onPanel: ["p", 95],
    panelSoft: ["p", 80],
    paper: ["p", 95],
    empty: ["p", 30],
    emptyMark: ["p", 80],
  },
  dark: {
    field: ["n", 10],
    blobs: [
      ["p", 25],
      ["t", 22],
      ["s", 20],
    ],
    ink: ["n", 95],
    display: ["p", 80],
    hot: ["p", 70],
    onHot: ["p", 10],
    panel: ["p", 30],
    onPanel: ["p", 95],
    panelSoft: ["p", 80],
    paper: ["n", 20],
    empty: ["p", 40],
    emptyMark: ["p", 90],
  },
  light: {
    field: ["n", 95],
    blobs: [
      ["p", 85],
      ["t", 90],
      ["s", 90],
    ],
    ink: ["p", 10],
    display: ["p", 40],
    hot: ["p", 70],
    onHot: ["p", 10],
    panel: ["p", 30],
    onPanel: ["p", 98],
    panelSoft: ["p", 85],
    paper: ["n", 100],
    empty: ["p", 40],
    emptyMark: ["p", 90],
  },
};

// 체계의 팔레트를 카드에 맞게 누른다: 아트가 칙칙하면 채도를 그만큼 줄이고, 대표 색, 밝은 배경은 채도 상한을 두고,
// 보조, 제3의 색조는 주 색조에서 HUE_REACH 안으로 당긴다(체계 변형이 주는 차이는 채도와 색조 폭으로 남는다)
function tamed(scheme: DynamicScheme, artChroma: number, tone: CardTone): Record<Tone[0], TonalPalette> {
  const share = Math.min(1, FAINT_SHARE + (1 - FAINT_SHARE) * (artChroma / ART_CHROMA_FULL));
  const max = tone === "dark" ? Infinity : CARD_CHROMA_MAX;
  const p = scheme.primaryPalette;
  const tame = (palette: TonalPalette, near: boolean) => {
    const turn = ((palette.hue - p.hue + 540) % 360) - 180;
    const hue = near && Math.abs(turn) > HUE_REACH ? (p.hue + Math.sign(turn) * HUE_REACH + 360) % 360 : palette.hue;
    return TonalPalette.fromHueAndChroma(hue, Math.min(max, palette.chroma * share));
  };
  return { p: tame(p, false), s: tame(scheme.secondaryPalette, true), t: tame(scheme.tertiaryPalette, true), n: scheme.neutralPalette };
}

/** 리캡 카드의 색. 글자 역할은 깔리는 면 모두와 대비가 CARD_CONTRAST 이상이 될 때까지 밝기를 끝쪽으로 민다. 무채색이면 회색 체계(schemeColors와 같은 규칙) */
function cardPaint(seed: number, tone: CardTone, variant: StoryScheme = "tonalSpot"): CardPaint {
  const hct = Hct.fromInt(seed === COLORLESS ? argbFromHex("#808080") : seed);
  const colorless = seed === COLORLESS || hct.chroma < CHROMA_FLOOR;
  const Scheme = colorless ? SchemeMonochrome : SCHEME_OF[variant];
  const scheme = new Scheme(hct, tone === "dark", 0, "2025") as unknown as DynamicScheme;
  // 노랑, 연두 색조는 어두운 밝기에서 흙빛(올리브, 갈색)이 되고 체계의 다른 팔레트도 색조가 가까워, 어두운 역할은 맞은편 색조(남색 쪽)에서 가져온다
  const muddy = !colorless && hct.hue >= MUDDY[0] && hct.hue <= MUDDY[1];
  const palettes = colorless ? { p: scheme.primaryPalette, s: scheme.secondaryPalette, t: scheme.tertiaryPalette, n: scheme.neutralPalette } : tamed(scheme, hct.chroma, tone);
  const opposite = TonalPalette.fromHueAndChroma((hct.hue + 180) % 360, OPPOSITE_CHROMA);
  // 대표 색 배경의 흙빛 색조는 중간 밝기에서 카키, 올리브가 되어 배경과 번짐만 밝기를 올린다
  const lift = !colorless && tone === "vivid" && hct.hue >= MUDDY_MID[0] && hct.hue <= MUDDY_MID[1] ? MUDDY_LIFT : 0;
  const pick = ([name, t]: Tone) => (muddy && name !== "n" && t <= DARK_TONE ? opposite : palettes[name]);
  const at = ([name, t]: Tone) => hexFromArgb(pick([name, t]).tone(t));
  const atLifted = ([name, t]: Tone) => at([name, Math.min(90, t + lift)]);
  // 글자: 밝기를 끝(어두운 글자는 0, 밝은 글자는 100) 쪽으로 2씩 옮기며 모든 면과의 대비를 맞춘다
  const readable = (role: Tone, under: string[], min = CARD_CONTRAST) => {
    const palette = pick(role);
    const ok = (t: number) => under.every((hex) => contrastOf(hexFromArgb(palette.tone(t)), hex) >= min);
    // 정한 쪽 끝까지 가도 대비가 모자라면(중간 밝기의 회색 배경 등) 반대쪽에서 찾는다
    for (const step of role[1] < 50 ? [-2, 2] : [2, -2]) {
      for (let t = role[1]; t >= 0 && t <= 100; t += step) if (ok(t)) return hexFromArgb(palette.tone(t));
    }
    return hexFromArgb(palette.tone(role[1] < 50 ? 0 : 100));
  };
  const T = PAINT_TONES[tone];
  const field = atLifted(T.field);
  const blobs = T.blobs.map(atLifted) as [string, string, string];
  const hot = at(T.hot);
  const panel = at(T.panel);
  const paper = at(T.paper);
  return {
    field,
    blobs,
    ink: readable(T.ink, [field, ...blobs, paper]),
    display: readable(T.display, [field, ...blobs], DISPLAY_CONTRAST),
    hot,
    onHot: readable(T.onHot, [hot]),
    panel,
    onPanel: readable(T.onPanel, [panel]),
    panelSoft: readable(T.panelSoft, [panel]),
    panelHot: readable(T.hot, [panel]),
    paper,
    empty: at(T.empty),
    emptyMark: at(T.emptyMark),
  };
}

export { CARD_CONTRAST, DEFAULT_SEED, STORY_POLARITIES, STORY_SCHEMES, cardPaint, contrastOf, schemeColors, storyColors };
export type { CardPaint, CardTone, StoryPolarity, StoryScheme };
