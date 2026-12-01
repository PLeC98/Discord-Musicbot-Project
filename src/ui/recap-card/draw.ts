// 리캡 카드 한 장(세로 9:16)을 그린다. 디스코드 /recap, 채널에 올린 리캡, 대시보드 이야기의 공유가 같은 그림을 쓴다.
// 배치는 rules/recap-card-layout, 무엇을 넣을지는 rules/recap-card-content로, 대시보드 이야기의 끝 쪽(RecapCardFace)과 같다.
// 색은 앨범아트로 만든 머티리얼 체계의 색조 팔레트에서 고른 역할(rules/palette의 cardPaint)이고 체계 변형은 리캡마다 정해진다(rules/recap-look). 값만 받고, @napi-rs/canvas의 그리기는 동기라 워커에서만 부른다

import { createCanvas, loadImage, Path2D, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import { argbFromHex } from "@material/material-color-utilities";
import { DEFAULT_SEED, cardPaint, type CardPaint, type StoryScheme } from "../../rules/palette.ts";
import { TONE_OF_STYLE, type CardStyle } from "../../rules/recap-look.ts";
import { SEED_SIDE, seedOfPixels } from "../../rules/art-seed.ts";
import { pathOf, radiiOf, type ShapeName } from "../../rules/recap-shapes.ts";
import { CAP, CARD, CARD_BLOBS, CARD_OUTLINE, HERO_SHADOW, cardLayout, type Box, type CardArt, type CardLayout, type CardLine, type CardStat, type CardTape } from "../../rules/recap-card-layout.ts";
import { cardArts, cardStats, seedArtOf } from "../../rules/recap-card-content.ts";
import type { RecapPeriod } from "../../rules/local-clock.ts";
import type { Language } from "../../rules/languages.ts";
import { sharedTextFor } from "../text/shared.ts";
import { ensureFonts } from "../card-render/canvas-fonts.ts";
import { CJK_FAMILIES, FACES, type Face } from "../card-render/fonts.ts";
import { drawIcon } from "../card-render/icon-paths.ts";

/**
 * 그릴 값. 곡, 가수, 방송 이름은 부르는 쪽이 보일 글로 바꿔 준다. songs는 많이 들은 곡(1위 곡이 맨 앞), arts는 그 곡들의 앨범아트(JPEG, 없으면 null),
 * extraArts는 곡 그림이 없을 때 쓸 그림(첫 칸은 lead의 그림, 그다음은 리캡의 다른 그림), artistArts는 가수 목록의 그림, plays, days는 재생 수와 들은 날 수,
 * genre는 1위 장르 그룹, lead는 곡 목록이 없을 때 큰 칸에 넣을 항목(1위 곡, 1위 방송, 1위 가수 순), style은 바탕(색 짜임), scheme은 색 체계 변형,
 * brand는 서명(봇 이름), brandColor는 그림이 하나도 없을 때 색의 씨앗(운영자 임베드 색, #rrggbb)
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
  lead: { kind: "song" | "broadcast" | "artist"; name: string; sub: string | null } | null;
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
/** JPEG 품질. 앨범아트가 든 사진이라 손실 압축으로 보낸다 */
const QUALITY = 90;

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

// 그림의 대표색(대시보드 화면 색과 같은 계산). 그림이 하나도 없으면 운영자 색, 그것도 틀린 값이면 기본색(대시보드 화면의 씨앗 순서와 같다)
function seedOf(art: Image | null, brandColor: string): number {
  if (!art) return /^#[0-9a-f]{6}$/i.test(brandColor) ? argbFromHex(brandColor) : DEFAULT_SEED;
  const canvas = createCanvas(SEED_SIDE, SEED_SIDE);
  const g = canvas.getContext("2d");
  const crop = Math.min(art.width, art.height);
  g.drawImage(art, (art.width - crop) / 2, (art.height - crop) / 2, crop, crop, 0, 0, SEED_SIDE, SEED_SIDE);
  return seedOfPixels(g.getImageData(0, 0, SEED_SIDE, SEED_SIDE).data);
}

/** 검은 띠로 볼 밝기(0 ~ 255)의 상한과 띠를 재는 작은 그림의 폭(px) */
const BAR_LUMA = 40;
const PROBE = 64;

// 그림 안의 검은 띠(4:3 영상을 담은 16:9 썸네일 등)를 뺀 내용 상자. 가장자리부터 평균 밝기가 BAR_LUMA 아래인 행과 열을 걷어 낸다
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
  // 거의 다 어두운 그림이면 띠가 아니라 그림이다
  if (bottom - top < h / 3 || right - left < w / 3) return { x: 0, y: 0, w: art.width, h: art.height };
  const sx = art.width / w;
  const sy = art.height / h;
  return { x: left * sx, y: top * sy, w: (right - left + 1) * sx, h: (bottom - top + 1) * sy };
}
// 그림을 상자에 채운다(검은 띠를 뺀 내용의 가운데 정사각형). 모양으로 자르기(clip)는 부르는 쪽이 한다
function cover(g: SKRSContext2D, art: Image, { x, y, w, h }: Box) {
  const box = contentOf(art);
  const crop = Math.min(box.w, box.h);
  g.drawImage(art, box.x + (box.w - crop) / 2, box.y + (box.h - crop) / 2, crop, crop, x, y, w, h);
}
// 그림이 없는 자리: 면과 가운데 음표
function emptyArt(g: SKRSContext2D, { x, y, w, h }: Box, p: CardPaint) {
  g.fillStyle = p.empty;
  g.fillRect(x, y, w, h);
  drawIcon(g, "music_note", { x: x + w * 0.3, y: y + h * 0.3, size: w * 0.4 }, p.emptyMark);
}

type CardText = ReturnType<typeof sharedTextFor>["recapCard"];

// 바탕: 바탕색 위에 번지는 색 셋
function background(g: SKRSContext2D, p: CardPaint) {
  g.fillStyle = p.field;
  g.fillRect(0, 0, CARD.width, CARD.height);
  CARD_BLOBS.forEach((b, i) => {
    const color = p.blobs[i] as string;
    const gradient = g.createRadialGradient(b.cx, b.cy, 0, b.cx, b.cy, b.r);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, `${color}00`);
    g.fillStyle = gradient;
    g.fillRect(0, 0, CARD.width, CARD.height);
  });
}

// 띠(알약): 채운 것은 ink 바탕에 field 글자, outline이면 윤곽만. 앞에 아이콘을 둘 수 있다
function tape(g: SKRSContext2D, raw: string, at: CardTape, p: CardPaint, icon?: "music_note"): number {
  const padX = at.h * 0.4;
  const iconW = icon ? at.size * 1.1 + 8 : 0;
  const shown = fitted(g, raw, "strong", at.size, at.maxW - padX * 2 - iconW);
  const w = g.measureText(shown).width + padX * 2 + iconW;
  const x = at.right ? at.x - w : at.center ? at.x - w / 2 : at.x;
  const path = roundRect({ x, y: at.y, w, h: at.h }, at.h / 2);
  const ink = at.outline ? p.ink : p.field;
  if (at.outline) {
    g.lineWidth = CARD_OUTLINE;
    g.strokeStyle = p.ink;
    g.stroke(path);
  } else {
    g.fillStyle = p.ink;
    g.fill(path);
  }
  if (icon) drawIcon(g, icon, { x: x + padX - 4, y: at.y + (at.h - at.size * 1.1) / 2, size: at.size * 1.1 }, ink);
  text(g, shown, x + padX + iconW, at.y + at.h / 2 + at.size * 0.36, { face: "strong", size: at.size, color: ink });
  return w;
}

/** 기간 문구: 거대한 글자, 머리 띠 옆의 연도(연간 리캡에는 없음) */
type When = { short: string; kicker: string | null };

// 머리: 누구의 리캡 띠와 그 옆의 연도, 서명
function head(g: SKRSContext2D, d: RecapCardData, layout: CardLayout, p: CardPaint, { title, when }: { title: string; when: When }) {
  const w = tape(g, title, layout.title, p);
  const k = layout.period.kicker;
  if (when.kicker) line(g, when.kicker, { ...k, x: layout.title.x + w + layout.period.gap }, p.ink);
  if (layout.brand && d.brand) tape(g, d.brand, layout.brand, p, "music_note");
}

// 기간: 거대한 글자(칸을 넘으면 줄인다), 진행 중이면 그 오른쪽, 글자 높이의 가운데에 윤곽 띠
function period(g: SKRSContext2D, when: When, at: CardLayout["period"], p: CardPaint, ongoing: string | null) {
  setFace(g, "medium", at.ongoing);
  const pillW = ongoing ? g.measureText(ongoing).width + 40 : 0;
  setFace(g, "strong", at.size);
  const room = CARD.width - CARD.pad - at.x - (ongoing ? pillW + 28 : 0);
  const size = Math.floor(at.size * Math.min(1, room / g.measureText(when.short).width));
  text(g, when.short, at.x, at.y, { face: "strong", size, color: p.display });
  if (!ongoing) return;
  setFace(g, "strong", size);
  const x = at.x + g.measureText(when.short).width + 28;
  const mid = at.y - (size * CAP) / 2;
  const pill = roundRect({ x, y: mid - 25, w: pillW, h: 50 }, 25);
  g.lineWidth = CARD_OUTLINE;
  g.strokeStyle = p.ink;
  g.stroke(pill);
  text(g, ongoing, x + 20, mid + at.ongoing * 0.36, { face: "medium", size: at.ongoing, color: p.ink });
}

// 1위 그림: 쿠키 받침판, 그 위 정사각형 그림(부드러운 그림자)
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

// 주변 그림: 바탕색 테두리를 두른 모양 안에 그림(겹친 받침판과 경계가 보인다)
function orbitArt(g: SKRSContext2D, art: Image, one: CardArt, p: CardPaint) {
  const { x, y, w } = one.box;
  g.fillStyle = p.field;
  g.fill(shapeAt(one.shape, x - one.ring, y - one.ring, w + one.ring * 2, one.rotate));
  g.save();
  g.clip(shapeAt(one.shape, x, y, w, one.rotate));
  cover(g, art, one.box);
  g.restore();
}

// 성향 배지(1위 그림 아래 끝에 걸친다)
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

// 많이 들은 곡과 가수(블록 안 두 열)
function lists(g: SKRSContext2D, d: RecapCardData, T: CardText, layout: CardLayout, { songArts, artistArts, p }: { songArts: Array<Image | null>; artistArts: Array<Image | null>; p: CardPaint }) {
  if (layout.panel) {
    g.fillStyle = p.panel;
    g.fill(roundRect(layout.panel.box, layout.panel.radius));
  }
  const columns = [...(d.songs.length ? [{ label: T.topSongs, names: d.songs.map((s) => s.title), arts: songArts, round: false }] : []), ...(d.artists.length ? [{ label: T.topArtists, names: d.artists, arts: artistArts, round: true }] : [])];
  layout.lists.forEach((at, i) => {
    const list = columns[i];
    if (!list) return;
    line(g, list.label, at.label, p.panelSoft);
    at.rows.forEach((row, r) => {
      line(g, String(r + 1), row.rank, r === 0 ? p.panelHot : p.panelSoft);
      const art = list.arts[r] ?? null;
      const frame = new Path2D();
      if (list.round) frame.arc(row.art.x + row.art.w / 2, row.art.y + row.art.h / 2, row.art.w / 2, 0, Math.PI * 2);
      else frame.roundRect(row.art.x, row.art.y, row.art.w, row.art.h, 12);
      g.save();
      g.clip(frame);
      if (art) cover(g, art, row.art);
      else emptyArt(g, row.art, p);
      g.restore();
      line(g, list.names[r] ?? "", row.name, p.onPanel);
    });
  });
}

/** 숫자의 문구: 라벨, 값, 단위 */
type StatValue = { label: string; value: string; unit: string };

function statsOf(d: RecapCardData, T: CardText): StatValue[] {
  const labels = { heard: T.heard, plays: T.plays, genre: T.topGenre, days: T.days };
  const units = { hours: T.hours, minutes: T.minutes, times: T.times, days: T.dayUnit };
  return cardStats(d, (key) => T.genres[key] ?? key).map((v) => ({ label: labels[v.kind], value: v.value, unit: v.unit ? units[v.unit] : "" }));
}

// 값이 칸보다 넓으면 줄일 비율(단위가 옆에 붙으면 함께 잰다)
function fitOf(g: SKRSContext2D, v: StatValue, at: CardStat): number {
  setFace(g, "strong", at.value.size);
  const valueW = g.measureText(v.value).width;
  if (at.burst || !v.unit) return Math.min(1, at.value.w / valueW);
  setFace(g, "strong", at.unit.size);
  return Math.min(1, at.value.w / (valueW + 8 + g.measureText(v.unit).width));
}

// 숫자 하나: 들은 시간은 해 모양에 세 줄, 나머지는 칸에 라벨과 값, 단위
function stat(g: SKRSContext2D, v: StatValue, at: CardStat, p: CardPaint) {
  const k = fitOf(g, v, at);
  if (at.burst) {
    g.fillStyle = p.hot;
    g.fill(shapeAt("sunny", at.box.x, at.box.y, at.box.w, at.rotate));
    line(g, v.label, at.label, p.onHot);
    text(g, v.value, at.value.x, at.value.y, { face: "strong", size: Math.floor(at.value.size * k), color: p.onHot, center: true });
    if (v.unit) line(g, v.unit, at.unit, p.onHot);
    return;
  }
  g.fillStyle = p.paper;
  g.fill(roundRect(at.box, Math.min(44, at.box.h / 2)));
  line(g, v.label, at.label, p.ink);
  // 값과 단위는 오른쪽 끝에 붙인다
  const size = Math.floor(at.value.size * k);
  setFace(g, "strong", Math.floor(at.unit.size * k));
  const unitW = v.unit ? g.measureText(v.unit).width + 8 : 0;
  if (v.unit) text(g, v.unit, at.value.x - unitW + 8, at.value.y, { face: "strong", size: Math.floor(at.unit.size * k), color: p.ink });
  setFace(g, "strong", size);
  text(g, v.value, at.value.x - unitW - g.measureText(v.value).width, at.value.y, { face: "strong", size, color: p.ink });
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
  const leadLabel = { song: T.topSong, broadcast: T.topBroadcast, artist: T.topArtist };
  const top = first ? { label: T.topSong, name: first.title, sub: first.artist } : d.lead ? { label: leadLabel[d.lead.kind], name: d.lead.name, sub: d.lead.sub } : null;
  const stats = statsOf(d, T);
  const layout = cardLayout({ songs: d.songs.length, artists: d.artists.length, hero: top !== null, orbit: around.length, stats: stats.length, badge: d.personality !== null, brand: d.brand !== null });
  const p = cardPaint(seed, TONE_OF_STYLE[d.style], d.scheme);
  const when = d.period.kind === "month" ? T.month(d.period.y, d.period.m) : d.period.kind === "quarter" ? T.quarter(d.period.y, d.period.q) : T.year(d.period.y);
  const canvas = createCanvas(CARD.width, CARD.height);
  const g = canvas.getContext("2d");
  background(g, p);
  head(g, d, layout, p, { title: T.title(d.scope, d.name, d.owner), when });
  period(g, when, layout.period, p, d.ongoing ? T.ongoing : null);
  if (layout.hero) hero(g, image, layout.hero, p);
  layout.orbit.forEach((one, i) => orbitArt(g, around[i] as Image, one, p));
  if (layout.badge && d.personality) badge(g, T.personalities[d.personality] ?? d.personality, layout.badge, p);
  if (layout.caption && top) caption(g, top, layout.caption, p);
  lists(g, d, T, layout, { songArts: arts, artistArts, p });
  layout.stats.forEach((at, i) => stat(g, stats[i] as StatValue, at, p));
  return canvas.encode("jpeg", QUALITY);
}

export { drawRecapCard, CARD as RECAP_CARD_SIZE, ARTS as RECAP_CARD_ARTS };
export type { RecapCardData };
