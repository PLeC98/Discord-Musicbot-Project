// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 디스코드 /recap의 가로 리캡 이미지 두 장의 배치. 디스코드는 갤러리 한 장의 높이를 약 320 ~ 350px로 제한해 세로 그림은 작게 보이고 옆이 빈다.
// 모든 기기에서 폭을 채우도록 위는 2:1, 아래는 3:1로 나눈다. 내용과 겉모습은 세로 카드(recap-card-layout)와 같고 자리만 가로로 다시 놓는다.
// 위: 왼쪽에 1위 이미지(받침판, 주변 이미지 둘, 성향 배지)와 서명, 오른쪽에 머리(누구의 띠, 기간)와 1위 곡 이름(둘을 묶어 세로 가운데).
// 아래: 많이 들은 곡과 가수 목록 패널을 나란히 두고 오른쪽 끝에 숫자 칸 둘(총 청취 시간, 장르)을 세로로 쌓는다.
// 어느 목록도 STRIP_MIN 줄이 안 되면 아래 이미지는 없고(위 이미지의 1위 곡과 겹치는 한두 줄뿐이기 때문이다) 숫자 칸은 위 이미지의 오른쪽 아래에 둔다

import type { ShapeName } from "./recap-shapes.ts";
import type { Box, CardArt, CardLayout, CardList, CardStat } from "./recap-card-layout.ts";

/** 위 이미지(2:1)와 아래 이미지(3:1)의 크기(px) */
const WIDE = { width: 1600, height: 800 } as const;
const STRIP = { width: 1600, height: 533 } as const;
/** 바탕을 꾸미는 모양(세로 카드의 CARD_DECOR와 같은 뜻, 이미지마다 따로) */
const WIDE_DECOR: ReadonlyArray<{ shape: ShapeName; cx: number; cy: number; size: number; rotate: number; blob: 0 | 1 | 2 }> = [
  { shape: "cookie9", cx: 1540, cy: 60, size: 620, rotate: 12, blob: 0 },
  { shape: "flower", cx: 60, cy: 760, size: 520, rotate: -8, blob: 1 },
];
const STRIP_DECOR: ReadonlyArray<{ shape: ShapeName; cx: number; cy: number; size: number; rotate: number; blob: 0 | 1 | 2 }> = [{ shape: "clover4", cx: 1560, cy: 480, size: 520, rotate: 20, blob: 2 }];

/** 위 이미지의 짜임. 세로 카드에서 이름이 같은 칸과 뜻이 같다 */
type WideTop = Pick<CardLayout, "title" | "period" | "hero" | "orbit" | "badge" | "caption" | "stats" | "footer">;
/** 아래 이미지의 짜임: 목록 패널(곡, 가수 순서, 있는 것만)과 숫자 칸 */
type WideStrip = { lists: CardList[]; stats: CardStat[] };

/** 배치에 쓰는 값(세로 카드의 CardLayoutInput과 같다) */
type WideInput = { songs: number; artists: number; hero: boolean; orbit: number; stats: number; badge: boolean; brand: boolean };

/** 목록 한 열의 줄 수 상한, 아래 이미지를 낼 가장 긴 목록의 하한 */
const STRIP_ROWS = 5;
const STRIP_MIN = 3;

const PAD = 64;
/** 왼쪽 1위 이미지: 가운데 x, 한 변, 받침판 비율 */
const HERO_CX = 400;
const HERO = 440;
const PLATE = 1.22;
/** 오른쪽 글 칸: 왼쪽 끝과 폭 */
const RIGHT_X = 780;
const RIGHT_W = WIDE.width - RIGHT_X - PAD;
/** 숫자 칸 높이와 그 안의 값(세로 카드와 같은 값) */
const LIST_PAD = 28;
const LABEL_SIZE = 32;
const LABEL_CAP = Math.round(LABEL_SIZE * 0.74);
const LIST_HEAD = LABEL_CAP + Math.round(LABEL_SIZE * 0.2) + 28;
const VALUE_SIZE = 72;
const SUB_SIZE = 30;
const STAT_H = LIST_PAD + LIST_HEAD + Math.round(VALUE_SIZE * 0.74) + Math.round(VALUE_SIZE * 0.2) + 14 + Math.round(SUB_SIZE * 0.94) + LIST_PAD;
const STAT_GAP = 20;
/** 서명: 아바타 한 변, 글자 크기 */
const FOOTER = 56;
const FOOTER_SIZE = 30;
/** 주변 이미지(1위 이미지 가운데에서 이미지 가운데까지, 1위 이미지 한 변에 대한 비율), 크기, 모양 */
const ORBIT: Array<{ dx: number; dy: number; size: number; shape: ShapeName; rotate: number }> = [
  { dx: -0.72, dy: -0.42, size: 150, shape: "clover4", rotate: -10 },
  { dx: 0.66, dy: 0.32, size: 136, shape: "flower", rotate: 12 },
];

// 숫자 칸 하나(상자 x, y, 폭): 라벨, 큰 값, 값 아래 오른쪽 끝의 덧붙임(세로 카드와 같은 값)
function statAt(x: number, y: number, w: number): CardStat {
  const value = y + LIST_PAD + LIST_HEAD + Math.round(VALUE_SIZE * 0.74);
  const sub = value + Math.round(VALUE_SIZE * 0.2) + 14 + Math.round(SUB_SIZE * 0.74);
  return {
    box: { x, y, w, h: STAT_H },
    label: { x: x + LIST_PAD, y: y + LIST_PAD + LABEL_CAP, w: w - LIST_PAD * 2, size: LABEL_SIZE, face: "medium" },
    value: { x: x + LIST_PAD - 2, y: value, w: w - LIST_PAD * 2, size: VALUE_SIZE, face: "strong" },
    sub: { x: x + w - LIST_PAD, y: sub, w: w - LIST_PAD * 2, size: SUB_SIZE, face: "medium", end: true },
  };
}

/** 오른쪽 글 묶음: 띠 윗선에서 기간 기준선까지의 간격, 기간 기준선에서 1위 곡 라벨 띠까지의 간격, 1위 곡 이름과 가수의 크기(px) */
const TO_PERIOD = 152;
const TO_CAPTION = 52;
const NAME_SIZE_TOP = 96;
const SUB_SIZE_TOP = 44;

// statsHere: 아래 이미지가 없을 때 숫자 칸을 위 이미지에 둔다. 그렇지 않으면 오른쪽 글 묶음을 세로 가운데에 둔다
function wideTop(input: WideInput, statsHere: boolean): WideTop {
  const plateSide = HERO * PLATE;
  const center = { x: HERO_CX, y: (WIDE.height - (input.brand ? FOOTER + 24 : 0)) / 2 + 10 };
  const hero = input.hero ? { box: { x: center.x - HERO / 2, y: center.y - HERO / 2, w: HERO, h: HERO }, radius: 32, plate: { box: { x: center.x - plateSide / 2, y: center.y - plateSide / 2, w: plateSide, h: plateSide }, shape: "cookie12" as const, rotate: 8, ring: 0 } } : null;
  const orbit: CardArt[] = input.hero ? ORBIT.slice(0, Math.min(input.orbit, ORBIT.length)).map((one) => ({ box: { x: center.x + one.dx * HERO - one.size / 2, y: center.y + one.dy * HERO - one.size / 2, w: one.size, h: one.size }, shape: one.shape, rotate: one.rotate, ring: 10 })) : [];
  const badge = input.hero && input.badge ? { cx: center.x, y: center.y + HERO / 2 - 34, h: 68, size: 34, maxW: plateSide } : null;
  // 오른쪽: 숫자 칸이 있으면 아래 끝에 붙이고 그 위에 머리와 1위 곡 이름, 없으면 머리와 이름 묶음을 세로 가운데에
  const statsY = WIDE.height - PAD + 16 - STAT_H;
  const nameSize = statsHere ? 88 : NAME_SIZE_TOP;
  const subSize = statsHere ? 42 : SUB_SIZE_TOP;
  const block = TO_PERIOD + (input.hero ? TO_CAPTION + 56 + nameSize + subSize * 1.6 : 24);
  const top = statsHere ? 64 : Math.round(PAD + (WIDE.height - PAD * 2 - block) / 2);
  const captionTop = top + TO_PERIOD + TO_CAPTION;
  const caption = input.hero
    ? {
        pill: { x: RIGHT_X, y: captionTop, h: 56, size: 34, maxW: RIGHT_W },
        name: { x: RIGHT_X - 4, y: captionTop + 56 + Math.round(nameSize * 1.09), w: RIGHT_W, size: nameSize, face: "strong" as const },
        sub: { x: RIGHT_X, y: captionTop + 56 + Math.round(nameSize * 1.09) + Math.round(subSize * 1.5), w: RIGHT_W, size: subSize, face: "medium" as const },
      }
    : null;
  const n = statsHere ? Math.min(2, input.stats) : 0;
  const statW = n === 2 ? (RIGHT_W - STAT_GAP) / 2 : RIGHT_W;
  const stats = Array.from({ length: n }, (_, i) => statAt(RIGHT_X + i * (statW + STAT_GAP), statsY, statW));
  const footerY = WIDE.height - PAD + 8 - FOOTER;
  return {
    title: { x: RIGHT_X, y: top, h: 60, size: 34, maxW: RIGHT_W - 240, gap: 14 },
    period: { x: RIGHT_X - 4, y: top + TO_PERIOD, w: RIGHT_W, size: 92, face: "strong" },
    hero,
    orbit,
    badge,
    caption,
    stats,
    footer: input.brand ? { art: { x: PAD, y: footerY, w: FOOTER, h: FOOTER }, text: { x: PAD + FOOTER + 16, y: footerY + FOOTER / 2 + FOOTER_SIZE * 0.36, w: RIGHT_X - PAD * 2 - FOOTER - 16, size: FOOTER_SIZE, face: "strong" } } : null,
  };
}

/** 아래 목록 패널: 줄 간격, 줄의 이미지, 번호 칸 폭, 이름 글자 크기, 위아래 여백 */
const ROW = 70;
const ROW_ART = 58;
const RANK_W = 44;
const NAME_SIZE = 40;
const STRIP_PAD_Y = 34;
const SIDE_X = 40;
const PAIR_GAP = 20;
const STRIP_LABEL = 36;
const STRIP_LABEL_CAP = Math.round(STRIP_LABEL * 0.74);
const STRIP_HEAD = STRIP_LABEL_CAP + Math.round(STRIP_LABEL * 0.2) + 24;
/** 아래 이미지 오른쪽 끝 숫자 칸 열의 폭 */
const STATS_W = 420;

function wideStrip(input: WideInput): WideStrip | null {
  const counts = [input.songs, input.artists].filter((n) => n > 0);
  if (Math.max(0, ...counts) < STRIP_MIN) return null;
  const y = STRIP_PAD_Y;
  const h = STRIP.height - STRIP_PAD_Y * 2;
  // 숫자 칸 열(오른쪽 끝, 칸 둘을 세로로 쌓아 목록 패널과 높이를 맞춘다)
  const n = Math.min(2, input.stats);
  const statsX = STRIP.width - SIDE_X - STATS_W;
  const statsGap = n === 2 ? h - STAT_H * 2 : 0;
  const stats = Array.from({ length: n }, (_, i) => statAt(statsX, n === 2 ? y + i * (STAT_H + statsGap) : y + (h - STAT_H) / 2, STATS_W));
  const full = (n ? statsX - PAIR_GAP : STRIP.width - SIDE_X) - SIDE_X;
  const w = counts.length === 2 ? (full - PAIR_GAP) / 2 : full;
  const lists = counts.map((count, i): CardList => {
    const boxX = SIDE_X + i * (w + PAIR_GAP);
    const x = boxX + LIST_PAD + 4;
    const nameX = x + RANK_W + ROW_ART + 16;
    const rows = Math.min(count, STRIP_ROWS);
    // 줄 묶음을 머리글 아래 남는 높이의 가운데에 둔다(줄이 적어도 위로 몰리지 않게)
    const room = h - LIST_PAD * 2 - STRIP_HEAD;
    const used = (rows - 1) * ROW + ROW_ART;
    const top = y + LIST_PAD + STRIP_HEAD + Math.max(0, Math.min(room - used, (STRIP_ROWS - rows) * ROW) / 2);
    return {
      box: { x: boxX, y, w, h },
      label: { x, y: y + LIST_PAD + STRIP_LABEL_CAP, w: w - LIST_PAD * 2, size: STRIP_LABEL, face: "strong" },
      rows: Array.from({ length: rows }, (_, r) => {
        const rowTop = top + r * ROW;
        const base = rowTop + ROW_ART / 2 + NAME_SIZE * 0.36;
        return {
          rank: { x, y: base, w: RANK_W, size: 38, face: "strong" as const },
          art: { x: x + RANK_W, y: rowTop, w: ROW_ART, h: ROW_ART },
          name: { x: nameX, y: base, w: boxX + w - LIST_PAD - nameX, size: NAME_SIZE, face: r === 0 ? ("strong" as const) : ("medium" as const) },
        };
      }),
    };
  });
  return { lists, stats };
}

/** 위 이미지와 아래 이미지(목록이 짧으면 null, 숫자 칸은 그때만 위 이미지에)의 배치 */
function wideLayout(input: WideInput): { top: WideTop; strip: WideStrip | null } {
  const strip = wideStrip(input);
  return { top: wideTop(input, strip === null), strip };
}

export { WIDE, STRIP, WIDE_DECOR, STRIP_DECOR, STRIP_ROWS, wideLayout };
export type { Box, WideInput, WideStrip, WideTop };
