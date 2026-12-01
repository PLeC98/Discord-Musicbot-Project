// 리캡 카드(요약 한 장)의 배치. 봇이 그리는 카드 그림(ui/recap-card)과 대시보드 이야기의 끝 쪽(RecapCardFace)이 같은 값으로 그려
// 화면에서 본 것과 공유한 그림이 같은 짜임이 된다. 좌표는 카드 그림의 px(1080 × 1920)이고 화면은 무대 폭에 맞춰 줄인다.
// 위에서부터 머리(누구의 리캡 띠, 서명 띠, 연도, 거대한 기간 글자), 1위 그림(쿠키 받침판 위 정사각형 그림, 주변 그림 둘, 성향 배지), 1위 곡 이름, 목록 블록,
// 숫자(들은 시간 모양과 칸)가 차례로 놓이고, 뒤에는 바탕에 번지는 색 셋이 깔린다. 겉모습(색조 면, 모양, 부드러운 그림자)은 대시보드(M3 Expressive)와 같다. 목록이 짧아 남는 높이는 1위 그림을 키우는 데 먼저 쓰고, 나머지는 구역 사이에 나눈다

import type { ShapeName } from "./recap-shapes.ts";

/** 카드 크기(px, 세로 9:16)와 좌우 여백 */
const CARD = { width: 1080, height: 1920, pad: 64 } as const;
/** 윤곽 띠(서명)의 테두리 두께(px) */
const CARD_OUTLINE = 3;
/** 1위 그림의 그림자: 아래로 내린 거리, 흐림 반지름(px), 불투명도 */
const HERO_SHADOW = { y: 20, blur: 48, alpha: 0.28 } as const;
/** 바탕에 번지는 색 셋(cardPaint의 blobs 차례)의 중심 좌표와 반지름(px). 중심에서 반지름 끝까지 투명해진다 */
const CARD_BLOBS = [
  { cx: 994, cy: 115, r: 950 },
  { cx: -43, cy: 845, r: 990 },
  { cx: 1080, cy: 1229, r: 820 },
] as const;

/** 글자 굵기: strong(제목, 값), medium(라벨, 이름) */
type CardFace = "strong" | "medium";
type Box = { x: number; y: number; w: number; h: number };
/** 글자 한 줄. y는 기준선, w는 넘치면 잘라 내는 폭. center면 x는 가운데, end면 x는 오른쪽 끝 */
type CardLine = { x: number; y: number; w: number; size: number; face: CardFace; center?: boolean; end?: boolean };
/** 글자가 든 띠(알약). 폭은 글자 길이에 맞추고 maxW에서 자른다. right면 x는 오른쪽 끝, center면 가운데. outline이면 채우지 않고 윤곽만 */
type CardTape = { x: number; y: number; h: number; size: number; maxW: number; right?: boolean; center?: boolean; outline?: boolean };
/** 모양으로 오린 그림. ring은 테두리 두께(겹친 그림 사이를 가른다), rotate는 모양의 회전 각도(도) */
type CardArt = { box: Box; shape: ShapeName; rotate: number; ring: number };
/** 순위 목록 한 열: 머리글과 줄마다 번호, 그림, 이름 */
type CardList = { label: CardLine; rows: Array<{ rank: CardLine; art: Box; name: CardLine }> };
/** 숫자 하나. burst면 해 모양(가운데에 라벨, 값, 단위 세 줄, rotate는 모양의 회전 각도), 아니면 넓은 칸 한 줄(왼쪽에 라벨, 오른쪽 끝에 값과 단위) */
type CardStat = { box: Box; burst: boolean; rotate: number; label: CardLine; value: CardLine; unit: CardLine };

type CardLayout = {
  /** 누구의 리캡(채운 띠), 서명(윤곽 띠, 없으면 null) */
  title: CardTape;
  brand: CardTape | null;
  /**
   * 기간: 거대한 글자의 기준선 왼쪽 끝(x, y)과 크기, 진행 중 표시의 크기(거대한 글자 오른쪽, 글자 높이 가운데).
   * 연도(kicker)는 머리 띠 오른쪽에 gap만큼 띄운 같은 줄(x는 띠 끝에서 그리는 쪽이 정한다, 연간 리캡에는 없음)
   */
  period: { x: number; y: number; size: number; ongoing: number; kicker: CardLine; gap: number };
  /** 1위 곡(없으면 1위 방송) 그림: 모서리가 둥근 정사각형(알아볼 수 있게 모양대로 오리지 않는다), 뒤에 쿠키 받침판 */
  hero: { box: Box; radius: number; plate: CardArt } | null;
  /** 주변 그림(차례대로) */
  orbit: CardArt[];
  /** 성향 배지: 가운데 x, 위 y, 높이(폭은 글자로 정한다) */
  badge: { cx: number; y: number; h: number; size: number; maxW: number } | null;
  /** 1위 곡 라벨 띠, 이름, 가수 */
  caption: { pill: CardTape; name: CardLine; sub: CardLine } | null;
  /** 목록 두 열을 담는 블록(없으면 null) */
  panel: { box: Box; radius: number } | null;
  lists: CardList[];
  stats: CardStat[];
};

/** 배치에 쓰는 값: songs, artists는 목록 줄 수, hero는 큰 그림 칸 유무, orbit은 주변에 놓을 그림 수, stats는 숫자 수(첫째가 들은 시간), badge는 성향, brand는 서명 */
type CardLayoutInput = { songs: number; artists: number; hero: boolean; orbit: number; stats: number; badge: boolean; brand: boolean };

/** 목록 한 열의 줄 수 상한 */
const LIST_ROWS = 5;
/** 주변 그림 수의 상한 */
const ORBIT_SLOTS = 2;

const { width: W, height: H, pad: PAD } = CARD;
const INNER = W - PAD * 2;
/** 머리: 띠의 위 끝과 높이, 서명 띠 폭의 상한, 연도의 크기와 띠 옆에 남겨 둘 폭, 거대한 기간 글자의 기준선과 크기, 머리 아래 끝(기간 글자 기준선에서 띄운다) */
const TAPE_Y = 60;
const TAPE_H = 64;
const BRAND_MAX = 340;
const KICKER_SIZE = 38;
const KICKER_ROOM = 190;
const PERIOD_Y = 340;
const PERIOD_SIZE = 210;
const HEAD_BOTTOM = PERIOD_Y + 24;
/** 숫자, 한글 윗선의 높이(글자 크기에 대한 비율) */
const CAP = 0.74;
/** 1위 그림의 한 변(하한, 상한)과 그림 한 변에 대한 받침판 비율 */
const HERO = 380;
const HERO_MAX = 600;
const PLATE = 1.22;
/** 1위 곡 이름 칸(라벨 띠, 이름, 가수)의 높이 */
const CAPTION_H = 224;
/** 목록 블록: 좌우 여백, 안쪽 여백, 머리글에서 첫 줄까지, 줄 간격, 줄마다의 그림, 번호 칸, 두 열 사이 */
const PANEL_X = 40;
const PANEL_PAD = 32;
const LIST_HEAD = 96;
const ROW = 60;
const ROW_ART = 52;
const RANK_W = 42;
const COL_GAP = 40;
/** 해 모양 옆 칸이 하나일 때 칸의 높이, 들은 시간 해 모양의 한 변(숫자 구역의 높이), 칸 사이 간격 */
const STAT_H = 132;
const BURST = 280;
const STAT_GAP = 20;
/** 해 모양 안 세 줄(라벨, 값, 단위)의 크기와 굵기, 줄 사이(px, 윗선과 기준선 사이) */
const BURST_LINES: Array<{ size: number; face: CardFace }> = [
  { size: 30, face: "medium" },
  { size: 76, face: "strong" },
  { size: 30, face: "strong" },
];
const BURST_LINE_GAP = 26;
/** 해 모양 안쪽 원의 반지름(해 모양 한 변의 절반에 대한 비율, sunny 모양의 골짜기)과 그 안에서 글자를 띄울 여백(px) */
const BURST_INNER = 0.86;
const BURST_MARGIN = 12;
/** 기준선 아래로 내려가는 글자 부분(글자 크기에 대한 비율) */
const DESCENT = 0.2;
/** 해 모양 가운데에서 dy만큼 떨어진 높이의 글자 폭: 안쪽 원의 그 높이 너비에서 양옆 여백을 뺀다 */
const burstChord = (dy: number) => {
  const r = (BURST / 2) * BURST_INNER;
  return Math.max(0, 2 * Math.sqrt(Math.max(0, r * r - dy * dy)) - BURST_MARGIN * 2);
};
/** 숫자 칸 라벨(재생, 1위 장르, 들은 날)의 폭. 남은 폭은 값 */
const STAT_LABEL = 190;
/** 구역 사이 간격의 하한과 아래 여백 */
const GAP = 30;
const BOTTOM = 40;
/** 내용이 적어 남는 높이로 목록을 키우는 배율의 상한 */
const LIST_GROW = 1.3;
/** 주변 그림의 위치(1위 그림 가운데에서 그림 가운데까지, 1위 그림 한 변에 대한 비율), 크기, 모양 */
const ORBIT: Array<{ dx: number; dy: number; size: number; shape: ShapeName; rotate: number }> = [
  { dx: -0.82, dy: -0.1, size: 170, shape: "clover4", rotate: -10 },
  { dx: 0.8, dy: 0.32, size: 156, shape: "flower", rotate: 12 },
];

const PANEL_W = W - PANEL_X * 2;

// 1위 그림(한 변 side, 받침판 위 끝 top)과 주변 그림, 성향 배지, 그 아래 1위 곡 이름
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
  // 1위 곡 이름 묶음은 가운데 정렬(그림과 같은 중심축)
  const caption = {
    pill: { x: W / 2, y: below, h: 56, size: 34, maxW: INNER, center: true },
    name: { x: W / 2, y: below + 56 + 92, w: INNER, size: 84, face: "strong" as const, center: true },
    sub: { x: W / 2, y: below + 56 + 156, w: INNER, size: 40, face: "medium" as const, center: true },
  };
  return { hero, orbit, badge, caption, bottom: below + CAPTION_H };
}

// 목록 블록의 높이(줄 수 rows, 배율 k)
const listHeight = (rows: number, k: number) => (rows ? (LIST_HEAD + (rows - 1) * ROW + ROW_ART) * k + PANEL_PAD + 6 : 0);

// 목록 블록(위 끝 y, 줄 수 rows, 배율 k): 곡과 가수가 모두 있으면 두 열
function listsPart(input: CardLayoutInput, rows: number, y: number, k: number) {
  const h = listHeight(rows, k);
  const panel = { box: { x: PANEL_X, y, w: PANEL_W, h }, radius: 48 };
  const contentW = PANEL_W - PANEL_PAD * 2;
  const columns = [input.songs, input.artists].filter((n) => n > 0);
  const colW = columns.length > 1 ? (contentW - COL_GAP) / 2 : contentW;
  const lists: CardList[] = columns.map((n, col) => {
    const x = PANEL_X + PANEL_PAD + col * (colW + COL_GAP);
    const art = ROW_ART * k;
    const nameX = x + RANK_W * k + art + 16;
    return {
      label: { x, y: y + 64 * k, w: colW, size: 36 * k, face: "strong" },
      rows: Array.from({ length: Math.min(n, rows) }, (_, i) => {
        const rowTop = y + (LIST_HEAD + i * ROW) * k;
        const base = rowTop + art / 2 + 13 * k;
        return {
          rank: { x, y: base, w: RANK_W * k, size: 38 * k, face: "strong" as const },
          art: { x: x + RANK_W * k, y: rowTop, w: art, h: art },
          name: { x: nameX, y: base, w: x + colW - nameX, size: 36 * k, face: i === 0 ? ("strong" as const) : ("medium" as const) },
        };
      }),
    };
  });
  return { panel, lists };
}

// 숫자 구역(위 끝 top, 개수 n): 첫째(들은 시간)는 해 모양, 나머지는 그 오른쪽에 위아래로 쌓은 넓은 칸(긴 장르 이름도 들어가게). 구역 높이는 해 모양과 같다
function statsPart(n: number, top: number): CardStat[] {
  const burstBox = { x: PAD - 12, y: top, w: BURST, h: BURST };
  const cx = burstBox.x + BURST / 2;
  const cy = burstBox.y + BURST / 2;
  // 세 줄(라벨, 값, 단위)을 한 덩어리로 가운데에 모으고, 줄마다 폭은 그 줄이 닿는 높이에서 안쪽 원이 허락하는 만큼(둥근 모양은 위아래로 갈수록 좁다)
  const lines = BURST_LINES.map((one) => ({ ...one, cap: one.size * CAP }));
  const height = lines.reduce((sum, one) => sum + one.cap, 0) + BURST_LINE_GAP * (lines.length - 1);
  let at = cy - height / 2;
  const [label, value, unit] = lines.map((one): CardLine => {
    const top = at;
    at += one.cap + BURST_LINE_GAP;
    const base = top + one.cap;
    const far = Math.max(Math.abs(top - cy), Math.abs(base + one.size * DESCENT - cy));
    return { x: cx, y: base, w: burstChord(far), size: one.size, face: one.face, center: true };
  }) as [CardLine, CardLine, CardLine];
  const first: CardStat = { box: burstBox, burst: true, rotate: -6, label, value, unit };
  const x = burstBox.x + BURST + 24;
  const w = W - PAD + 20 - x;
  const rest = n - 1;
  const h = rest > 1 ? (BURST - STAT_GAP) / 2 : STAT_H;
  const boxes = Array.from({ length: rest }, (_, i): CardStat => {
    const y = rest > 1 ? top + i * (h + STAT_GAP) : top + (BURST - h) / 2;
    const base = y + h / 2;
    return { box: { x, y, w, h }, burst: false, rotate: 0, label: { x: x + 36, y: base + 12, w: STAT_LABEL, size: 34, face: "medium" }, value: { x: x + w - 36, y: base + 22, w: w - 72 - STAT_LABEL - 24, size: 60, face: "strong", end: true }, unit: { x: x + w - 36, y: base + 22, w: 0, size: 32, face: "strong", end: true } };
  });
  return n > 0 ? [first, ...boxes] : [];
}

// 높이 계산: 머리, 그림과 이름, 목록, 숫자. 남는 높이는 1위 그림에 먼저 쓰고(상한까지), 그다음 목록을 키우는 데 남는 높이의 절반까지(배율 상한까지),
// 나머지는 구역 사이와 아래 끝에 고르게 나눈다(한곳에 여백이 몰리지 않게)
function measure(input: CardLayoutInput) {
  const rows = Math.max(Math.min(input.songs, LIST_ROWS), Math.min(input.artists, LIST_ROWS));
  const baseList = listHeight(rows, 1);
  const statsH = input.stats ? BURST : 0;
  const gaps = Number(input.hero) + Number(rows > 0) + Number(input.stats > 0);
  const room = H - BOTTOM - HEAD_BOTTOM - (input.hero ? CAPTION_H + 16 : 0) - baseList - statsH;
  const side = input.hero ? Math.min(HERO_MAX, Math.max(HERO, (room - GAP * gaps) / PLATE)) : 0;
  let spare = room - side * PLATE - GAP * gaps;
  const k = rows && spare > 0 ? Math.min(LIST_GROW, 1 + spare / 2 / (baseList - PANEL_PAD - 6)) : 1;
  spare -= listHeight(rows, k) - baseList;
  const gap = GAP + Math.max(0, spare) / (gaps + 1);
  return { rows, k, listH: listHeight(rows, k), side, gap };
}

function cardLayout(input: CardLayoutInput): CardLayout {
  const { rows, k, listH, side, gap } = measure(input);
  let y = HEAD_BOTTOM;
  const top = input.hero ? heroPart(input, side, y + gap * 0.5) : null;
  if (top) y = top.bottom;
  const listed = rows ? listsPart(input, rows, y + gap, k) : null;
  if (listed) y += gap + listH;
  const stats = input.stats ? statsPart(input.stats, y + gap) : [];
  return {
    title: { x: PAD, y: TAPE_Y, h: TAPE_H, size: 36, maxW: INNER - KICKER_ROOM - (input.brand ? BRAND_MAX + 24 : 0) },
    brand: input.brand ? { x: W - PAD, y: TAPE_Y + 3, h: TAPE_H - 6, size: 34, maxW: BRAND_MAX, right: true, outline: true } : null,
    period: { x: PAD - 10, y: PERIOD_Y, size: PERIOD_SIZE, ongoing: 32, kicker: { x: PAD, y: TAPE_Y + TAPE_H / 2 + KICKER_SIZE * 0.36, w: KICKER_ROOM - 20, size: KICKER_SIZE, face: "strong" }, gap: 20 },
    hero: top ? top.hero : null,
    orbit: top ? top.orbit : [],
    badge: top ? top.badge : null,
    caption: top ? top.caption : null,
    panel: listed ? listed.panel : null,
    lists: listed ? listed.lists : [],
    stats,
  };
}

export { BURST_INNER, CAP, CARD, CARD_BLOBS, CARD_OUTLINE, DESCENT, HERO_SHADOW, LIST_ROWS, ORBIT_SLOTS, cardLayout };
export type { Box, CardArt, CardFace, CardLayout, CardLayoutInput, CardLine, CardList, CardStat, CardTape };
