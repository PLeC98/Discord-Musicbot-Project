// 리캡 카드 한 장(세로 9:16)을 그린다. 디스코드 /recap, 채널에 올린 리캡, 대시보드 이야기의 공유가 같은 그림을 쓴다.
// 배치는 rules/recap-card-layout, 무엇을 넣을지는 rules/recap-card-content로, 대시보드 이야기의 끝 쪽(RecapCardFace)과 같다.
// 색은 앨범아트로 만든 머티리얼 체계의 역할 짝(rules/palette의 cardColors)이고 체계 변형은 리캡마다 정해진다(rules/recap-look). 값만 받고, @napi-rs/canvas의 그리기는 동기라 워커에서만 부른다

import { createCanvas, loadImage, Path2D, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import { argbFromHex } from "@material/material-color-utilities";
import { DEFAULT_SEED, cardColors, type StoryScheme } from "../../rules/palette.ts";
import { TONE_OF_STYLE, type CardStyle } from "../../rules/recap-look.ts";
import { SEED_SIDE, seedOfPixels } from "../../rules/art-seed.ts";
import { pathOf, radiiOf, type ShapeName } from "../../rules/recap-shapes.ts";
import { CARD, cardLayout, type CardArt, type CardLayout, type CardLine, type CardStat } from "../../rules/recap-card-layout.ts";
import { cardArts, cardStats, seedArtOf } from "../../rules/recap-card-content.ts";
import type { RecapPeriod } from "../../rules/local-clock.ts";
import type { Language } from "../../rules/languages.ts";
import { sharedTextFor } from "../text/shared.ts";
import { ensureFonts } from "../card-render/canvas-fonts.ts";
import { CJK_FAMILIES, FACES, type Face } from "../card-render/fonts.ts";
import { drawIcon } from "../card-render/icon-paths.ts";

/**
 * 그릴 값. 곡, 가수, 방송 이름은 부르는 쪽이 보일 글로 바꿔 준다. songs는 많이 들은 곡(1위 곡이 맨 앞), arts는 그 곡들의 앨범아트(JPEG, 없으면 null),
 * extraArts는 곡 그림이 없을 때 쓸 그림(첫 칸은 1위 방송, 이어 리캡의 다른 그림), artistArts는 가수 줄의 그림, plays, days는 재생 수와 들은 날 수,
 * genre는 1위 장르 그룹, style은 바탕(색 짜임), scheme은 색 체계 변형,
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
  plays: number;
  days: number;
  songs: Array<{ title: string; artist: string | null }>;
  artists: string[];
  genre: string | null;
  personality: string | null;
  topBroadcast: string | null;
  style: CardStyle;
  scheme: StoryScheme;
  brand: string | null;
  arts: Array<Uint8Array | null>;
  extraArts: Array<Uint8Array | null>;
  artistArts: Array<Uint8Array | null>;
  brandColor: string;
};

/** 받는 그림 수(많이 들은 곡 줄 수) */
const ARTS = 5;
/** 흐린 그림 위에 덮는 바탕색의 불투명도(바탕마다). 밝은 바탕은 그림의 중간 밝기가 탁하게 남지 않게 더 덮는다 */
const VEIL = { vivid: 0.45, dark: 0.5, light: 0.74 } as const;
/** 패널(목록, 숫자 칸)에 까는 글자색의 불투명도(바탕마다). 바탕과 밝기 차가 눈에 띄게 */
const PANEL = { vivid: 0.12, dark: 0.09, light: 0.07 } as const;
/** 흐린 그림의 그라데이션이 바탕색에 다 닿는 자리(wash 끝에서 위로, px) */
const EDGE = 40;
/** JPEG 품질. 앨범아트가 든 사진이라 손실 압축으로 보낸다 */
const QUALITY = 90;

type Colors = Record<string, string>;

function setFace(g: SKRSContext2D, face: Face, size: number) {
  g.font = `${FACES[face].weight} ${size}px ${CJK_FAMILIES}`;
  g.fontVariationSettings = FACES[face].variations;
  g.fontVariantNumeric = "tabular-nums";
}
/** 한 칸에 재 보는 글자 수의 상한. 칸은 이보다 훨씬 짧아 넘는 것은 어차피 잘린다(아주 긴 이름을 글자마다 재지 않게) */
const TEXT_MAX = 120;
// 제어 문자와 쓰기 방향을 바꾸는 문자(곡, 서버, 사람 이름에서 온다)
const UNSHOWN = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/g;

/** x는 왼쪽, y는 기준선. maxWidth를 넘으면 뒤를 잘라 말줄임표를 붙인다(대시보드의 같은 카드가 글자를 줄이지 않고 자르므로 맞춘다) */
function text(g: SKRSContext2D, raw: string, x: number, y: number, style: { face: Face; size: number; color: string; maxWidth?: number }) {
  const s = [...raw.replace(UNSHOWN, "")].slice(0, TEXT_MAX).join("");
  setFace(g, style.face, style.size);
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
function shapeAt(shape: ShapeName, x: number, y: number, size: number, rotate = 0): Path2D {
  const path = new Path2D();
  path.addPath(new Path2D(pathOf(radiiOf(shape), size, rotate)), { a: 1, b: 0, c: 0, d: 1, e: x, f: y });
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
type Place = { shape: ShapeName; x: number; y: number; size: number; rotate?: number };
/** 글자색과 강조색 */
type Ink = { ink: string; accent: string };
type CardText = ReturnType<typeof sharedTextFor>["recapCard"];

// 그림 하나를 모양으로 오려 그린다(검은 띠를 뺀 내용의 가운데 정사각형)
function shapedArt(g: SKRSContext2D, art: Image, { shape, x, y, size, rotate = 0 }: Place) {
  const box = contentOf(art);
  const crop = Math.min(box.w, box.h);
  g.save();
  g.clip(shapeAt(shape, x, y, size, rotate));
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

// 글자 한 줄(배치의 칸에)
function line(g: SKRSContext2D, raw: string, at: CardLine, color: string) {
  text(g, raw, at.x, at.y, { face: at.face, size: at.size, color, maxWidth: at.w });
}

// 위쪽 바탕: 1위 그림을 크게 흐려 깔고 아래로 바탕색과 그라데이션으로 잇는다(그림이 없으면 바탕색 그대로). 그 위에 1위 그림 뒤의 큰 모양.
// 흐린 그림은 wash 높이 안에만 그려 아래 글자 뒤로 무늬가 지나가지 않게 한다
function backdrop(g: SKRSContext2D, layout: CardLayout, { art, c, turn, veil }: { art: Image | null; c: Colors; turn: number; veil: number }) {
  const wash = layout.wash;
  if (art) {
    g.save();
    g.beginPath();
    g.rect(0, 0, CARD.width, wash);
    g.clip();
    const box = contentOf(art);
    const crop = Math.min(box.w, box.h);
    const side = Math.max(CARD.width, wash) * 1.25;
    g.filter = "blur(72px) saturate(1.3)";
    g.drawImage(art, box.x + (box.w - crop) / 2, box.y + (box.h - crop) / 2, crop, crop, (CARD.width - side) / 2, (wash - side) / 2, side, side);
    g.filter = "none";
    // 그림의 색이 바탕 짜임과 어울리게 바탕색을 한 겹 덮고, 아래 끝은 바탕색으로 그라데이션한다
    g.globalAlpha = veil;
    g.fillStyle = c.primary_container as string;
    g.fillRect(0, 0, CARD.width, wash);
    g.globalAlpha = 1;
    const fade = g.createLinearGradient(0, wash * 0.6, 0, wash - EDGE);
    fade.addColorStop(0, withAlpha(c.primary_container as string, 0));
    fade.addColorStop(1, c.primary_container as string);
    g.fillStyle = fade;
    g.fillRect(0, 0, CARD.width, wash);
    g.restore();
    // 흐림 필터가 잘린 끝에 남기는 한 줄을 바탕색으로 덮는다
    g.fillStyle = c.primary_container as string;
    g.fillRect(0, wash - EDGE, CARD.width, EDGE * 2);
  }
  if (!layout.hero) return;
  const back = layout.backdrop;
  g.save();
  g.globalAlpha = 0.5;
  g.fillStyle = c.scene_muted as string;
  g.fill(shapeAt(back.shape, back.box.x, back.box.y, back.box.w, turn));
  g.restore();
}
const withAlpha = (hex: string, alpha: number) =>
  `${hex.slice(0, 7)}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, "0")}`;

// 1위 그림: 둥근 모서리, 아래로 그림자
function heroArt(g: SKRSContext2D, art: Image | null, hero: NonNullable<CardLayout["hero"]>, ink: string) {
  const { x, y, w, h } = hero.box;
  g.save();
  g.shadowColor = "rgba(0, 0, 0, 0.28)";
  g.shadowBlur = 64;
  g.shadowOffsetY = 24;
  g.fillStyle = ink;
  g.beginPath();
  g.roundRect(x, y, w, h, hero.radius);
  g.fill();
  g.restore();
  g.save();
  g.beginPath();
  g.roundRect(x, y, w, h, hero.radius);
  g.clip();
  if (art) {
    const box = contentOf(art);
    const crop = Math.min(box.w, box.h);
    g.drawImage(art, box.x + (box.w - crop) / 2, box.y + (box.h - crop) / 2, crop, crop, x, y, w, h);
  }
  g.restore();
  if (!art) emptyArt(g, ink, { shape: "square", x, y, size: w });
}

// 주변 그림: 바탕색 테두리를 두른 모양
function orbitArt(g: SKRSContext2D, art: Image, one: CardArt, ring: string, line: string) {
  const { x, y, w } = one.box;
  const outer = shapeAt(one.shape, x - one.ring, y - one.ring, w + one.ring * 2, one.rotate);
  g.fillStyle = ring;
  g.fill(outer);
  g.save();
  g.globalAlpha = 0.22;
  g.strokeStyle = line;
  g.lineWidth = 3;
  g.stroke(outer);
  g.restore();
  shapedArt(g, art, { shape: one.shape, x, y, size: w, rotate: one.rotate });
}

// 성향 배지(1위 그림 아래 끝에 걸친다)
function badge(g: SKRSContext2D, label: string, at: NonNullable<CardLayout["badge"]>, { ink, bg }: { ink: string; bg: string }) {
  setFace(g, "strong", at.size);
  const icon = at.size * 1.1;
  const w = Math.min(at.maxW, g.measureText(label).width + icon + 12 + 72);
  const x = at.cx - w / 2;
  g.save();
  g.shadowColor = "rgba(0, 0, 0, 0.2)";
  g.shadowBlur = 24;
  g.shadowOffsetY = 8;
  round(g, { x, y: at.y, w, h: at.h }, at.h / 2, ink, 1);
  g.restore();
  drawIcon(g, "headphones", { x: x + 36, y: at.y + (at.h - icon) / 2, size: icon }, bg);
  text(g, label, x + 36 + icon + 12, at.y + at.h / 2 + at.size * 0.36, { face: "strong", size: at.size, color: bg, maxWidth: w - 72 - icon - 12 });
}

/** 숫자 칸의 글: 라벨, 값, 단위 */
type StatValue = { label: string; value: string; unit: string };

function statsOf(d: RecapCardData, T: CardText): StatValue[] {
  const labels = { heard: T.heard, plays: T.plays, genre: T.topGenre, days: T.days };
  const units = { hours: T.hours, minutes: T.minutes, times: T.times, days: T.dayUnit };
  return cardStats(d, (key) => T.genres[key] ?? key).map((v) => ({ label: labels[v.kind], value: v.value, unit: v.unit ? units[v.unit] : "" }));
}

function stat(g: SKRSContext2D, v: StatValue, at: CardStat, { ink, accent }: Ink, panel: number) {
  round(g, at.box, 40, ink, panel);
  line(g, v.label, at.label, ink);
  // 값과 단위를 함께 재서 칸을 넘으면 둘 다 같은 비율로 줄인다
  const unitGap = v.unit ? 8 : 0;
  setFace(g, "strong", at.value.size);
  const valueW = g.measureText(v.value).width;
  setFace(g, "strong", at.unitSize);
  const unitW = v.unit ? g.measureText(v.unit).width : 0;
  const k = Math.min(1, at.value.w / (valueW + unitGap + unitW));
  text(g, v.value, at.value.x, at.value.y, { face: "strong", size: Math.floor(at.value.size * k), color: accent, maxWidth: at.value.w });
  if (v.unit) text(g, v.unit, at.value.x + valueW * k + unitGap, at.value.y, { face: "strong", size: Math.floor(at.unitSize * k), color: ink });
}

/** 글자색, 강조색, 바탕색 */
type Paint = Ink & { bg: string };
type Top = { label: string; name: string; sub: string | null } | null;

// 머리: 누구의 어느 기간. 끝나지 않은 기간이면 기간 글자 옆에 작은 배지
function head(g: SKRSContext2D, d: RecapCardData, T: CardText, layout: CardLayout, colors: Paint) {
  const when = d.period.kind === "month" ? T.month(d.period.y, d.period.m) : d.period.kind === "quarter" ? T.quarter(d.period.y, d.period.q) : T.year(d.period.y);
  line(g, T.title(d.scope, d.name, d.owner), layout.title, colors.accent);
  line(g, when.long, layout.period, colors.ink);
  if (!d.ongoing) return;
  setFace(g, "strong", layout.period.size);
  const x = layout.period.x + g.measureText(when.long).width + 28;
  setFace(g, "medium", 34);
  const w = g.measureText(T.ongoing).width + 48;
  round(g, { x, y: layout.period.y - 66, w, h: 56 }, 28, colors.ink, 0.14);
  text(g, T.ongoing, x + 24, layout.period.y - 26, { face: "medium", size: 34, color: colors.ink });
}

// 1위 그림과 주변 그림, 성향, 1위 곡 이름
function hero(g: SKRSContext2D, d: RecapCardData, T: CardText, layout: CardLayout, { image, around, top, colors }: { image: Image | null; around: Image[]; top: Top; colors: Paint }) {
  if (layout.hero) heroArt(g, image, layout.hero, colors.ink);
  layout.orbit.forEach((one, i) => orbitArt(g, around[i] as Image, one, colors.bg, colors.ink));
  if (layout.badge && d.personality) badge(g, T.personalities[d.personality] ?? d.personality, layout.badge, colors);
  if (!layout.caption || !top) return;
  line(g, top.label, layout.caption.label, colors.accent);
  line(g, top.name, layout.caption.name, colors.ink);
  if (top.sub) line(g, top.sub, layout.caption.sub, colors.ink);
}

// 많이 들은 곡과 가수(패널 안 두 열)
function lists(g: SKRSContext2D, d: RecapCardData, T: CardText, layout: CardLayout, { songArts, artistArts, colors, panel }: { songArts: Array<Image | null>; artistArts: Array<Image | null>; colors: Paint; panel: number }) {
  if (layout.panel) round(g, layout.panel.box, layout.panel.radius, colors.ink, panel);
  const columns = [...(d.songs.length ? [{ label: T.topSongs, names: d.songs.map((s) => s.title), arts: songArts, shape: "square" as const }] : []), ...(d.artists.length ? [{ label: T.topArtists, names: d.artists, arts: artistArts, shape: "circle" as const }] : [])];
  layout.lists.forEach((at, i) => {
    const list = columns[i];
    if (!list) return;
    line(g, list.label, at.label, colors.accent);
    at.rows.forEach((row, r) => {
      line(g, String(r + 1), row.rank, colors.accent);
      const art = list.arts[r] ?? null;
      const place = { shape: list.shape, x: row.art.x, y: row.art.y, size: row.art.w };
      if (art) shapedArt(g, art, place);
      else emptyArt(g, colors.ink, place);
      line(g, list.names[r] ?? "", row.name, colors.ink);
    });
  });
}

/** 리캡 카드 한 장(JPEG) */
async function drawRecapCard(d: RecapCardData): Promise<Buffer> {
  ensureFonts(true);
  const T = sharedTextFor(d.language).recapCard;
  const load = (jpeg: Uint8Array | null) => (jpeg ? loadImage(Buffer.from(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength)).catch(() => null) : null);
  const arts = await Promise.all(d.arts.slice(0, ARTS).map(load));
  const extras = await Promise.all(d.extraArts.map(load));
  const artistArts = await Promise.all(d.artistArts.slice(0, ARTS).map(load));
  const seed = seedOf(seedArtOf(arts, extras), d.brandColor);
  const { hero: image, around } = cardArts(arts, extras, d.songs.length > 0);
  const first = d.songs[0];
  const top: Top = first ? { label: T.topSong, name: first.title, sub: first.artist } : d.topBroadcast ? { label: T.topBroadcast, name: d.topBroadcast, sub: null } : null;
  const stats = statsOf(d, T);
  const layout = cardLayout({ songs: d.songs.length, artists: d.artists.length, hero: top !== null, orbit: around.length, stats: stats.length, badge: d.personality !== null, brand: d.brand !== null });
  const tone = TONE_OF_STYLE[d.style];
  const c = cardColors(seed, tone, d.scheme);
  const colors = { ink: c.on_primary_container as string, accent: c.primary as string, bg: c.primary_container as string };
  const canvas = createCanvas(CARD.width, CARD.height);
  const g = canvas.getContext("2d");
  g.fillStyle = colors.bg;
  g.fillRect(0, 0, CARD.width, CARD.height);
  backdrop(g, layout, { art: image ?? around[0] ?? null, c, turn: (seed >>> 0) % 40, veil: VEIL[tone] });
  head(g, d, T, layout, colors);
  hero(g, d, T, layout, { image, around, top, colors });
  lists(g, d, T, layout, { songArts: arts, artistArts, colors, panel: PANEL[tone] });
  layout.stats.forEach((at, i) => stat(g, stats[i] as StatValue, at, colors, PANEL[tone]));
  // 서명: 어느 봇이 만든 리캡인지(음표와 봇 이름)
  if (layout.footer && d.brand) {
    drawIcon(g, "music_note", { x: layout.footer.icon.x, y: layout.footer.icon.y, size: layout.footer.icon.w }, colors.accent);
    line(g, d.brand, layout.footer.text, colors.ink);
  }
  return canvas.encode("jpeg", QUALITY);
}

export { drawRecapCard, CARD as RECAP_CARD_SIZE, ARTS as RECAP_CARD_ARTS };
export type { RecapCardData };
