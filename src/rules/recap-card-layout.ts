// 리캡 카드(요약 한 장)의 배치. 봇이 그리는 카드 그림(ui/recap-card)과 대시보드 이야기의 끝 쪽(RecapStorySummary)이 같은 값으로 그려
// 화면에서 본 것과 공유한 그림이 같은 짜임이 된다. 좌표는 카드 그림의 px(1080 × 1920)이고 화면은 무대 폭에 맞춰 줄인다.
// 위에서부터 누구의 어느 기간, 1위 그림(주변에 다른 곡 그림, 뒤에 큰 모양), 1위 곡 이름, 많이 들은 곡과 가수, 숫자 칸, 서명 차례로 흐른다.
// 목록이 짧거나 없어 남는 높이는 1위 그림을 키우는 데 먼저 쓰고, 그래도 남으면 구역 사이에 나눠 아래가 비지 않게 한다

import type { ShapeName } from "./recap-shapes.ts";

/** 카드 크기(px, 세로 9:16)와 좌우 여백 */
const CARD = { width: 1080, height: 1920, pad: 80 } as const;

/**
 * 바탕마다 다른 겉모습 값(카드 그림과 화면이 같이 쓴다). veil: 흐린 그림 위에 덮는 바탕색의 불투명도(밝은 바탕은 그림의 중간 밝기가 탁하게 남지 않게 더 덮는다),
 * panel: 패널과 숫자 칸에 까는 글자색의 불투명도(바탕과 밝기 차가 눈에 띄게)
 */
const CARD_TONE = { vivid: { veil: 0.45, panel: 0.12 }, dark: { veil: 0.5, panel: 0.09 }, light: { veil: 0.74, panel: 0.07 } } as const;
/** 흐린 그림: 흐림 반지름(px), 그라데이션이 바탕색에 다 닿는 자리(wash 끝에서 위로, px), 뒤의 모양의 불투명도 */
const CARD_WASH = { blur: 72, edge: 40, backdrop: 0.5 } as const;

/** 글자 굵기: strong(제목, 값), medium(라벨, 이름) */
type CardFace = "strong" | "medium";
type Box = { x: number; y: number; w: number; h: number };
/** 글자 한 줄. y는 기준선, w는 넘으면 자르는 폭 */
type CardLine = { x: number; y: number; w: number; size: number; face: CardFace };
/** 모양으로 오린 그림 하나. ring은 테두리 두께(겹친 그림 사이를 가른다), rotate는 도 */
type CardArt = { box: Box; shape: ShapeName; rotate: number; ring: number };
/** 순위 목록 한 열: 머리글과 줄마다 번호, 그림, 이름 */
type CardList = { label: CardLine; rows: Array<{ rank: CardLine; art: Box; name: CardLine }> };
/** 숫자 칸 하나 */
type CardStat = { box: Box; label: CardLine; value: CardLine; unitSize: number };

type CardLayout = {
  /** 흐린 그림을 까는 높이(위 끝부터). 아래 끝은 바탕색으로 그라데이션된다 */
  wash: number;
  title: CardLine;
  period: CardLine;
  /** 1위 곡(없으면 1위 방송) 그림. 모양으로 오리지 않고 둥근 모서리만(알아볼 수 있게) */
  hero: { box: Box; radius: number } | null;
  /** 주변의 다른 곡 그림(차례대로) */
  orbit: CardArt[];
  /** 그림 뒤의 큰 모양 */
  backdrop: CardArt;
  /** 성향 배지: 가운데 x, 위 y, 높이(폭은 글자로 정한다) */
  badge: { cx: number; y: number; h: number; size: number; maxW: number } | null;
  /** 1위 곡 라벨, 이름, 가수(1위 그림 아래) */
  caption: { label: CardLine; name: CardLine; sub: CardLine } | null;
  /** 목록 두 열을 담는 패널(없으면 null) */
  panel: { box: Box; radius: number } | null;
  lists: CardList[];
  stats: CardStat[];
  /** 서명(음표와 봇 이름) */
  footer: { icon: Box; text: CardLine } | null;
};

/** 배치에 쓰는 값: songs, artists는 목록 줄 수, hero는 큰 그림 칸이 있는가, orbit은 주변에 놓을 그림 수, stats는 숫자 칸 수 */
type CardLayoutInput = { songs: number; artists: number; hero: boolean; orbit: number; stats: number; badge: boolean; brand: boolean };

/** 목록 한 열의 줄 수 상한 */
const LIST_ROWS = 5;
/** 위 여백과 머리(누구의 어느 기간)의 높이 */
const TOP = 80;
const HEAD_H = 236;
/** 1위 그림의 한 변(하한, 상한) */
const HERO = 500;
const HERO_MAX = 700;
/** 1위 곡 이름 칸의 높이(그림 아래 간격 포함) */
const CAPTION_H = 208;
/** 패널(목록, 숫자 칸)의 좌우 여백과 안쪽 여백 */
const PANEL_X = 56;
const PANEL_PAD = 36;
/** 목록: 머리글에서 첫 줄까지, 줄 간격, 줄 그림의 한 변, 번호 칸 폭, 두 열 사이 */
const LIST_HEAD = 64;
const ROW = 80;
const ROW_ART = 56;
const RANK_W = 36;
const COL_GAP = 32;
/** 숫자 칸의 높이와 칸 사이 */
const STAT_H = 168;
const STAT_GAP = 16;
/** 구역 사이 간격의 하한, 1위 그림을 키우기 전에 남겨 둘 간격, 간격의 상한 */
const GAP = 40;
const SPREAD = 64;
const GAP_MAX = 160;
/** 뒤의 모양의 한 변(1위 그림 한 변에 대한 비율) */
const BACKDROP = 1.34;
/** 서명 기준선(아래 끝에서) */
const FOOTER_FROM_BOTTOM = 72;
/** 주변 그림의 자리(1위 그림 가운데에서 그림 가운데까지, 1위 그림 한 변에 대한 비율)와 크기, 모양 */
const ORBIT: Array<{ dx: number; dy: number; size: number; shape: ShapeName; rotate: number }> = [
  { dx: -0.6, dy: -0.36, size: 184, shape: "clover4", rotate: -12 },
  { dx: 0.62, dy: -0.08, size: 168, shape: "cookie9", rotate: 10 },
  { dx: -0.56, dy: 0.4, size: 152, shape: "flower", rotate: 8 },
];

const INNER = CARD.width - CARD.pad * 2;
const PANEL_W = CARD.width - PANEL_X * 2;

// 1위 그림(한 변 side, 위 끝 y)과 그 아래 1위 곡 이름, 주변 그림, 뒤의 모양, 성향 배지
function heroPart(input: CardLayoutInput, side: number, y: number) {
  const { width, pad } = CARD;
  const hero = { box: { x: (width - side) / 2, y, w: side, h: side }, radius: 40 };
  const center = { x: width / 2, y: y + side / 2 };
  const below = y + side;
  const caption = {
    label: { x: pad, y: below + 84, w: INNER, size: 36, face: "medium" as const },
    name: { x: pad, y: below + 152, w: INNER, size: 60, face: "strong" as const },
    sub: { x: pad, y: below + 204, w: INNER, size: 40, face: "medium" as const },
  };
  // 주변 그림과 뒤의 모양은 1위 그림 가운데에서 잰다
  const orbit: CardArt[] = ORBIT.slice(0, input.orbit).map((one) => {
    const x = Math.min(width - PANEL_X - one.size, Math.max(PANEL_X, center.x + one.dx * side - one.size / 2));
    return { box: { x, y: center.y + one.dy * side - one.size / 2, w: one.size, h: one.size }, shape: one.shape, rotate: one.rotate, ring: 10 };
  });
  const back = side * BACKDROP;
  const backdrop: CardArt = { box: { x: center.x - back / 2, y: center.y - back / 2, w: back, h: back }, shape: "cookie12", rotate: 0, ring: 0 };
  const badge = input.badge ? { cx: width / 2, y: below - 40, h: 80, size: 38, maxW: INNER - 80 } : null;
  return { hero, caption, orbit, backdrop, badge, bottom: below + CAPTION_H };
}

// 목록 패널(위 끝 y, 줄 수 rows): 곡과 가수가 다 있으면 두 열
function listsPart(input: CardLayoutInput, rows: number, y: number, h: number) {
  const panel = { box: { x: PANEL_X, y, w: PANEL_W, h }, radius: 48 };
  const top = y + PANEL_PAD;
  const contentW = PANEL_W - PANEL_PAD * 2;
  const columns = [input.songs, input.artists].filter((n) => n > 0);
  const colW = columns.length > 1 ? (contentW - COL_GAP) / 2 : contentW;
  const lists: CardList[] = columns.map((n, col) => {
    const x = PANEL_X + PANEL_PAD + col * (colW + COL_GAP);
    const nameX = x + RANK_W + ROW_ART + 16;
    return {
      label: { x, y: top + 36, w: colW, size: 36, face: "medium" },
      rows: Array.from({ length: Math.min(n, rows) }, (_, i) => {
        const rowTop = top + LIST_HEAD + i * ROW;
        const base = rowTop + ROW_ART / 2 + 14;
        return {
          rank: { x, y: base, w: RANK_W, size: 38, face: "strong" as const },
          art: { x: x + RANK_W, y: rowTop, w: ROW_ART, h: ROW_ART },
          name: { x: nameX, y: base, w: x + colW - nameX, size: 40, face: i === 0 ? ("strong" as const) : ("medium" as const) },
        };
      }),
    };
  });
  return { panel, lists };
}

// 숫자 칸(위 끝 y, 칸 수 n): 첫 칸(들은 시간)이 넓다
function statsPart(n: number, y: number): CardStat[] {
  const shares = n === 1 ? [1] : n === 2 ? [0.55, 0.45] : [0.4, 0.3, 0.3];
  const free = PANEL_W - STAT_GAP * (n - 1);
  let x = PANEL_X;
  return shares.slice(0, n).map((share, i) => {
    const w = free * share;
    const at = { box: { x, y, w, h: STAT_H }, label: { x: x + 36, y: y + 58, w: w - 72, size: 36, face: "medium" as const }, value: { x: x + 34, y: y + 136, w: w - 68, size: i === 0 ? 84 : 68, face: "strong" as const }, unitSize: i === 0 ? 40 : 36 };
    x += w + STAT_GAP;
    return at;
  });
}

// 높이 재기: 머리, 그림과 이름, 목록, 숫자 칸. 남는 높이는 1위 그림에 먼저(상한까지), 나머지는 구역 사이에
function measure(input: CardLayoutInput) {
  const rows = Math.max(Math.min(input.songs, LIST_ROWS), Math.min(input.artists, LIST_ROWS));
  const listH = rows ? LIST_HEAD + (rows - 1) * ROW + ROW_ART + PANEL_PAD * 2 : 0;
  const statsH = input.stats ? STAT_H + (rows ? STAT_GAP : 0) : 0;
  const gaps = Number(input.hero) + Number(rows > 0) + Number(input.stats > 0 && !rows);
  const room = CARD.height - FOOTER_FROM_BOTTOM - 64 - TOP - HEAD_H - (input.hero ? CAPTION_H : 0) - listH - statsH;
  const side = input.hero ? Math.min(HERO_MAX, Math.max(HERO, room - SPREAD * gaps)) : 0;
  const gap = gaps ? Math.max(GAP, Math.min(GAP_MAX, (room - side) / gaps)) : 0;
  return { rows, listH, side, gap };
}

const NO_HERO = { hero: null, orbit: [], backdrop: { box: { x: 0, y: 0, w: 0, h: 0 }, shape: "cookie12", rotate: 0, ring: 0 } as CardArt, badge: null, caption: null };

function cardLayout(input: CardLayoutInput): CardLayout {
  const { height, pad } = CARD;
  const { rows, listH, side, gap } = measure(input);
  const footerY = height - FOOTER_FROM_BOTTOM;
  let y = TOP + HEAD_H;
  const top = input.hero ? heroPart(input, side, y + gap * 0.5) : null;
  if (top) y = top.bottom;
  const listed = rows ? listsPart(input, rows, y + gap, listH) : null;
  if (listed) y += gap + listH;
  const stats = input.stats ? statsPart(input.stats, y + (rows ? STAT_GAP : gap)) : [];
  const { bottom: _bottom, ...heroFields } = top ?? { ...NO_HERO, bottom: y };
  return {
    wash: top ? top.hero.box.y + top.hero.box.h + 80 : y,
    title: { x: pad, y: TOP + 52, w: INNER, size: 46, face: "strong" },
    period: { x: pad - 4, y: TOP + 172, w: INNER, size: 104, face: "strong" },
    ...heroFields,
    panel: listed ? listed.panel : null,
    lists: listed ? listed.lists : [],
    stats,
    footer: input.brand ? { icon: { x: pad, y: footerY - 38, w: 44, h: 44 }, text: { x: pad + 56, y: footerY, w: INNER - 56, size: 36, face: "strong" } } : null,
  };
}

export { CARD, CARD_TONE, CARD_WASH, LIST_ROWS, cardLayout };
export type { Box, CardArt, CardFace, CardLayout, CardLayoutInput, CardLine, CardList, CardStat };
