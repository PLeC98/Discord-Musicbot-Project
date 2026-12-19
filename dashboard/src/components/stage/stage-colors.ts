// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 이야기의 색: 장면 주인공 곡의 아트 색에서 M3(2025 사양) 역할 색을 만들고, 그 가운데 장면이 쓰는 것만 CSS 변수로 낸다.
// 바탕(구멍)은 primary container 계열, 바탕 무늬는 그보다 한 걸음 진하거나 옅은 톤, 테두리와 판은 surface 다

import { Hct, MaterialDynamicColors, SchemeContent, SchemeExpressive, SchemeFidelity, SchemeNeutral, SchemeTonalSpot, SchemeVibrant, TonalPalette, hexFromArgb, type DynamicScheme } from "@material/material-color-utilities";

/** 색 변형. neutral은 아트가 거의 무채색일 때 저절로 */
export type Variant = "tonalspot" | "vibrant" | "expressive" | "fidelity" | "content";
const SCHEMES = { tonalspot: SchemeTonalSpot, vibrant: SchemeVibrant, expressive: SchemeExpressive, fidelity: SchemeFidelity, content: SchemeContent } as const;
/** 이보다 채도가 낮은 아트는 중립 변형(억지로 색을 입히지 않는다) */
const GREY_CHROMA = 12;
/** 변형마다 바탕 채도의 하한 */
const FIELD_CHROMA: Record<Variant, number> = { tonalspot: 40, content: 40, fidelity: 44, expressive: 48, vibrant: 60 };
/** 가라앉힌 바탕의 채도 */
const CALM_CHROMA = 14;
/** 어두운 톤에서 흙빛이 되는 색조 구간(HCT 색조, 도) */
const MUDDY = [50, 115] as const;

export type StageColors = Record<"--field" | "--motif" | "--motif-2" | "--surface" | "--on-surface" | "--muted" | "--accent" | "--on-accent" | "--chip" | "--on-chip" | "--hero" | "--hero-motif" | "--on-hero" | "--line" | "--on-field" | "--on-field-muted" | "--tile" | "--on-tile" | "--tile-muted" | "--band" | "--on-band", string>;

const hex = (argb: number) => hexFromArgb(argb);

// 바탕 팔레트에서 뽑는 톤. 밝은 쪽: 파스텔 면에 한 걸음 진한 무늬. 어두운 쪽: 짙은 색면에 한 걸음 밝은 무늬.
// 노랑, 주황은 어두우면 흙빛(muddy)이라 어두운 쪽에서도 톤을 올려 금빛으로 두고 그 위의 글은 어둡게 한다.
// 무늬는 바탕과 톤 12 차이(흑백으로 봐도 모양이 선다), 둘째 무늬는 그 두 배.
// 큰 공개(hero)는 두 테마 모두 밝고 진한 색면에 어두운 글. 낱장(tile)은 테두리와 판(surface)과 섞이지 않게 테마와 거꾸로 간다
type Tones = { field: number; step: number; hero: number; heroMotif: number; onField: number; onFieldMuted: number; tile: number; onTile: number; tileMuted: number; band: number; onBand: number };
const LIGHT: Tones = { field: 82, step: -12, hero: 74, heroMotif: 80, onField: 12, onFieldMuted: 28, tile: 32, onTile: 97, tileMuted: 84, band: 70, onBand: 10 };
const DARK: Tones = { field: 30, step: 12, hero: 80, heroMotif: 72, onField: 96, onFieldMuted: 84, tile: 92, onTile: 10, tileMuted: 34, band: 46, onBand: 98 };
const MUDDY_DARK: Tones = { ...DARK, field: 52, onField: 8, onFieldMuted: 22 };
// 공유 이미지의 대표 색(vivid): 테두리와 판까지 중간 밝기(요약 카드의 대표 색과 같은 밝기 60)에 어두운 글. 구멍은 한 걸음 진하고 낱장은 짙다.
// 채도는 올리지 않고 체계의 주 팔레트 그대로 쓴다(요약 카드와 같은 색 느낌)
const VIVID: Tones = { field: 50, step: -10, hero: 78, heroMotif: 70, onField: 10, onFieldMuted: 22, tile: 20, onTile: 95, tileMuted: 80, band: 40, onBand: 98 };
// 대표 색의 흙빛 색조(카키, 올리브): 바탕을 올려 맑은 노랑, 연두로 두고 낱장은 밝게 뒤집는다
const VIVID_MUDDY: Tones = { ...VIVID, field: 70, hero: 84, heroMotif: 78, onFieldMuted: 26, tile: 92, onTile: 10, tileMuted: 34, band: 46 };
/** 대표 색에서 흙빛이 되는 색조 구간(도). 중간 밝기라 어두운 쪽보다 넓다 */
const MUDDY_MID = [55, 145] as const;
/** 대표 색 바탕 채도의 상한. Vibrant를 그대로 쓰면 원색처럼 튄다 */
const VIVID_CHROMA_MAX = 48;
/** 아트 채도가 이 값 아래면 그만큼 바탕 채도를 줄인다(칙칙한 아트에서 쨍한 바탕이 나오지 않게), 가장 많이 줄여도 FAINT_SHARE 배 */
const ART_CHROMA_FULL = 48;
const FAINT_SHARE = 0.5;

/** 기억하는 색 짜임 수(장면 수 × 박자 × 테마보다 넉넉히) */
const KEEP = 120;
const made = new Map<string, StageColors>();

/**
 * calm: 채도를 눌러 가라앉힌 바탕(1위 예고처럼 다음 색을 아껴 두는 장면), vivid: 공유 이미지의 대표 색(dark 대신 채도 높은 중간 밝기, 역할 색은 밝은 쪽).
 * 같은 입력이면 같은 객체를 돌려준다(장을 넘길 때마다 다시 셈하지 않는다). 받은 쪽은 고치지 않는다
 */
export function stageColors(seed: number, variant: Variant, dark: boolean, calm = false, vivid = false): StageColors {
  const key = `${seed}:${variant}:${dark}:${calm}:${vivid}`;
  let colors = made.get(key);
  if (!colors) {
    colors = makeStageColors(seed, variant, dark, calm, vivid);
    made.set(key, colors);
    if (made.size > KEEP) made.delete(made.keys().next().value as string);
  }
  return colors;
}

function makeStageColors(seed: number, variant: Variant, dark: boolean, calm: boolean, vivid: boolean): StageColors {
  if (vivid) dark = false;
  const hct = Hct.fromInt(seed);
  const grey = hct.chroma < GREY_CHROMA;
  const Scheme = grey ? SchemeNeutral : SCHEMES[variant];
  const s = new Scheme(hct, dark, 0, "2025") as unknown as DynamicScheme;
  const p = s.primaryPalette as TonalPalette;
  const field = fieldOf(p, hct.chroma, variant, { grey, calm, vivid });
  const tinted = !grey && !calm;
  const muddyMid = tinted && p.hue >= MUDDY_MID[0] && p.hue <= MUDDY_MID[1];
  const t = tonesOf(p.hue, tinted, muddyMid, dark, vivid);
  // 밝은 쪽의 큰 공개는 평소 파스텔보다 채도를 올려 한 단계 화사하게
  const hero = dark || vivid ? field : TonalPalette.fromHueAndChroma(p.hue, Math.max(field.chroma, 64));
  return { ...(vivid ? vividRoles(field, muddyMid) : roleColors(s)), ...fieldColors(field, hero, t) };
}

// 바탕은 역할 색보다 채도를 올린 같은 색조의 팔레트에서 뽑는다(어두운 쪽에서 역할 색 그대로면 탁하다). artChroma: 아트의 채도
function fieldOf(p: TonalPalette, artChroma: number, variant: Variant, { grey, calm, vivid }: { grey: boolean; calm: boolean; vivid: boolean }) {
  const share = Math.min(1, FAINT_SHARE + (1 - FAINT_SHARE) * (artChroma / ART_CHROMA_FULL));
  if (vivid) return TonalPalette.fromHueAndChroma(p.hue, Math.min(VIVID_CHROMA_MAX, p.chroma * share));
  return TonalPalette.fromHueAndChroma(p.hue, grey ? p.chroma : calm ? CALM_CHROMA : Math.max(p.chroma, FIELD_CHROMA[variant]) * share);
}

// 바탕 밝기 짜임. tinted: 회색도 가라앉힌 바탕도 아님, muddyMid: 대표 색에서 판을 올리는 흙빛 색조
function tonesOf(hue: number, tinted: boolean, muddyMid: boolean, dark: boolean, vivid: boolean): Tones {
  if (vivid) return muddyMid ? VIVID_MUDDY : VIVID;
  if (!dark) return LIGHT;
  return tinted && hue >= MUDDY[0] && hue <= MUDDY[1] ? MUDDY_DARK : DARK;
}

function roleColors(s: DynamicScheme) {
  const role = (r: { getArgb(s: DynamicScheme): number }) => hex(r.getArgb(s));
  return {
    "--surface": role(MaterialDynamicColors.surfaceContainer),
    "--on-surface": role(MaterialDynamicColors.onSurface),
    "--muted": role(MaterialDynamicColors.onSurfaceVariant),
    "--accent": role(MaterialDynamicColors.primary),
    "--on-accent": role(MaterialDynamicColors.onPrimary),
    "--chip": role(MaterialDynamicColors.surfaceContainerHighest),
    "--on-chip": role(MaterialDynamicColors.onSurface),
    "--line": role(MaterialDynamicColors.outlineVariant),
  };
}

// 대표 색의 역할 색: 바탕 팔레트에서 테두리와 판을 중간 밝기로, 글과 강조는 짙게. 흙빛 색조는 바탕처럼 판도 올린다
function vividRoles(field: TonalPalette, muddy: boolean) {
  const at = (tone: number) => hex(field.tone(tone));
  const up = muddy ? 20 : 0;
  return { "--surface": at(60 + up), "--on-surface": at(10), "--muted": at(24), "--accent": at(20), "--on-accent": at(95), "--chip": at(Math.min(92, 80 + up)), "--on-chip": at(10), "--line": at(46 + up) };
}

function fieldColors(field: TonalPalette, hero: TonalPalette, t: Tones) {
  return {
    "--field": hex(field.tone(t.field)),
    "--motif": hex(field.tone(t.field + t.step)),
    "--motif-2": hex(field.tone(t.field + t.step * 2)),
    // 1위 같은 큰 공개: 테두리가 물러나고 바탕 전체가 이 색
    "--hero": hex(hero.tone(t.hero)),
    "--hero-motif": hex(hero.tone(t.heroMotif)),
    "--on-hero": hex(field.tone(10)),
    // 바탕 위에 바로 놓는 글(막대 값, 판 밖 이름)
    "--on-field": hex(field.tone(t.onField)),
    "--on-field-muted": hex(field.tone(t.onFieldMuted)),
    // 바탕 위의 낱장(목록 줄, 달 칸, 도장)
    "--tile": hex(field.tone(t.tile)),
    "--on-tile": hex(field.tone(t.onTile)),
    "--tile-muted": hex(field.tone(t.tileMuted)),
    // 낱장 위의 짙은 띠(가수 카드의 머리): 낱장과 밝기가 크게 갈리는 진한 색
    "--band": hex(field.tone(t.band)),
    "--on-band": hex(field.tone(t.onBand)),
  };
}

/** 그림이 없는 장면의 색: 열쇠 글자로 정한 색(같은 열쇠는 늘 같은 색). 흙빛 구간은 건너뛴다 */
export function seedOfText(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const hue = h % 300;
  return Hct.from(hue >= 60 ? hue + 60 : hue, 56, 50).toInt();
}
