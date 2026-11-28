// 리캡 카드 한 장(세로 9:16)을 그린다. 디스코드 /recap, 채널에 올린 리캡, 대시보드 이야기의 공유가 같은 그림을 쓴다.
// 짜임은 대시보드 이야기의 간직할 한 장(요약 쪽)과 같다: 기간, 많이 들은 곡의 앨범아트 판, 들은 시간, 1위 곡, 가수, 성향, 방송.
// 색은 1위 곡 앨범아트에서 뽑은 색 체계(어두운 쪽)의 primary-container 바탕에 on-primary-container 글자. 값만 받고, @napi-rs/canvas의 그리기는 동기라 워커에서만 부른다

import { createCanvas, loadImage, Path2D, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import { DEFAULT_SEED, schemeColors } from "../../rules/palette.ts";
import { SEED_SIDE, seedOfPixels } from "../../rules/art-seed.ts";
import { pathOf, radiiOf, type ShapeName } from "../../rules/recap-shapes.ts";
import type { RecapPeriod } from "../../rules/local-clock.ts";
import type { Language } from "../../rules/languages.ts";
import { sharedTextFor } from "../text/shared.ts";
import { ensureFonts } from "../card-render/canvas-fonts.ts";
import { CJK_FAMILIES, FACES, type Face } from "../card-render/fonts.ts";
import { drawIcon } from "../card-render/icon-paths.ts";

/** 그릴 값. 곡, 가수, 방송 이름은 부르는 쪽이 보일 글로 바꿔 준다. arts는 많이 들은 곡의 앨범아트(JPEG, 1위 곡부터, 없으면 null) */
type RecapCardData = {
  language: Language;
  scope: "guild" | "me";
  name: string | null;
  owner: string | null;
  period: RecapPeriod;
  ongoing: boolean;
  heardMs: number;
  topSong: string | null;
  topArtist: string | null;
  personality: string | null;
  topBroadcast: string | null;
  arts: Array<Uint8Array | null>;
};

/** 카드 크기(px, 세로 9:16)와 안쪽 여백 */
const SIZE = { width: 1080, height: 1920 } as const;
const PAD = 88;
/** 앨범아트 판: 세 칸씩 두 줄, 칸 한 변(queue-mosaic/thumbnails의 SQUARE와 같다)과 간격 */
const TILES = 6;
const TILE = 272;
const TILE_GAP = 32;
const SHAPES: ShapeName[] = ["cookie9", "circle", "clover4", "puffy", "cookie12", "flower"];
/** JPEG 품질. 앨범아트가 든 사진이라 손실 압축으로 보낸다 */
const QUALITY = 90;

type Colors = Record<string, string>;

function setFace(g: SKRSContext2D, face: Face, size: number) {
  g.font = `${FACES[face].weight} ${size}px ${CJK_FAMILIES}`;
  g.fontVariationSettings = FACES[face].variations;
  g.fontVariantNumeric = "tabular-nums";
}
/** 값 글자를 줄이는 하한(원래 크기에 대한 비율). 그래도 넘치면 말줄임표 */
const SHRINK_MIN = 0.75;
/** 한 칸에 재 보는 글자 수의 상한. 칸은 이보다 훨씬 짧아 넘는 것은 어차피 잘린다(아주 긴 이름을 글자마다 재지 않게) */
const TEXT_MAX = 120;
// 제어 문자와 쓰기 방향을 바꾸는 문자(곡, 서버, 사람 이름에서 온다)
const UNSHOWN = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/g;

/** x는 왼쪽, y는 기준선. maxWidth를 넘을 때 shrink가 켜져 있으면 글자를 SHRINK_MIN까지 줄여 보고, 그래도 넘치면 뒤를 잘라 말줄임표를 붙인다 */
function text(g: SKRSContext2D, raw: string, x: number, y: number, style: { face: Face; size: number; color: string; maxWidth?: number; shrink?: boolean }) {
  const s = [...raw.replace(UNSHOWN, "")].slice(0, TEXT_MAX).join("");
  let size = style.size;
  setFace(g, style.face, size);
  while (style.shrink && style.maxWidth !== undefined && g.measureText(s).width > style.maxWidth && size > style.size * SHRINK_MIN) setFace(g, style.face, --size);
  let shown = s;
  if (style.maxWidth !== undefined && g.measureText(s).width > style.maxWidth) {
    const chars = [...s];
    while (chars.length && g.measureText(`${chars.join("").trimEnd()}…`).width > style.maxWidth) chars.pop();
    shown = chars.length ? `${chars.join("").trimEnd()}…` : "";
  }
  g.fillStyle = style.color;
  g.textAlign = "left";
  g.fillText(shown, x, y);
}
/** 둥근 칸. color를 alpha만큼 깐다 */
function round(g: SKRSContext2D, { x, y, w, h }: { x: number; y: number; w: number; h: number }, r: number, color: string, alpha: number) {
  g.globalAlpha = alpha;
  g.fillStyle = color;
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fill();
  g.globalAlpha = 1;
}
/** 모양 경로(한 변 size, 왼쪽 위 x, y) */
function shapeAt(shape: ShapeName, x: number, y: number, size: number): Path2D {
  const path = new Path2D();
  path.addPath(new Path2D(pathOf(radiiOf(shape), size)), { a: 1, b: 0, c: 0, d: 1, e: x, f: y });
  return path;
}

// 1위 곡 앨범아트의 대표색(대시보드 화면 색과 같은 계산). 그림이 없거나 못 읽으면 기본색
function seedOf(art: Image | null): number {
  if (!art) return DEFAULT_SEED;
  const canvas = createCanvas(SEED_SIDE, SEED_SIDE);
  const g = canvas.getContext("2d");
  const crop = Math.min(art.width, art.height);
  g.drawImage(art, (art.width - crop) / 2, (art.height - crop) / 2, crop, crop, 0, 0, SEED_SIDE, SEED_SIDE);
  return seedOfPixels(g.getImageData(0, 0, SEED_SIDE, SEED_SIDE).data);
}

// 바탕: 색면과 흐르는 빛 덩어리 둘, 옅은 모양 둘(이야기 무대의 바탕과 같은 꾸밈)
function backdrop(g: SKRSContext2D, c: Colors) {
  g.fillStyle = c.primary_container as string;
  g.fillRect(0, 0, SIZE.width, SIZE.height);
  const glow = (x: number, y: number, r: number, color: string, alpha: number) => {
    const fill = g.createRadialGradient(x, y, 0, x, y, r);
    g.globalAlpha = alpha;
    fill.addColorStop(0, color);
    fill.addColorStop(1, "transparent");
    g.fillStyle = fill;
    g.fillRect(x - r, y - r, r * 2, r * 2);
    g.globalAlpha = 1;
  };
  glow(140, 260, 760, c.primary as string, 0.4);
  glow(SIZE.width - 60, SIZE.height - 280, 820, c.tertiary as string, 0.32);
  g.globalAlpha = 0.12;
  g.fillStyle = c.on_primary_container as string;
  g.fill(shapeAt("softBurst", SIZE.width - 330, -110, 460));
  g.fill(shapeAt("flower", -140, SIZE.height - 420, 380));
  g.globalAlpha = 1;
}

/** 검은 띠로 볼 밝기(0 ~ 255)의 상한과 띠를 재는 작은 그림의 폭(px) */
const BAR_LUMA = 40;
const PROBE = 64;

// 그림 안의 검은 띠(4:3 영상을 담은 16:9 썸네일 등)를 뺀 내용 상자. 가장자리부터 평균 밝기가 BAR_LUMA 아래인 행과 열을 걷어 낸다
function contentOf(art: Image): { x: number; y: number; w: number; h: number } {
  const w = PROBE;
  const h = Math.max(1, Math.round((PROBE * art.height) / art.width));
  const probe = createCanvas(w, h).getContext("2d");
  probe.drawImage(art, 0, 0, w, h);
  const px = probe.getImageData(0, 0, w, h).data;
  const luma = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return 0.299 * (px[i] ?? 0) + 0.587 * (px[i + 1] ?? 0) + 0.114 * (px[i + 2] ?? 0);
  };
  const row = (y: number) => Array.from({ length: w }, (_, x) => luma(x, y)).reduce((a, b) => a + b, 0) / w;
  const col = (x: number) => Array.from({ length: h }, (_, y) => luma(x, y)).reduce((a, b) => a + b, 0) / h;
  let top = 0;
  let bottom = h - 1;
  let left = 0;
  let right = w - 1;
  while (top < bottom && row(top) < BAR_LUMA) top++;
  while (bottom > top && row(bottom) < BAR_LUMA) bottom--;
  while (left < right && col(left) < BAR_LUMA) left++;
  while (right > left && col(right) < BAR_LUMA) right--;
  // 거의 다 어두운 그림이면 띠가 아니라 그림이다
  if (bottom - top < h / 3 || right - left < w / 3) return { x: 0, y: 0, w: art.width, h: art.height };
  const sx = art.width / w;
  const sy = art.height / h;
  return { x: left * sx, y: top * sy, w: (right - left + 1) * sx, h: (bottom - top + 1) * sy };
}

// 앨범아트 판: 칸마다 다른 모양으로 오린다(검은 띠를 뺀 내용의 가운데 정사각형). 있는 그림만 세 칸씩, 줄마다 가운데 맞춤
function tiles(g: SKRSContext2D, arts: Image[], top: number) {
  arts.slice(0, TILES).forEach((art, i) => {
    const inRow = Math.min(3, arts.length - Math.floor(i / 3) * 3);
    const left = (SIZE.width - (TILE * inRow + TILE_GAP * (inRow - 1))) / 2;
    const x = left + (i % 3) * (TILE + TILE_GAP);
    const y = top + Math.floor(i / 3) * (TILE + TILE_GAP);
    const box = contentOf(art);
    const crop = Math.min(box.w, box.h);
    g.save();
    g.clip(shapeAt(SHAPES[i % SHAPES.length] as ShapeName, x, y, TILE));
    g.drawImage(art, box.x + (box.w - crop) / 2, box.y + (box.h - crop) / 2, crop, crop, x, y, TILE, TILE);
    g.restore();
  });
}

// 그림이 하나도 없으면 판 자리에 큰 모양 하나와 음표
function emptyTiles(g: SKRSContext2D, ink: string, top: number) {
  const size = TILE * 2 + TILE_GAP;
  const x = (SIZE.width - size) / 2;
  g.globalAlpha = 0.14;
  g.fillStyle = ink;
  g.fill(shapeAt("cookie12", x, top, size));
  g.globalAlpha = 1;
  drawIcon(g, "music_note", { x: x + size / 2 - 96, y: top + size / 2 - 96, size: 192 }, ink);
}

/** 리캡 카드 한 장(JPEG) */
async function drawRecapCard(d: RecapCardData): Promise<Buffer> {
  ensureFonts();
  const T = sharedTextFor(d.language).recapCard;
  const arts = await Promise.all(d.arts.slice(0, TILES).map((jpeg) => (jpeg ? loadImage(Buffer.from(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength)).catch(() => null) : null)));
  const c = schemeColors(seedOf(arts[0] ?? null), true);
  const ink = c.on_primary_container as string;
  const canvas = createCanvas(SIZE.width, SIZE.height);
  const g = canvas.getContext("2d");
  backdrop(g, c);

  // 머리: 누구의 리캡인지, 기간(작은 줄과 큰 줄)
  const wide = SIZE.width - PAD * 2;
  const when = d.period.kind === "month" ? T.month(d.period.y, d.period.m) : d.period.kind === "quarter" ? T.quarter(d.period.y, d.period.q) : T.year(d.period.y);
  text(g, T.title(d.scope, d.name, d.owner), PAD, 176, { face: "medium", size: 44, color: ink, maxWidth: wide });
  text(g, when.small, PAD, 268, { face: "medium", size: 56, color: ink, maxWidth: wide });
  text(g, when.big, PAD - 8, 470, { face: "strong", size: 210, color: ink, maxWidth: wide });
  // 끝나지 않은 기간이면 큰 글자 옆에 "지금까지"
  if (d.ongoing) {
    setFace(g, "strong", 210);
    text(g, T.ongoing, PAD + g.measureText(when.big).width + 24, 470, { face: "medium", size: 56, color: ink });
  }

  const shown = arts.filter((art): art is Image => art !== null);
  if (shown.length) tiles(g, shown, shown.length > 3 ? 560 : 560 + (TILE + TILE_GAP) / 2);
  else emptyTiles(g, ink, 560);

  // 들은 시간
  const hours = d.heardMs / 3_600_000;
  const amount = hours >= 1 ? { value: hours < 10 ? hours.toFixed(1) : String(Math.round(hours)), unit: T.hours } : { value: String(Math.round(d.heardMs / 60_000)), unit: T.minutes };
  round(g, { x: PAD, y: 1200, w: wide, h: 190 }, 48, ink, 0.12);
  text(g, T.heard, PAD + 48, 1312, { face: "medium", size: 44, color: ink });
  setFace(g, "medium", 44);
  const labelWidth = g.measureText(T.heard).width;
  text(g, amount.value, PAD + 48 + labelWidth + 36, 1340, { face: "strong", size: 128, color: ink });
  setFace(g, "strong", 128);
  const valueWidth = g.measureText(amount.value).width;
  text(g, amount.unit, PAD + 48 + labelWidth + 36 + valueWidth + 18, 1340, { face: "strong", size: 56, color: ink });

  // 1위 곡, 가수, 성향, 방송: 두 칸씩, 홀수면 마지막 칸을 넓게
  const items = [d.topSong ? { label: T.topSong, value: d.topSong } : null, d.topArtist ? { label: T.topArtist, value: d.topArtist } : null, d.personality ? { label: T.personality, value: T.personalities[d.personality] ?? d.personality } : null, d.topBroadcast ? { label: T.topBroadcast, value: d.topBroadcast } : null].filter((one): one is { label: string; value: string } => one !== null);
  const cell = { w: (wide - 28) / 2, h: 190 };
  items.forEach((item, i) => {
    const full = items.length % 2 === 1 && i === items.length - 1;
    const x = PAD + (full ? 0 : (i % 2) * (cell.w + 28));
    const y = 1424 + Math.floor(i / 2) * (cell.h + 28);
    const w = full ? wide : cell.w;
    round(g, { x, y, w, h: cell.h }, 44, ink, 0.12);
    text(g, item.label, x + 40, y + 70, { face: "medium", size: 38, color: ink, maxWidth: w - 80 });
    text(g, item.value, x + 40, y + 144, { face: "strong", size: 56, color: ink, maxWidth: w - 80, shrink: true });
  });
  return canvas.encode("jpeg", QUALITY);
}

export { drawRecapCard, SIZE as RECAP_CARD_SIZE };
export type { RecapCardData };
