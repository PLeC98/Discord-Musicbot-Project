// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 카드(요약 한 장)의 배치. 봇이 그리는 카드 이미지(ui/recap-card)와 대시보드 이야기의 끝 페이지(RecapCardFace)가 같은 값으로 그려
// 화면에서 본 것과 공유한 이미지가 같은 짜임이 된다. 좌표는 카드 이미지의 px(1080 × 1920)이고 화면은 스테이지 폭에 맞춰 줄인다.
// 위에서부터 머리(누구의 띠, 중간집계 표시, 기간 한 줄), 1위 이미지(쿠키 받침판 위 정사각형 이미지, 주변 이미지 둘, 성향 배지), 1위 곡 이름,
// 나란한 목록 패널 둘(많이 들은 곡, 가수), 나란한 숫자 칸 둘(총 청취 시간, 가장 많이 들은 장르), 서명(봇 아바타와 이름)을 차례로 놓고,
// 뒤에는 바탕에 큰 M3 모양 몇 개가 가장자리에 걸쳐 깔린다. 겉모습(색조 면, 모양, 부드러운 그림자)은 대시보드(M3 Expressive)와 같다.
// 목록이 짧아 남는 높이는 1위 이미지를 키우는 데 먼저 쓰고, 나머지는 구역 사이와 아래 끝에 고르게 나눈다

import type { ShapeName } from "./recap-shapes.ts";

/** 카드 크기(px, 세로 9:16)와 좌우 여백 */
const CARD = { width: 1080, height: 1920, pad: 64 } as const;
/** 윤곽 띠(중간 집계)의 테두리 두께(px) */
const CARD_OUTLINE = 3;
/** 1위 이미지의 그림자: 아래로 내린 거리, 흐림 반지름(px), 불투명도 */
const HERO_SHADOW = { y: 20, blur: 48, alpha: 0.28 } as const;
/**
 * 바탕을 꾸미는 모양(그리는 차례대로). cx, cy는 중심 좌표, size는 한 변(px), rotate는 모양의 회전 각도(도), blob은 칠할 색(cardPaint의 blobs 차례).
 * 카드 가장자리에 걸쳐 잘리게 둔다. 색은 글자와의 대비가 지켜지는 것만 쓴다(cardPaint, 바탕색과 섞여도 두 색 사이의 값이라 대비가 지켜진다)
 */
const CARD_DECOR: ReadonlyArray<{ shape: ShapeName; cx: number; cy: number; size: number; rotate: number; blob: 0 | 1 | 2 }> = [
  { shape: "cookie9", cx: 1000, cy: 150, size: 780, rotate: 12, blob: 0 },
  { shape: "flower", cx: -40, cy: 1060, size: 640, rotate: -8, blob: 1 },
  { shape: "clover4", cx: 1070, cy: 1640, size: 600, rotate: 20, blob: 2 },
];
/** 꾸밈 모양의 불투명도(바탕색에 반쯤 섞여 차분하게 깔린다) */
const DECOR_ALPHA = 0.45;

/** 글자 굵기: strong(제목, 값), medium(라벨, 이름) */
type CardFace = "strong" | "medium";
type Box = { x: number; y: number; w: number; h: number };
/** 글자 한 줄. y는 기준선, w는 넘치면 잘라 내는 폭. center면 x는 가운데, end면 x는 오른쪽 끝 */
type CardLine = { x: number; y: number; w: number; size: number; face: CardFace; center?: boolean; end?: boolean };
/** 글자가 든 띠(알약). 폭은 글자 길이에 맞추고 maxW에서 자른다. center면 x는 가운데 */
type CardTape = { x: number; y: number; h: number; size: number; maxW: number; center?: boolean };
/** 모양으로 오린 이미지. ring은 테두리 두께(겹친 이미지 사이를 구분한다), rotate는 모양의 회전 각도(도) */
type CardArt = { box: Box; shape: ShapeName; rotate: number; ring: number };
/** 순위 목록 하나: 패널, 머리글, 줄마다 번호, 이미지, 이름 */
type CardList = { box: Box; label: CardLine; rows: Array<{ rank: CardLine; art: Box; name: CardLine }> };
/** 숫자 칸 하나: 칸, 라벨, 값, 값 오른쪽 아래 끝의 덧붙임(일, 시간, 분이나 재생 수) */
type CardStat = { box: Box; label: CardLine; value: CardLine; sub: CardLine };

type CardLayout = {
  /** 누구의 띠(서버 이름이나 내 기록)와 그 오른쪽의 중간 집계 띠(같은 크기의 윤곽 띠, 띠 끝에서 gap만큼 띄운다) */
  title: CardTape & { gap: number };
  /** 기간 한 줄(2026년 2분기) */
  period: CardLine;
  /** 1위 곡(없으면 1위 방송, 1위 가수) 이미지: 모서리가 둥근 정사각형(알아볼 수 있게 모양대로 오리지 않는다), 뒤에 쿠키 받침판 */
  hero: { box: Box; radius: number; plate: CardArt } | null;
  /** 주변 이미지(차례대로) */
  orbit: CardArt[];
  /** 성향 배지: 가운데 x, 위 y, 높이(폭은 글자로 정한다) */
  badge: { cx: number; y: number; h: number; size: number; maxW: number } | null;
  /** 1위 곡 라벨 띠, 이름, 가수 */
  caption: { pill: CardTape; name: CardLine; sub: CardLine } | null;
  /** 목록 패널(곡, 가수 순서, 있는 것만) */
  lists: CardList[];
  /** 숫자 칸(총 청취 시간, 그다음 장르나 재생) */
  stats: CardStat[];
  /** 서명: 봇 아바타(동그라미)와 이름 */
  footer: { art: Box; text: CardLine } | null;
};

/** 배치에 쓰는 값: songs, artists는 목록 줄 수, hero는 큰 이미지 칸 유무, orbit은 주변에 놓을 이미지 수, stats는 숫자 칸 수, badge는 성향 배지 유무, brand는 서명 유무 */
type CardLayoutInput = { songs: number; artists: number; hero: boolean; orbit: number; stats: number; badge: boolean; brand: boolean };

/** 목록 한 열의 줄 수 상한 */
const LIST_ROWS = 5;
/** 주변 이미지 수의 상한 */
const ORBIT_SLOTS = 2;

const { width: W, height: H, pad: PAD } = CARD;
const INNER = W - PAD * 2;
/** 머리: 띠의 위 끝과 높이, 중간 집계 띠를 띄울 폭, 누구의 띠 폭의 상한(중간 집계 띠 자리를 남긴다), 기간 줄의 기준선과 크기, 머리 아래 끝 */
const TAPE_Y = 60;
const TAPE_H = 60;
const ONGOING_GAP = 14;
const TAPE_MAX = INNER - 240;
const PERIOD_Y = 218;
const PERIOD_SIZE = 92;
const HEAD_BOTTOM = PERIOD_Y + 40;
/** 1위 이미지의 한 변(하한, 상한)과 이미지 한 변에 대한 받침판 비율 */
const HERO = 380;
const HERO_MAX = 600;
const PLATE = 1.22;
/** 1위 곡 이름 칸(라벨 띠, 이름, 가수)의 높이 */
const CAPTION_H = 224;
/** 패널과 칸: 좌우 여백, 두 개일 때 사이의 간격 */
const SIDE_X = 40;
const PAIR_GAP = 20;
/**
 * 패널과 칸 안: 안쪽 여백(위, 아래, 좌우), 머리글과 라벨의 글자 크기와 그 윗선 높이, 머리글 아래 끝에서 내용 윗선까지(대시보드 카드의 헤더에서 내용까지 12, 안쪽 여백 16을 카드 크기로 키운 값).
 * 목록과 숫자 칸이 같은 값을 쓴다
 */
const LIST_PAD = 28;
const LABEL_SIZE = 32;
const LABEL_CAP = Math.round(LABEL_SIZE * 0.74);
const LABEL_GAP = 28;
/** 패널 위쪽 안쪽 여백 끝에서 내용 윗선까지(머리글 윗선, 기준선 아래 여백, 머리글 아래 간격) */
const LIST_HEAD = LABEL_CAP + Math.round(LABEL_SIZE * 0.2) + LABEL_GAP;
/** 목록: 줄 간격, 각 줄의 이미지 크기, 번호 칸 폭 */
const ROW = 58;
const ROW_ART = 46;
const RANK_W = 36;
/** 숫자 칸: 큰 값의 크기, 값 아래 덧붙임의 크기와 값과의 간격, 칸 높이(위아래 안쪽 여백 포함) */
const VALUE_SIZE = 72;
const SUB_SIZE = 30;
const SUB_GAP = 14;
const STAT_H = LIST_PAD + LIST_HEAD + Math.round(VALUE_SIZE * 0.74) + Math.round(VALUE_SIZE * 0.2) + SUB_GAP + Math.round(SUB_SIZE * 0.94) + LIST_PAD;
/** 서명: 아바타 한 변, 글자 크기 */
const FOOTER = 64;
const FOOTER_SIZE = 34;
/** 구역 사이 간격의 하한과 아래 여백 */
const GAP = 30;
const BOTTOM = 40;
/** 내용이 적어 남는 높이로 목록을 키우는 배율의 상한 */
const LIST_GROW = 1.25;
/** 주변 이미지의 위치(1위 이미지 가운데에서 이미지 가운데까지, 1위 이미지 한 변에 대한 비율), 크기, 모양 */
const ORBIT: Array<{ dx: number; dy: number; size: number; shape: ShapeName; rotate: number }> = [
  { dx: -0.82, dy: -0.12, size: 160, shape: "clover4", rotate: -10 },
  { dx: 0.8, dy: 0.3, size: 146, shape: "flower", rotate: 12 },
];

// 두 칸을 나란히 둘 때 각 칸의 x 좌표와 폭(하나면 전체 폭)
function columns(n: number): Array<{ x: number; w: number }> {
  const full = W - SIDE_X * 2;
  if (n < 2) return [{ x: SIDE_X, w: full }];
  const w = (full - PAIR_GAP) / 2;
  return [
    { x: SIDE_X, w },
    { x: SIDE_X + w + PAIR_GAP, w },
  ];
}

// 1위 이미지(한 변 side, 받침판 위 끝 top)와 주변 이미지, 성향 배지, 그 아래 1위 곡 이름
function heroPart(input: CardLayoutInput, side: number, top: number) {
  const plateSide = side * PLATE;
  const center = { x: W / 2, y: top + plateSide / 2 };
  const hero = { box: { x: center.x - side / 2, y: center.y - side / 2, w: side, h: side }, radius: 36, plate: { box: { x: center.x - plateSide / 2, y: top, w: plateSide, h: plateSide }, shape: "cookie12" as const, rotate: 8, ring: 0 } };
  const orbit: CardArt[] = ORBIT.slice(0, Math.min(input.orbit, ORBIT_SLOTS)).map((one) => {
    const x = Math.min(W - PAD - one.size, Math.max(PAD, center.x + one.dx * side - one.size / 2));
    const y = Math.max(HEAD_BOTTOM, center.y + one.dy * side - one.size / 2);
    return { box: { x, y, w: one.size, h: one.size }, shape: one.shape, rotate: one.rotate, ring: 10 };
  });
  const artBottom = center.y + side / 2;
  const badge = input.badge ? { cx: W / 2, y: artBottom - 36, h: 72, size: 36, maxW: INNER - 80 } : null;
  const below = top + plateSide + 16;
  // 1위 곡 이름 묶음은 가운데 정렬(이미지와 같은 중심축)
  const caption = {
    pill: { x: W / 2, y: below, h: 56, size: 34, maxW: INNER, center: true },
    name: { x: W / 2, y: below + 56 + 92, w: INNER, size: 84, face: "strong" as const, center: true },
    sub: { x: W / 2, y: below + 56 + 156, w: INNER, size: 40, face: "medium" as const, center: true },
  };
  return { hero, orbit, badge, caption, bottom: below + CAPTION_H };
}

// 목록 패널의 높이(줄 수 rows, 줄의 배율 k. 머리글과 그 아래 간격은 숫자 칸과 같게 두고 줄만 키운다)
const listHeight = (rows: number, k: number) => (rows ? LIST_PAD * 2 + LIST_HEAD + ((rows - 1) * ROW + ROW_ART) * k : 0);

// 목록 패널(위 끝 y, 줄 수 rows, 배율 k): 곡과 가수가 모두 있으면 둘을 나란히 놓는다
function listsPart(input: CardLayoutInput, rows: number, y: number, k: number): CardList[] {
  const counts = [input.songs, input.artists].filter((n) => n > 0);
  const h = listHeight(rows, k);
  return counts.map((n, i) => {
    const col = columns(counts.length)[i] as { x: number; w: number };
    const x = col.x + LIST_PAD;
    const art = ROW_ART * k;
    const nameX = x + RANK_W * k + art + 14;
    return {
      box: { x: col.x, y, w: col.w, h },
      label: { x, y: y + LIST_PAD + LABEL_CAP, w: col.w - LIST_PAD * 2, size: LABEL_SIZE, face: "strong" },
      rows: Array.from({ length: Math.min(n, rows) }, (_, r) => {
        const rowTop = y + LIST_PAD + LIST_HEAD + r * ROW * k;
        const base = rowTop + art / 2 + 12 * k;
        return {
          rank: { x, y: base, w: RANK_W * k, size: 34 * k, face: "strong" as const },
          art: { x: x + RANK_W * k, y: rowTop, w: art, h: art },
          name: { x: nameX, y: base, w: col.x + col.w - LIST_PAD - nameX, size: 32 * k, face: r === 0 ? ("strong" as const) : ("medium" as const) },
        };
      }),
    };
  });
}

// 숫자 칸(위 끝 y, 개수 n): 라벨(목록 머리글과 같은 크기, 같은 아래 여백), 큰 값, 값 아래 오른쪽 끝의 덧붙임. 둘이면 나란히 놓는다
function statsPart(n: number, y: number): CardStat[] {
  const value = y + LIST_PAD + LIST_HEAD + Math.round(VALUE_SIZE * 0.74);
  const sub = value + Math.round(VALUE_SIZE * 0.2) + SUB_GAP + Math.round(SUB_SIZE * 0.74);
  return columns(n).map(({ x, w }) => ({
    box: { x, y, w, h: STAT_H },
    label: { x: x + LIST_PAD, y: y + LIST_PAD + LABEL_CAP, w: w - LIST_PAD * 2, size: LABEL_SIZE, face: "medium" },
    value: { x: x + LIST_PAD - 2, y: value, w: w - LIST_PAD * 2, size: VALUE_SIZE, face: "strong" },
    sub: { x: x + w - LIST_PAD, y: sub, w: w - LIST_PAD * 2, size: SUB_SIZE, face: "medium", end: true },
  }));
}

// 높이 계산: 머리, 이미지와 이름, 목록, 숫자, 서명. 남는 높이는 1위 이미지에 먼저 쓰고(상한까지), 그다음 목록을 키우는 데 남는 높이의 절반까지(배율 상한까지),
// 나머지는 구역 사이와 아래 끝에 고르게 나눈다(한곳에 여백이 몰리지 않게)
function measure(input: CardLayoutInput) {
  const rows = Math.max(Math.min(input.songs, LIST_ROWS), Math.min(input.artists, LIST_ROWS));
  const baseList = listHeight(rows, 1);
  const statsH = input.stats ? STAT_H : 0;
  const footerH = input.brand ? FOOTER : 0;
  const gaps = Number(input.hero) + Number(rows > 0) + Number(input.stats > 0) + Number(input.brand);
  const room = H - BOTTOM - HEAD_BOTTOM - (input.hero ? CAPTION_H + 16 : 0) - baseList - statsH - footerH;
  const side = input.hero ? Math.min(HERO_MAX, Math.max(HERO, (room - GAP * gaps) / PLATE)) : 0;
  let spare = room - side * PLATE - GAP * gaps;
  const k = rows && spare > 0 ? Math.min(LIST_GROW, 1 + spare / 2 / (baseList - LIST_PAD * 2 - LIST_HEAD)) : 1;
  spare -= listHeight(rows, k) - baseList;
  const gap = GAP + Math.max(0, spare) / (gaps + 1);
  return { rows, k, listH: listHeight(rows, k), side, gap };
}

function cardLayout(input: CardLayoutInput): CardLayout {
  const { rows, k, listH, side, gap } = measure(input);
  let y = HEAD_BOTTOM;
  const top = input.hero ? heroPart(input, side, y + gap * 0.5) : null;
  if (top) y = top.bottom;
  const lists = rows ? listsPart(input, rows, y + gap, k) : [];
  if (rows) y += gap + listH;
  const stats = input.stats ? statsPart(input.stats, y + gap) : [];
  if (input.stats) y += gap + STAT_H;
  const footerY = y + gap;
  return {
    title: { x: PAD, y: TAPE_Y, h: TAPE_H, size: 34, maxW: TAPE_MAX, gap: ONGOING_GAP },
    period: { x: PAD - 4, y: PERIOD_Y, w: INNER, size: PERIOD_SIZE, face: "strong" },
    hero: top ? top.hero : null,
    orbit: top ? top.orbit : [],
    badge: top ? top.badge : null,
    caption: top ? top.caption : null,
    lists,
    stats,
    footer: input.brand ? { art: { x: PAD, y: footerY, w: FOOTER, h: FOOTER }, text: { x: PAD + FOOTER + 18, y: footerY + FOOTER / 2 + FOOTER_SIZE * 0.36, w: INNER - FOOTER - 18, size: FOOTER_SIZE, face: "strong" } } : null,
  };
}

export { CARD, CARD_DECOR, CARD_OUTLINE, DECOR_ALPHA, HERO_SHADOW, LIST_ROWS, ORBIT_SLOTS, cardLayout };
export type { Box, CardArt, CardFace, CardLayout, CardLayoutInput, CardLine, CardList, CardStat, CardTape };
