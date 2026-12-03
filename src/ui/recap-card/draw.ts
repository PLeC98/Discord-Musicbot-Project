// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 카드 한 장(세로 9:16)을 그린다. 디스코드 /recap, 채널에 올린 리캡, 대시보드 이야기의 공유가 같은 이미지를 쓴다.
// 배치는 rules/recap-card-layout, 무엇을 넣을지는 rules/recap-card-content로, 대시보드 이야기의 끝 페이지(RecapCardFace)와 같다.
// 색은 앨범아트로 만든 머티리얼 체계의 색조 팔레트에서 고른 역할(rules/palette의 cardPaint)이고 체계 변형은 리캡마다 정해진다(rules/recap-look). 값만 받고, @napi-rs/canvas의 그리기는 동기라 워커에서만 호출한다

import { createCanvas, loadImage, Path2D, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import { argbFromHex } from "@material/material-color-utilities";
import { DEFAULT_SEED, cardPaint, type CardPaint, type StoryScheme } from "../../rules/palette.ts";
import { TONE_OF_STYLE, type CardStyle } from "../../rules/recap-look.ts";
import { SEED_SIDE, seedOfPixels } from "../../rules/art-seed.ts";
import { pathOf, radiiOf, type ShapeName } from "../../rules/recap-shapes.ts";
import { CARD, CARD_DECOR, CARD_OUTLINE, DECOR_ALPHA, HERO_SHADOW, cardLayout, type Box, type CardArt, type CardLayout, type CardLine, type CardStat } from "../../rules/recap-card-layout.ts";
import { cardArts, cardStats, seedArtOf } from "../../rules/recap-card-content.ts";
import type { RecapPeriod } from "../../rules/local-clock.ts";
import type { Language } from "../../rules/languages.ts";
import { sharedTextFor } from "../text/shared.ts";
import { ensureFonts } from "../card-render/canvas-fonts.ts";
import { CJK_FAMILIES, FACES, type Face } from "../card-render/fonts.ts";
import { drawIcon } from "../card-render/icon-paths.ts";

/**
 * 그릴 값. 곡, 가수, 방송 이름은 호출하는 쪽이 보일 글로 바꿔 준다. songs는 많이 들은 곡(1위 곡이 맨 앞), arts는 그 곡들의 앨범아트(JPEG, 없으면 null),
 * extraArts는 곡 앨범아트가 없을 때 쓸 이미지(첫 칸은 lead의 이미지, 그다음은 리캡의 다른 이미지), artistArts는 가수 목록의 이미지, plays, days는 재생 수와 들은 날 수,
 * genre는 1위 장르 그룹, genrePlays는 그 장르의 재생 수, lead는 곡 목록이 없을 때 큰 칸에 넣을 항목(1위 곡, 1위 방송, 1위 가수 순), style은 바탕(색 짜임), scheme은 색 체계 변형,
 * brand는 서명(봇 이름), brandArt는 서명 옆 봇 아바타(JPEG, 없으면 null), brandColor는 이미지가 하나도 없을 때 기준 색상(운영자 임베드 색, #rrggbb)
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
  genrePlays: number;
  personality: string | null;
  lead: { kind: "song" | "broadcast" | "artist"; name: string; sub: string | null } | null;
  style: CardStyle;
  scheme: StoryScheme;
  brand: string | null;
  arts: Array<Uint8Array | null>;
  extraArts: Array<Uint8Array | null>;
  artistArts: Array<Uint8Array | null>;
  brandArt: Uint8Array | null;
  brandColor: string;
};

/** 받는 앨범아트 수(많이 들은 곡 줄 수) */
const ARTS = 5;
/** JPEG 품질. 앨범아트가 든 사진이라 손실 압축으로 보낸다 */
const QUALITY = 90;
/** 목록 패널과 숫자 칸의 모서리 반지름(px), 큰 값 옆 단위의 크기(값 크기에 대한 비율) */
const PANEL_RADIUS = 44;
const UNIT_RATIO = 0.42;

function setFace(g: SKRSContext2D, face: Face, size: number) {
  g.font = `${FACES[face].weight} ${size}px ${CJK_FAMILIES}`;
  g.fontVariationSettings = FACES[face].variations;
  g.fontVariantNumeric = "tabular-nums";
}
/** 한 칸에 재 보는 글자 수의 상한. 칸은 이보다 훨씬 짧아 넘는 것은 어차피 잘린다(아주 긴 이름을 글자마다 재지 않게) */
const TEXT_MAX = 120;
// 제어 문자와 쓰기 방향을 바꾸는 문자(곡, 서버, 사람 이름에서 온다)
const UNSHOWN = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/g;

/** maxWidth를 넘으면 뒤를 잘라 말줄임표를 붙인 문자열(대시보드의 같은 카드가 글자를 줄이지 않고 자르므로 맞춘다) */
function fitted(g: SKRSContext2D, raw: string, face: Face, size: number, maxWidth?: number): string {
  const s = [...raw.replace(UNSHOWN, "")].slice(0, TEXT_MAX).join("");
  setFace(g, face, size);
  if (maxWidth === undefined || g.measureText(s).width <= maxWidth) return s;
  const chars = [...s];
  while (chars.length && g.measureText(`${chars.join("").trimEnd()}…`).width > maxWidth) chars.pop();
  return chars.length ? `${chars.join("").trimEnd()}…` : "";
}
/** x는 왼쪽(center면 가운데), y는 기준선 */
function text(g: SKRSContext2D, raw: string, x: number, y: number, style: { face: Face; size: number; color: string; maxWidth?: number; center?: boolean }) {
  const shown = fitted(g, raw, style.face, style.size, style.maxWidth);
  g.fillStyle = style.color;
  g.textAlign = style.center ? "center" : "left";
  g.fillText(shown, x, y);
  g.textAlign = "left";
}
// 글자 한 줄(배치된 칸에)
function line(g: SKRSContext2D, raw: string, at: CardLine, color: string) {
  text(g, raw, at.x, at.y, { face: at.face, size: at.size, color, maxWidth: at.w, center: at.center });
}
/** 모양 경로(한 변 size, 왼쪽 위 x, y) */
function shapeAt(shape: ShapeName, x: number, y: number, size: number, rotate = 0): Path2D {
  const path = new Path2D();
  path.addPath(new Path2D(pathOf(radiiOf(shape), size, rotate)), { a: 1, b: 0, c: 0, d: 1, e: x, f: y });
  return path;
}
const roundRect = ({ x, y, w, h }: Box, r: number) => {
  const path = new Path2D();
  path.roundRect(x, y, w, h, r);
  return path;
};

// 이미지의 대표색(대시보드 화면 색과 같은 계산). 이미지가 하나도 없으면 운영자 색, 그것도 틀린 값이면 기본색(대시보드 화면의 기준 색상 순서와 같다)
function seedOf(art: Image | null, brandColor: string): number {
  if (!art) return /^#[0-9a-f]{6}$/i.test(brandColor) ? argbFromHex(brandColor) : DEFAULT_SEED;
  const canvas = createCanvas(SEED_SIDE, SEED_SIDE);
  const g = canvas.getContext("2d");
  const crop = Math.min(art.width, art.height);
  g.drawImage(art, (art.width - crop) / 2, (art.height - crop) / 2, crop, crop, 0, 0, SEED_SIDE, SEED_SIDE);
  return seedOfPixels(g.getImageData(0, 0, SEED_SIDE, SEED_SIDE).data);
}

/** 검은 띠로 볼 밝기(0 ~ 255)의 상한과 띠를 재는 작은 이미지의 폭(px) */
const BAR_LUMA = 40;
const PROBE = 64;

// 이미지 안의 검은 띠(4:3 영상을 담은 16:9 썸네일 등)를 뺀 내용 상자. 가장자리부터 평균 밝기가 BAR_LUMA 아래인 행과 열을 걷어 낸다
function contentOf(art: Image): Box {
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
  // 거의 다 어두운 이미지면 띠가 아니라 이미지다
  if (bottom - top < h / 3 || right - left < w / 3) return { x: 0, y: 0, w: art.width, h: art.height };
  const sx = art.width / w;
  const sy = art.height / h;
  return { x: left * sx, y: top * sy, w: (right - left + 1) * sx, h: (bottom - top + 1) * sy };
}
// 이미지를 상자에 채운다(검은 띠를 뺀 내용의 가운데 정사각형). 모양으로 자르기(clip)는 호출하는 쪽이 한다
function cover(g: SKRSContext2D, art: Image, { x, y, w, h }: Box) {
  const box = contentOf(art);
  const crop = Math.min(box.w, box.h);
  g.drawImage(art, box.x + (box.w - crop) / 2, box.y + (box.h - crop) / 2, crop, crop, x, y, w, h);
}
// 이미지가 없는 자리: 면과 가운데 음표
function emptyArt(g: SKRSContext2D, { x, y, w, h }: Box, p: CardPaint) {
  g.fillStyle = p.empty;
  g.fillRect(x, y, w, h);
  drawIcon(g, "music_note", { x: x + w * 0.3, y: y + h * 0.3, size: w * 0.4 }, p.emptyMark);
}

type CardText = ReturnType<typeof sharedTextFor>["recapCard"];

/** 바탕을 꾸미는 모양 하나(rules/recap-card-layout의 CARD_DECOR와 같은 모양) */
type Decor = { shape: ShapeName; cx: number; cy: number; size: number; rotate: number; blob: 0 | 1 | 2 };

// 바탕: 바탕색 위에 꾸밈 모양(크기 width × height)
function background(g: SKRSContext2D, p: CardPaint, { width, height }: { width: number; height: number } = CARD, decor: ReadonlyArray<Decor> = CARD_DECOR) {
  g.fillStyle = p.field;
  g.fillRect(0, 0, width, height);
  g.globalAlpha = DECOR_ALPHA;
  for (const one of decor) {
    g.fillStyle = p.blobs[one.blob];
    g.fill(shapeAt(one.shape, one.cx - one.size / 2, one.cy - one.size / 2, one.size, one.rotate));
  }
  g.globalAlpha = 1;
}

// 머리: 누구의 띠(채움)와 그 오른쪽 중간 집계(같은 크기의 윤곽 띠), 기간 한 줄
function head(g: SKRSContext2D, layout: Pick<CardLayout, "title" | "period">, p: CardPaint, { title, when, ongoing }: { title: string; when: string; ongoing: string | null }) {
  const at = layout.title;
  const padX = at.h * 0.4;
  const shown = fitted(g, title, "strong", at.size, at.maxW - padX * 2);
  const w = g.measureText(shown).width + padX * 2;
  g.fillStyle = p.ink;
  g.fill(roundRect({ x: at.x, y: at.y, w, h: at.h }, at.h / 2));
  text(g, shown, at.x + padX, at.y + at.h / 2 + at.size * 0.36, { face: "strong", size: at.size, color: p.field });
  // 중간 집계: 누구의 띠와 같은 크기의 윤곽 띠(윤곽은 띠 안쪽으로 그린다)
  if (ongoing) {
    setFace(g, "strong", at.size);
    const half = CARD_OUTLINE / 2;
    const pill = { x: at.x + w + at.gap, y: at.y, w: g.measureText(ongoing).width + padX * 2, h: at.h };
    g.lineWidth = CARD_OUTLINE;
    g.strokeStyle = p.ink;
    g.stroke(roundRect({ x: pill.x + half, y: pill.y + half, w: pill.w - CARD_OUTLINE, h: pill.h - CARD_OUTLINE }, pill.h / 2 - half));
    text(g, ongoing, pill.x + padX, at.y + at.h / 2 + at.size * 0.36, { face: "strong", size: at.size, color: p.ink });
  }
  line(g, when, layout.period, p.display);
}

// 1위 이미지: 쿠키 받침판, 그 위 정사각형 이미지(부드러운 그림자)
function hero(g: SKRSContext2D, art: Image | null, at: NonNullable<CardLayout["hero"]>, p: CardPaint) {
  const plate = at.plate;
  g.fillStyle = p.hot;
  g.fill(shapeAt(plate.shape, plate.box.x, plate.box.y, plate.box.w, plate.rotate));
  const frame = roundRect(at.box, at.radius);
  g.save();
  g.shadowColor = `rgba(0, 0, 0, ${HERO_SHADOW.alpha})`;
  g.shadowBlur = HERO_SHADOW.blur;
  g.shadowOffsetY = HERO_SHADOW.y;
  g.fillStyle = p.empty;
  g.fill(frame);
  g.restore();
  g.save();
  g.clip(frame);
  if (art) cover(g, art, at.box);
  else emptyArt(g, at.box, p);
  g.restore();
}

// 주변 이미지: 바탕색 테두리를 두른 모양 안에 이미지(겹친 받침판과 경계가 보인다)
function orbitArt(g: SKRSContext2D, art: Image, one: CardArt, p: CardPaint) {
  const { x, y, w } = one.box;
  g.fillStyle = p.field;
  g.fill(shapeAt(one.shape, x - one.ring, y - one.ring, w + one.ring * 2, one.rotate));
  g.save();
  g.clip(shapeAt(one.shape, x, y, w, one.rotate));
  cover(g, art, one.box);
  g.restore();
}

// 성향 배지(1위 이미지 아래 끝에 걸친다)
function badge(g: SKRSContext2D, label: string, at: NonNullable<CardLayout["badge"]>, p: CardPaint) {
  const icon = at.size * 1.1;
  const shown = fitted(g, label, "strong", at.size, at.maxW - 72 - icon - 12);
  const w = g.measureText(shown).width + icon + 12 + 72;
  const x = at.cx - w / 2;
  g.fillStyle = p.ink;
  g.fill(roundRect({ x, y: at.y, w, h: at.h }, at.h / 2));
  drawIcon(g, "headphones", { x: x + 36, y: at.y + (at.h - icon) / 2, size: icon }, p.field);
  text(g, shown, x + 36 + icon + 12, at.y + at.h / 2 + at.size * 0.36, { face: "strong", size: at.size, color: p.field });
}

// 1위 곡: 라벨 띠, 이름, 가수(가운데 정렬)
function caption(g: SKRSContext2D, top: { label: string; name: string; sub: string | null }, at: NonNullable<CardLayout["caption"]>, p: CardPaint) {
  setFace(g, "strong", at.pill.size);
  const w = g.measureText(top.label).width + at.pill.h * 0.8;
  const x = at.pill.center ? at.pill.x - w / 2 : at.pill.x;
  g.fillStyle = p.paper;
  g.fill(roundRect({ x, y: at.pill.y, w, h: at.pill.h }, at.pill.h / 2));
  text(g, top.label, x + at.pill.h * 0.4, at.pill.y + at.pill.h / 2 + at.pill.size * 0.36, { face: "strong", size: at.pill.size, color: p.ink });
  line(g, top.name, at.name, p.ink);
  if (top.sub) line(g, top.sub, at.sub, p.ink);
}

// 많이 들은 곡과 가수(각각 패널 하나씩)
function lists(g: SKRSContext2D, d: RecapCardData, T: CardText, layout: Pick<CardLayout, "lists">, { songArts, artistArts, p }: { songArts: Array<Image | null>; artistArts: Array<Image | null>; p: CardPaint }) {
  const columns = [...(d.songs.length ? [{ label: T.topSongs, names: d.songs.map((s) => s.title), arts: songArts, round: false }] : []), ...(d.artists.length ? [{ label: T.topArtists, names: d.artists, arts: artistArts, round: true }] : [])];
  layout.lists.forEach((at, i) => {
    const list = columns[i];
    if (!list) return;
    g.fillStyle = p.panel;
    g.fill(roundRect(at.box, PANEL_RADIUS));
    line(g, list.label, at.label, p.panelSoft);
    at.rows.forEach((row, r) => {
      line(g, String(r + 1), row.rank, r === 0 ? p.panelHot : p.panelSoft);
      const art = list.arts[r] ?? null;
      const frame = new Path2D();
      if (list.round) frame.arc(row.art.x + row.art.w / 2, row.art.y + row.art.h / 2, row.art.w / 2, 0, Math.PI * 2);
      else frame.roundRect(row.art.x, row.art.y, row.art.w, row.art.h, 10);
      g.save();
      g.clip(frame);
      if (art) cover(g, art, row.art);
      else emptyArt(g, row.art, p);
      g.restore();
      line(g, list.names[r] ?? "", row.name, p.onPanel);
    });
  });
}

/** 숫자 칸의 문구: 라벨, 값, 값 옆 단위, 값 아래 덧붙임 */
type StatValue = { label: string; value: string; unit: string; sub: string };

function statsOf(d: RecapCardData, T: CardText): StatValue[] {
  const labels = { heard: T.heard, genre: T.topGenre, plays: T.plays };
  return cardStats(d, (key) => T.genres[key] ?? key).map((v) => {
    const sub = !v.sub ? "" : v.sub.kind === "duration" ? T.duration(v.sub.days, v.sub.hours, v.sub.minutes) : v.sub.kind === "times" ? T.times(v.sub.count.toLocaleString("en-US")) : T.days(v.sub.count);
    return { label: labels[v.kind], value: v.value, unit: v.times ? T.times("") : "", sub };
  });
}

// 숫자 칸 하나: 라벨, 큰 값(옆에 단위, 칸을 넘치면 함께 줄인다), 오른쪽 아래 끝 덧붙임
function stat(g: SKRSContext2D, v: StatValue, at: CardStat, p: CardPaint) {
  g.fillStyle = p.panel;
  g.fill(roundRect(at.box, PANEL_RADIUS));
  line(g, v.label, at.label, p.panelSoft);
  const unitSize = Math.round(at.value.size * UNIT_RATIO);
  setFace(g, "strong", at.value.size);
  const valueW = g.measureText(v.value).width;
  setFace(g, "strong", unitSize);
  const unitW = v.unit ? g.measureText(v.unit).width + 10 : 0;
  const k = Math.min(1, at.value.w / (valueW + unitW));
  text(g, v.value, at.value.x, at.value.y, { face: "strong", size: Math.floor(at.value.size * k), color: p.onPanel });
  if (v.unit) text(g, v.unit, at.value.x + (valueW + 10) * k, at.value.y, { face: "strong", size: Math.floor(unitSize * k), color: p.onPanel });
  if (v.sub) {
    const shown = fitted(g, v.sub, "medium", at.sub.size, at.sub.w);
    text(g, shown, at.sub.x - g.measureText(shown).width, at.sub.y, { face: "medium", size: at.sub.size, color: p.panelSoft });
  }
}

// 서명: 봇 아바타(동그라미, 없으면 음표)와 이름
function footer(g: SKRSContext2D, avatar: Image | null, name: string, at: NonNullable<CardLayout["footer"]>, p: CardPaint) {
  const circle = new Path2D();
  circle.arc(at.art.x + at.art.w / 2, at.art.y + at.art.h / 2, at.art.w / 2, 0, Math.PI * 2);
  g.save();
  g.clip(circle);
  if (avatar) cover(g, avatar, at.art);
  else emptyArt(g, at.art, p);
  g.restore();
  line(g, name, at.text, p.ink);
}

/** 그리기 재료: 받은 이미지, 색, 1위 칸의 글, 숫자 칸, 기간 이름. 세로 카드와 가로 이미지가 같이 쓴다 */
async function prepare(d: RecapCardData) {
  ensureFonts(true);
  const T = sharedTextFor(d.language).recapCard;
  const load = (jpeg: Uint8Array | null) => (jpeg ? loadImage(Buffer.from(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength)).catch(() => null) : null);
  const arts = await Promise.all(d.arts.slice(0, ARTS).map(load));
  const extras = await Promise.all(d.extraArts.map(load));
  const artistArts = await Promise.all(d.artistArts.slice(0, ARTS).map(load));
  const avatar = await load(d.brandArt);
  const seed = seedOf(seedArtOf(arts, extras), d.brandColor);
  const { hero: image, around } = cardArts(arts, extras, d.songs.length > 0);
  const first = d.songs[0];
  const top = first ? { label: T.lead(d.period.kind, "song"), name: first.title, sub: first.artist } : d.lead ? { label: T.lead(d.period.kind, d.lead.kind), name: d.lead.name, sub: d.lead.sub } : null;
  const stats = statsOf(d, T);
  const p = cardPaint(seed, TONE_OF_STYLE[d.style], d.scheme);
  const when = d.period.kind === "month" ? T.month(d.period.y, d.period.m) : d.period.kind === "quarter" ? T.quarter(d.period.y, d.period.q) : T.year(d.period.y);
  return { T, arts, artistArts, avatar, image, around, top, stats, p, when };
}

/** 리캡 카드 한 장(JPEG) */
async function drawRecapCard(d: RecapCardData): Promise<Buffer> {
  const { T, arts, artistArts, avatar, image, around, top, stats, p, when } = await prepare(d);
  const layout = cardLayout({ songs: d.songs.length, artists: d.artists.length, hero: top !== null, orbit: around.length, stats: stats.length, badge: d.personality !== null, brand: d.brand !== null });
  const canvas = createCanvas(CARD.width, CARD.height);
  const g = canvas.getContext("2d");
  background(g, p);
  head(g, layout, p, { title: T.title(d.scope, d.name, d.owner), when, ongoing: d.ongoing ? T.ongoing : null });
  if (layout.hero) hero(g, image, layout.hero, p);
  layout.orbit.forEach((one, i) => orbitArt(g, around[i] as Image, one, p));
  if (layout.badge && d.personality) badge(g, T.personalities[d.personality] ?? d.personality, layout.badge, p);
  if (layout.caption && top) caption(g, top, layout.caption, p);
  lists(g, d, T, layout, { songArts: arts, artistArts, p });
  layout.stats.forEach((at, i) => stat(g, stats[i] as StatValue, at, p));
  if (layout.footer && d.brand) footer(g, avatar, T.signature(d.brand), layout.footer, p);
  return canvas.encode("jpeg", QUALITY);
}

export { drawRecapCard, prepare, background, head, hero, orbitArt, badge, caption, lists, stat, footer, QUALITY, CARD as RECAP_CARD_SIZE, ARTS as RECAP_CARD_ARTS };
export type { RecapCardData, StatValue };
