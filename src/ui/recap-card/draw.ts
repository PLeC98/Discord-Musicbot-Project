// 리캡 카드 한 장(세로 9:16)을 그린다. 디스코드 /recap, 채널에 올린 리캡, 대시보드 이야기의 공유가 같은 그림을 쓴다.
// 짜임: 누구의 어느 기간, 1위 곡(큰 앨범아트), 들은 시간과 1위 장르, 많이 들은 곡과 가수 다섯씩, 성향. 대시보드 이야기의 끝 쪽이 이 그림을 그대로 보인다.
// 색은 1위 곡 앨범아트로 만든 머티리얼 체계의 역할 짝(rules/palette의 storyColors)이고 체계 변형과 무늬는 리캡마다 정해진다(rules/recap-look). 값만 받고, @napi-rs/canvas의 그리기는 동기라 워커에서만 부른다

import { createCanvas, loadImage, Path2D, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import { argbFromHex } from "@material/material-color-utilities";
import { DEFAULT_SEED, cardColors, type StoryScheme } from "../../rules/palette.ts";
import { TONE_OF_STYLE, type CardScene, type CardStyle } from "../../rules/recap-look.ts";
import { SEED_SIDE, seedOfPixels } from "../../rules/art-seed.ts";
import { pathOf, radiiOf, type ShapeName } from "../../rules/recap-shapes.ts";
import type { RecapPeriod } from "../../rules/local-clock.ts";
import type { Language } from "../../rules/languages.ts";
import { sharedTextFor } from "../text/shared.ts";
import { ensureFonts } from "../card-render/canvas-fonts.ts";
import { CJK_FAMILIES, FACES, type Face } from "../card-render/fonts.ts";
import { drawIcon } from "../card-render/icon-paths.ts";

/**
 * 그릴 값. 곡, 가수, 방송 이름은 부르는 쪽이 보일 글로 바꿔 준다. songs는 많이 들은 곡(1위 곡이 맨 앞), arts는 그 곡들의 앨범아트(JPEG, 없으면 null),
 * extraArts는 곡 그림이 없을 때 쓸 그림(첫 칸은 1위 방송, 이어 리캡의 다른 그림), genre는 1위 장르 그룹, style은 바탕(색 짜임), scheme은 색 체계 변형, scene은 무늬,
 * brand는 아래의 서명(봇 이름), brandColor는 그림이 하나도 없을 때 색의 씨앗(운영자 임베드 색, #rrggbb)
 */
type RecapCardData = {
  language: Language;
  scope: "guild" | "me";
  name: string | null;
  owner: string | null;
  period: RecapPeriod;
  ongoing: boolean;
  heardMs: number;
  songs: Array<{ title: string; artist: string | null }>;
  artists: string[];
  genre: string | null;
  personality: string | null;
  topBroadcast: string | null;
  style: CardStyle;
  scheme: StoryScheme;
  scene: CardScene;
  brand: string | null;
  arts: Array<Uint8Array | null>;
  extraArts: Array<Uint8Array | null>;
  brandColor: string;
};

/** 카드 크기(px, 세로 9:16)와 안쪽 여백 */
const SIZE = { width: 1080, height: 1920 } as const;
const PAD = 88;
/** 받는 그림 수(많이 들은 곡 줄 수) */
const ARTS = 5;
/** 1위 곡 자리(위 끝 y, 그림 한 변)와 순위 목록의 머리글 y */
const HERO = { y: 488, art: 320 } as const;
const LISTS_Y = 1140;
/** 들은 시간 띠의 위 */
const BAND_Y = 860;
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

// 그림의 대표색(대시보드 화면 색과 같은 계산). 그림이 하나도 없으면 운영자 색, 그것도 틀린 값이면 기본색(대시보드 화면의 씨앗 순서와 같다)
function seedOf(art: Image | null, brandColor: string): number {
  if (!art) return /^#[0-9a-f]{6}$/i.test(brandColor) ? argbFromHex(brandColor) : DEFAULT_SEED;
  const canvas = createCanvas(SEED_SIDE, SEED_SIDE);
  const g = canvas.getContext("2d");
  const crop = Math.min(art.width, art.height);
  g.drawImage(art, (art.width - crop) / 2, (art.height - crop) / 2, crop, crop, 0, 0, SEED_SIDE, SEED_SIDE);
  return seedOfPixels(g.getImageData(0, 0, SEED_SIDE, SEED_SIDE).data);
}

// 바탕: 짜임의 바탕색과 리캡마다 정해진 무늬(이야기 쪽의 바탕 장면과 같은 문법). 무늬는 글이 적은 가장자리와 아래에 짙게, 글 뒤에는 옅게 둔다
function backdrop(g: SKRSContext2D, c: Colors, scene: CardScene, seed: number) {
  g.fillStyle = c.primary_container as string;
  g.fillRect(0, 0, SIZE.width, SIZE.height);
  const accent = c.scene as string;
  const second = c.scene_alt as string;
  g.save();
  if (scene === "rings") {
    // 오른쪽 위에 걸친 M3E 모양 윤곽 다섯 겹
    const radii = radiiOf((["cookie12", "sunny", "flower", "cookie9"] as const)[seed % 4] as ShapeName);
    [1, 0.8, 0.6, 0.42, 0.26].forEach((k, i) => {
      const size = 1500 * k;
      const path = new Path2D();
      path.addPath(new Path2D(pathOf(radii, size)), { a: 1, b: 0, c: 0, d: 1, e: SIZE.width - 360 - size / 2, f: 280 - size / 2 });
      g.globalAlpha = 0.34 - i * 0.05;
      g.strokeStyle = i % 2 ? second : accent;
      g.lineWidth = 10 - i;
      g.stroke(path);
    });
  } else if (scene === "grid") {
    g.globalAlpha = 0.16;
    g.fillStyle = accent;
    for (let y = 24; y < SIZE.height; y += 48) for (let x = 24; x < SIZE.width; x += 48) g.fill(dot(x, y, 5));
  } else if (scene === "waves") {
    // 아래쪽에 M3E 물결 진행 표시 모양의 선 넷
    for (let i = 0; i < 4; i++) {
      const period = 180 + ((seed >> (i * 3)) % 5) * 30;
      const amp = 22 + i * 6;
      const y = SIZE.height - 260 + i * 52;
      g.beginPath();
      g.moveTo(0, y);
      for (let x = 0, n = 0; x < SIZE.width; x += period / 2, n++) g.quadraticCurveTo(x + period / 4, y + (n % 2 ? amp : -amp), x + period / 2, y);
      g.globalAlpha = 0.4 - i * 0.06;
      g.strokeStyle = i % 2 ? second : accent;
      g.lineWidth = 12 - i * 2;
      g.lineCap = "round";
      g.stroke();
    }
  } else {
    // 굵기가 다른 빗금
    g.translate(SIZE.width / 2, SIZE.height / 2);
    g.rotate((seed % 2 ? -24 : 24) * (Math.PI / 180));
    g.globalAlpha = 0.06;
    for (let x = -SIZE.height; x < SIZE.height; x += 128) {
      g.fillStyle = accent;
      g.fillRect(x, -SIZE.height, 44, SIZE.height * 2);
      g.fillStyle = second;
      g.fillRect(x + 80, -SIZE.height, 12, SIZE.height * 2);
    }
  }
  g.restore();
}
const dot = (x: number, y: number, r: number) => {
  const path = new Path2D();
  path.arc(x, y, r, 0, Math.PI * 2);
  return path;
};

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

/** 그림 자리: 모양, 왼쪽 위, 한 변 */
type Place = { shape: ShapeName; x: number; y: number; size: number };
/** 글자색과 강조색 */
type Ink = { ink: string; accent: string };
type CardText = ReturnType<typeof sharedTextFor>["recapCard"];

// 그림 하나를 모양으로 오려 그린다(검은 띠를 뺀 내용의 가운데 정사각형)
function shapedArt(g: SKRSContext2D, art: Image, { shape, x, y, size }: Place) {
  const box = contentOf(art);
  const crop = Math.min(box.w, box.h);
  g.save();
  g.clip(shapeAt(shape, x, y, size));
  g.drawImage(art, box.x + (box.w - crop) / 2, box.y + (box.h - crop) / 2, crop, crop, x, y, size, size);
  g.restore();
}

// 그림이 없는 자리: 같은 모양의 옅은 면에 판의 홈과 음표(화면의 그림 없는 곡과 같은 꾸밈)
function emptyArt(g: SKRSContext2D, ink: string, { shape, x, y, size }: Place) {
  g.save();
  g.clip(shapeAt(shape, x, y, size));
  g.globalAlpha = 0.14;
  g.fillStyle = ink;
  g.fillRect(x, y, size, size);
  g.globalAlpha = 0.24;
  g.strokeStyle = ink;
  g.lineWidth = size / 80;
  for (const k of [0.46, 0.38, 0.3, 0.22]) g.stroke(dot(x + size / 2, y + size / 2, size * k));
  g.restore();
  drawIcon(g, "music_note", { x: x + size * 0.35, y: y + size * 0.35, size: size * 0.3 }, ink);
}

// 순위 목록 한 칸(머리글과 다섯 줄): 번호는 강조색, 이름은 한 줄(넘치면 줄여 보고 말줄임표)
function rankList(g: SKRSContext2D, list: { title: string; names: string[]; x: number; w: number }, { ink, accent }: Ink) {
  const { title, names, x, w } = list;
  text(g, title, x, LISTS_Y, { face: "medium", size: 36, color: ink, maxWidth: w });
  names.forEach((name, i) => {
    const row = LISTS_Y + 84 + i * 78;
    text(g, String(i + 1), x, row, { face: "strong", size: 44, color: accent });
    text(g, name, x + 58, row, { face: i === 0 ? "strong" : "medium", size: 40, color: ink, maxWidth: w - 58, shrink: true });
  });
}

// 머리: 누구의 리캡인지, 기간(작은 줄과 큰 줄). 끝나지 않은 기간이면 큰 글자 옆에 "지금까지"
function header(g: SKRSContext2D, d: RecapCardData, T: CardText, ink: string) {
  const wide = SIZE.width - PAD * 2;
  const when = d.period.kind === "month" ? T.month(d.period.y, d.period.m) : d.period.kind === "quarter" ? T.quarter(d.period.y, d.period.q) : T.year(d.period.y);
  text(g, T.title(d.scope, d.name, d.owner), PAD, 168, { face: "strong", size: 64, color: ink, maxWidth: wide, shrink: true });
  text(g, when.small, PAD, 262, { face: "medium", size: 48, color: ink, maxWidth: wide });
  text(g, when.big, PAD - 6, 410, { face: "strong", size: 140, color: ink, maxWidth: wide });
  if (!d.ongoing) return;
  setFace(g, "strong", 140);
  text(g, T.ongoing, PAD + g.measureText(when.big).width + 24, 410, { face: "medium", size: 48, color: ink });
}

// 1위 곡(곡이 없으면 1위 방송): 큰 그림과 이름
function hero(g: SKRSContext2D, d: RecapCardData, art: Image | null, T: CardText, { ink, accent }: Ink) {
  const top = d.songs[0] ?? (d.topBroadcast ? { title: d.topBroadcast, artist: null } : null);
  if (!top) return;
  const place = { shape: "square" as const, x: PAD, y: HERO.y, size: HERO.art };
  if (art) shapedArt(g, art, place);
  else emptyArt(g, ink, place);
  const tx = PAD + HERO.art + 48;
  const tw = SIZE.width - PAD - tx;
  text(g, d.songs.length ? T.topSong : T.topBroadcast, tx, HERO.y + 80, { face: "medium", size: 36, color: accent, maxWidth: tw });
  text(g, top.title, tx, HERO.y + 170, { face: "strong", size: 64, color: ink, maxWidth: tw, shrink: true });
  if (top.artist) text(g, top.artist, tx, HERO.y + 240, { face: "medium", size: 40, color: ink, maxWidth: tw });
}

// 들은 시간과 1위 장르(없으면 1위 가수)
function band(g: SKRSContext2D, d: RecapCardData, T: CardText, { ink, accent }: Ink) {
  const box = { x: PAD, y: BAND_Y, w: SIZE.width - PAD * 2, h: 196 };
  round(g, box, 56, ink, 0.1);
  const hours = d.heardMs / 3_600_000;
  const amount = hours >= 1 ? { value: hours < 10 ? hours.toFixed(1) : String(Math.round(hours)), unit: T.hours } : { value: String(Math.round(d.heardMs / 60_000)), unit: T.minutes };
  text(g, T.heard, box.x + 48, box.y + 70, { face: "medium", size: 36, color: ink });
  text(g, amount.value, box.x + 44, box.y + 166, { face: "strong", size: 104, color: ink });
  setFace(g, "strong", 104);
  text(g, amount.unit, box.x + 44 + g.measureText(amount.value).width + 14, box.y + 166, { face: "strong", size: 48, color: ink });
  const side = d.genre ? { label: T.topGenre, value: T.genres[d.genre] ?? d.genre } : d.artists[0] ? { label: T.topArtist, value: d.artists[0] } : null;
  if (!side) return;
  const sx = box.x + box.w / 2 + 24;
  text(g, side.label, sx, box.y + 70, { face: "medium", size: 36, color: ink, maxWidth: box.w / 2 - 72 });
  text(g, side.value, sx, box.y + 152, { face: "strong", size: 64, color: accent, maxWidth: box.w / 2 - 72, shrink: true });
}

// 성향
function personality(g: SKRSContext2D, d: RecapCardData, T: CardText, { ink, accent }: Ink) {
  if (!d.personality) return;
  const at = { x: PAD, y: 1600, w: SIZE.width - PAD * 2, h: 156 };
  round(g, at, 52, accent, 0.16);
  text(g, T.personality, at.x + 48, at.y + 62, { face: "medium", size: 34, color: ink });
  text(g, T.personalities[d.personality] ?? d.personality, at.x + 48, at.y + 128, { face: "strong", size: 52, color: ink, maxWidth: at.w - 96, shrink: true });
}

/** 리캡 카드 한 장(JPEG) */
async function drawRecapCard(d: RecapCardData): Promise<Buffer> {
  ensureFonts(true);
  const T = sharedTextFor(d.language).recapCard;
  const load = (jpeg: Uint8Array | null) => (jpeg ? loadImage(Buffer.from(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength)).catch(() => null) : null);
  const arts = await Promise.all(d.arts.slice(0, ARTS).map(load));
  const extras = await Promise.all(d.extraArts.map(load));
  const seed = seedOf([...arts, ...extras].find((art) => art !== null) ?? null, d.brandColor);
  // 큰 칸: 1위 곡이 있으면 그 그림, 없으면 1위 방송과 그 그림(extras 첫 칸). 둘 다 없으면 큰 칸을 두지 않고 그 높이를 머리 위아래로 나눈다
  const heroArt = d.songs.length ? (arts[0] ?? null) : (extras[0] ?? null);
  const shift = d.songs.length || d.topBroadcast ? 0 : (BAND_Y - HERO.y) / 2;
  const c = cardColors(seed, TONE_OF_STYLE[d.style], d.scheme);
  const colors = { ink: c.on_primary_container as string, accent: c.primary as string };
  const canvas = createCanvas(SIZE.width, SIZE.height);
  const g = canvas.getContext("2d");
  backdrop(g, c, d.scene, seed >>> 0);
  g.save();
  g.translate(0, shift);
  header(g, d, T, colors.ink);
  g.restore();
  hero(g, d, heroArt, T, colors);
  g.save();
  g.translate(0, -shift);
  band(g, d, T, colors);
  // 많이 들은 곡과 가수 다섯씩(두 칸)
  const colW = (SIZE.width - PAD * 2 - 56) / 2;
  if (d.songs.length || d.artists.length) round(g, { x: PAD - 32, y: LISTS_Y - 72, w: SIZE.width - PAD * 2 + 64, h: 520 }, 56, colors.ink, 0.08);
  if (d.songs.length) rankList(g, { title: T.topSongs, names: d.songs.map((s) => s.title), x: PAD, w: colW }, colors);
  if (d.artists.length) rankList(g, { title: T.topArtists, names: d.artists, x: d.songs.length ? PAD + colW + 56 : PAD, w: colW }, colors);
  personality(g, d, T, colors);
  g.restore();
  // 서명: 어느 봇이 만든 리캡인지(음표와 봇 이름)
  if (d.brand) {
    drawIcon(g, "music_note", { x: PAD, y: SIZE.height - 112, size: 48 }, colors.accent);
    text(g, d.brand, PAD + 60, SIZE.height - 74, { face: "strong", size: 34, color: colors.ink, maxWidth: SIZE.width - PAD * 2 - 60 });
  }
  return canvas.encode("jpeg", QUALITY);
}

export { drawRecapCard, SIZE as RECAP_CARD_SIZE, ARTS as RECAP_CARD_ARTS };
export type { RecapCardData };
