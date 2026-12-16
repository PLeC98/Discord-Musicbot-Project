// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 이야기의 짜임: 스테이지 크기와 장면의 짜임에서 테두리와 판의 목표 모양, 글과 주인공을 놓을 상자를 낸다.
// 폰(세로)은 판이 아래, 위, 옆에서 자라고, 가로 화면은 글 판이 왼쪽이나 오른쪽 띠가 된다(폰 짜임을 늘이지 않는다).
// 글 판의 크기는 잰 글 높이(textH, tabH)를 따른다: 글이 길면 판이 커지고, 짧으면 주인공 자리가 넓어진다

import { bumpBox, edgeLength, type Bump, type Frame } from "./surface.ts";

export type Box = { x: number; y: number; w: number; h: number };
export type Comp = "bottom" | "side" | "top" | "left" | "right";
/** hero: 테두리가 물러난 큰 공개, tab: 판에서 자란 탭, body: 글 판, art: 주인공 자리, bars: 각 막대 판의 상자, across: 막대가 왼쪽 변에서 가로로 자란다 */
export type StageLayout = { frame: Frame; bumps: Bump[]; hero: boolean; tab?: Box; body?: Box; art?: Box; bars?: Box[]; across?: boolean };
/**
 * chrome: 위 띠 높이(px), foot: 아래 띠에 더 비워 두는 높이(px, 세로 휴대폰의 다음 버튼 자리), zoom: 글자 배율, side: 큰 공개의 아트 쪽(0 왼쪽, 1 오른쪽),
 * textH, tabH, heroTextH: 잰 글 묶음 높이(px, 배율을 곱한 화면 크기. 재기 전에는 0),
 * slack: 세로 글 장면에서 주인공이 구멍보다 작아 남는 높이(px, 재기 전에는 0). 위아래 가장자리로 반씩 보내 글과 주인공이 한 덩어리로 가운데에 오게 한다
 * joke: 장면에 장난 한 줄이 있다(옆 띠 장면은 그 줄을 탭에 둔다)
 */
export type StageSize = { w: number; h: number; wide: boolean; zoom: number; chrome: number; foot: number; side: number; textH: number; tabH: number; heroTextH: number; slack?: number; joke?: boolean };

const EDGE = 8;
/** 화면에 그려지는 글자의 하한(px). 통째로 줄이는 물건(팩, 목록) 안의 작은 글자도 이 아래로 작아지지 않는다 */
export const READ_MIN_PX = 11;
/** zoom 배율로 그리는 물건에 지정하는 --read-floor 값(px, 배율 전). 작은 글자는 font-size: max(원래 크기, var(--read-floor))로 쓴다 */
export const readFloor = (zoom: number) => `${READ_MIN_PX / zoom}px`;
/** 가로 글 장면에서 장난 한 줄을 탭에 두는 스테이지 높이의 하한(px) */
export const SIDE_TAB_MIN_H = 520;
/** 탭의 가장 낮은 깊이(px) */
const TAB = 52;
/** 막대 판 이음매의 필렛(px). 막대 사이는 필렛 둘과 숨 쉴 틈(BAR_AIR)만큼 벌린다(필렛끼리 겹치면 바닥에 뾰족한 조각이 생긴다) */
const BAR_FILLET = 14;
const BAR_AIR = 10;
/** 세로 막대 한 개의 가장 좁은 폭(px, 배율 1). 이보다 좁아지면 막대를 가로로 눕힌다(이름이 막대 폭에 들어가지 않는다) */
const COLUMN_MIN = 78;
/** 가로 스테이지의 옆 글 판 최소 폭(px). 글 판의 읽는 글은 배율을 받지 않아 정사각형 스테이지에서도 그림 자리가 판보다 넓다 */
const SIDE_PANEL_MIN = 280;
/** 큰 공개의 글 묶음과 화면 아래 사이(px) */
export const HERO_BOTTOM = 40;

const base = (z: StageSize): Frame => ({ w: z.w, h: z.h, band: { top: z.chrome, right: EDGE, bottom: EDGE + z.foot, left: EDGE }, radius: 28, panelRadius: 26, fillet: 22 });
/** 판이 없는 빈 테두리(판이 자라 나오는 출발점) */
export const restFrame = base;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** 글 장면: 판 하나와 탭 하나, 남은 구멍이 주인공 자리 */
export function textLayout(comp: Comp, z: StageSize): StageLayout {
  const { w, h } = z;
  const b = base(z);
  const tabDepth = Math.max(TAB, Math.round(z.tabH + 22));
  if (comp === "left" || comp === "right") {
    const panelW = Math.round(Math.min(440, Math.max(SIDE_PANEL_MIN, w * 0.3)));
    const frame: Frame = { ...b, band: { ...b.band, [comp]: panelW } };
    // 탭에 둘 장난 한 줄이 없거나 스테이지가 낮으면 탭을 두지 않고 주인공 칸이 구멍 높이를 다 쓴다(장난은 띠의 글 끝에 붙는다).
    // 낮은 스테이지에서 탭이 구멍 아래를 잘라 내면 목록, 영수증 같은 물건이 읽을 수 없게 줄어든다
    if (!z.joke || h < SIDE_TAB_MIN_H) return { frame, bumps: [], hero: false, ...slots(frame, comp, z) };
    const lenV = edgeLength(frame, comp);
    const t = Math.min(0.5, (z.tabH + 28) / lenV);
    // 왼쪽 변은 아래에서 위로, 오른쪽 변은 위에서 아래로 잰다: 둘 다 아래쪽 끝에 탭(주인공 칸은 탭 위의 구멍 전체)
    const depth = Math.round(Math.min(w * 0.3, Math.max(w * 0.2, 280 * z.zoom)));
    const bump: Bump = comp === "left" ? { edge: "left", from: 0.08, to: 0.08 + t, depth } : { edge: "right", from: 0.92 - t, to: 0.92, depth };
    return { frame, bumps: [bump], hero: false, ...slots(frame, comp, z, bump) };
  }
  if (comp === "side") {
    const lenV = edgeLength(b, "right");
    const span = clamp((z.textH + 44) / lenV, 0.34, 0.62);
    const bumps: Bump[] = [{ edge: "right", from: 0.96 - span, to: 0.96, depth: Math.round(w * 0.8) }];
    return { frame: b, bumps, hero: false, ...slots(b, comp, z, bumps[0]) };
  }
  const panelH = Math.round(clamp(z.textH + 36, h * 0.2, h * 0.5));
  const half = Math.round((z.slack ?? 0) / 2);
  const frame: Frame = { ...b, band: comp === "top" ? { ...b.band, top: z.chrome + panelH + half, bottom: b.band.bottom + half } : { ...b.band, top: b.band.top + half, bottom: panelH + z.foot + half } };
  const bumps: Bump[] = [comp === "top" ? { edge: "top", from: 0.04, to: 0.9, depth: tabDepth + 14 } : { edge: "bottom", from: 0.38, to: 0.95, depth: tabDepth }];
  return { frame, bumps, hero: false, ...slots(frame, comp, z, bumps[0]) };
}

/**
 * 그림이 구멍을 채우는 글 장면: 구멍을 그림 비율(aspect, 띠를 잘라 낸 가로세로 비)에 맞추고 남는 자리는 모두 테두리 면으로 두어 글 판이 쓴다.
 * 구멍을 화면 비율로 두고 그림으로 덮으면 화면마다 그림의 어느 부분이 보일지 모른다. 탭은 없다(그림을 가리지 않게 글은 판에만 둔다)
 */
export function fillLayout(comp: Comp, z: StageSize, aspect: number): StageLayout {
  const { w, h } = z;
  const b = base(z);
  const radius = (aw: number, ah: number) => (Math.abs(aspect - 1) < 0.08 ? Math.round(Math.min(aw, ah) * 0.18) : b.radius);
  if (comp === "left" || comp === "right") {
    const panelW = Math.round(Math.min(440, Math.max(SIDE_PANEL_MIN, w * 0.3)));
    const room = h - z.chrome - EDGE - z.foot;
    const aw = Math.round(Math.min(w - panelW - EDGE, room * aspect));
    const ah = Math.round(aw / aspect);
    const top = z.chrome + Math.round((room - ah) / 2);
    const other = comp === "left" ? "right" : "left";
    const frame: Frame = { ...b, band: { top, bottom: h - top - ah, [comp]: w - EDGE - aw, [other]: EDGE } as Frame["band"], radius: radius(aw, ah) };
    const body = { x: comp === "left" ? EDGE : aw + EDGE, y: z.chrome, w: frame.band[comp] - EDGE, h: room };
    return { frame, bumps: [], hero: false, body, art: { x: frame.band.left, y: top, w: aw, h: ah } };
  }
  const panelH = Math.round(clamp(z.textH + 36, h * 0.2, h * 0.5));
  const aw = Math.round(Math.min(w - 2 * EDGE, (h - z.chrome - panelH - z.foot) * aspect));
  const ah = Math.round(aw / aspect);
  const side = Math.round((w - aw) / 2);
  // 그림과 글 묶음을 한 덩어리로 세로 가운데에 둔다(남는 높이를 글 아래에 다 몰면 화면 아래가 빈다)
  const need = z.textH ? z.textH + 36 : panelH;
  const shift = Math.max(0, Math.round((h - z.chrome - EDGE - z.foot - ah - need) / 2));
  if (comp === "top") {
    const bottom = EDGE + z.foot + shift;
    const top = h - bottom - ah;
    const frame: Frame = { ...b, band: { top, right: w - side - aw, bottom, left: side }, radius: radius(aw, ah) };
    return { frame, bumps: [], hero: false, body: { x: EDGE, y: z.chrome + shift, w: w - 2 * EDGE, h: top - z.chrome - shift - 8 }, art: { x: side, y: top, w: aw, h: ah } };
  }
  const top = z.chrome + shift;
  const bottom = h - top - ah;
  const frame: Frame = { ...b, band: { top, right: w - side - aw, bottom, left: side }, radius: radius(aw, ah) };
  return { frame, bumps: [], hero: false, body: { x: EDGE, y: top + ah + 4, w: w - 2 * EDGE, h: bottom - 12 - z.foot }, art: { x: side, y: top, w: aw, h: ah } };
}

function slots(frame: Frame, comp: Comp, z: StageSize, bump?: Bump): { tab?: Box; body: Box; art: Box } {
  const { w, h, band } = frame;
  const holeX = band.left + 16;
  const holeW = w - band.left - band.right - 32;
  if (comp === "side" && bump) {
    const b = bumpBox(frame, bump);
    return { body: { x: b.x + 4, y: b.y + 8, w: b.w - 8, h: b.h - 16 }, art: { x: holeX, y: band.top + 12, w: holeW, h: b.y - band.top - 24 } };
  }
  if (comp === "left" || comp === "right") {
    // 탭 글은 띠에서 구멍 쪽으로 자란 탭 안에만 둔다(띠 쪽에 두면 탭이 빈 홈으로 보인다). 띠의 글은 주인공 칸과 같은 높이에 두어 세로 가운데를 맞춘다
    const b = bump ? bumpBox(frame, bump) : undefined;
    const panelW = band[comp];
    const art = { x: holeX, y: band.top + 16, w: holeW, h: (b ? b.y : h - band.bottom) - band.top - 32 };
    return { tab: b, body: { x: comp === "left" ? EDGE : w - panelW, y: art.y, w: panelW - EDGE, h: art.h }, art };
  }
  const tab = bump ? bumpBox(frame, bump) : undefined;
  const tabH = bump?.depth ?? TAB;
  if (comp === "top") {
    return { tab, body: { x: band.left, y: z.chrome, w: w - band.left - band.right, h: band.top - z.chrome - 8 }, art: { x: holeX, y: band.top + tabH + 14, w: holeW, h: h - band.bottom - band.top - tabH - 28 } };
  }
  return { tab, body: { x: band.left, y: h - band.bottom + 4, w: w - band.left - band.right, h: band.bottom - 12 - z.foot }, art: { x: holeX, y: band.top + 12, w: holeW, h: h - band.bottom - band.top - tabH - 26 } };
}

/**
 * 막대를 변 위에 놓을 자리(from, to). 막대 사이에는 필렛 둘과 틈을, 양 끝에는 필렛과 틈을 남긴다.
 * least: 막대가 이보다 얇아지면 필렛과 틈을 4px까지 줄여 막대 몫을 늘린다(px). fillet: 정한 필렛(px)
 */
function placeBars(len: number, n: number, most: number, least = 0): { size: number; fillet: number; at: (i: number) => [number, number] } {
  let fillet = BAR_FILLET;
  const fit = (f: number) => (len - 2 * (f + (BAR_AIR * f) / BAR_FILLET) - (n - 1) * (2 * f + (BAR_AIR * f) / BAR_FILLET)) / n;
  while (fillet > 4 && fit(fillet) < least) fillet -= 2;
  const air = (BAR_AIR * fillet) / BAR_FILLET;
  const gap = 2 * fillet + air;
  const size = Math.max(8, Math.min(most, fit(fillet)));
  const start = (len - (n * size + (n - 1) * gap)) / 2;
  return { size, fillet, at: (i) => [(start + i * (size + gap)) / len, (start + i * (size + gap) + size) / len] };
}

/**
 * 막대 장면: 글은 위 판(가로 화면은 옆 띠), 막대는 구멍의 아래 변에서 값만큼 솟는다. values: 0 ~ 1, order: 막대마다 놓을 자리(왼쪽부터, 눕힌 막대는 위부터. 없으면 막대 차례).
 * 세로 막대가 COLUMN_MIN보다 좁아지면 막대를 눕혀 구멍의 왼쪽 변에서 가로로 자라게 한다(across)
 */
export function barsLayout(values: number[], comp: Comp, z: StageSize, order?: number[]): StageLayout {
  const { w, h } = z;
  const b = base(z);
  const sideways = comp === "left" || comp === "right";
  const panelH = Math.round(clamp(z.textH + 36, h * 0.2, h * 0.45));
  const panelW = Math.round(Math.min(400, Math.max(SIDE_PANEL_MIN - 20, w * 0.28)));
  const frame: Frame = { ...b, fillet: BAR_FILLET, band: sideways ? { ...b.band, [comp]: panelW, bottom: 24 + z.foot } : { ...b.band, top: z.chrome + panelH, bottom: 24 + z.foot } };
  const body = sideways ? { x: comp === "left" ? EDGE : w - panelW, y: z.chrome, w: panelW - EDGE, h: h - z.chrome - EDGE - z.foot } : { x: b.band.left, y: z.chrome, w: w - b.band.left - b.band.right, h: panelH - 8 };
  const n = values.length;
  const holeH = h - frame.band.top - frame.band.bottom;
  const holeW = w - frame.band.left - frame.band.right;
  const lenH = edgeLength(frame, "bottom");
  const cols = placeBars(lenH, n, 200 * z.zoom);
  if (cols.size >= COLUMN_MIN * z.zoom) {
    // 가장 낮은 막대 높이: 둥근 머리(필렛 둘)가 보일 만큼. 값과 이름이 다 들어가지 않는 막대는 글을 막대 위 바깥에 둔다
    const floor = Math.round(2 * BAR_FILLET * z.zoom);
    // 아래 변은 오른쪽에서 왼쪽으로 잰다: 첫 자리가 왼쪽에 오게 뒤집는다
    const bumps: Bump[] = values.map((v, i) => {
      const [from, to] = cols.at(n - 1 - (order?.[i] ?? i));
      return { edge: "bottom", from, to, depth: Math.max(floor, Math.round(v * (holeH - 32) * 0.86)) };
    });
    return { frame, bumps, hero: false, body, bars: bumps.map((x) => bumpBox(frame, x)) };
  }
  // 가로 막대: 왼쪽 변은 아래에서 위로 잰다. 첫 자리가 위에 오게 뒤집고, 막대 두께는 구멍 높이를 나눠 쓰되 72px(배율 1)까지 쓴다.
  // 낮은 구멍에서는 막대 두께 28px(배율 1)를 지키려고 막대 사이의 필렛을 줄인다
  const lenV = edgeLength(frame, "left");
  const rows = placeBars(lenV, n, 72 * z.zoom, 28 * z.zoom);
  frame.fillet = rows.fillet;
  const most = holeW - 24;
  const bumps: Bump[] = values.map((v, i) => {
    const [from, to] = rows.at(n - 1 - (order?.[i] ?? i));
    return { edge: "left", from, to, depth: Math.max(28, Math.round(v * most)) };
  });
  return { frame, bumps, hero: false, body, bars: bumps.map((x) => bumpBox(frame, x)), across: true };
}

/**
 * 예고: 판 하나가 스테이지의 절반 넘게 자라 큰 글을 담는다. 결과 박자의 판과 같은 쪽(comp)에서 자라, 결과로 바뀔 때 판이 줄어들며 주인공 자리가 열린다.
 * 옆 판(side)은 아래 판으로 둔다
 */
export function promptLayout(comp: Comp, z: StageSize): StageLayout {
  const { w, h } = z;
  const b = base(z);
  if (comp === "left" || comp === "right") {
    const panelW = Math.round(Math.max(SIDE_PANEL_MIN + 20, w * 0.42));
    const frame: Frame = { ...b, band: { ...b.band, [comp]: panelW } };
    return { frame, bumps: [], hero: false, body: { x: comp === "left" ? EDGE : w - panelW, y: z.chrome, w: panelW - EDGE, h: h - z.chrome - EDGE - z.foot } };
  }
  // 구멍(그림 벽이 보이는 자리)은 정사각형까지만 키우고 남는 높이는 위아래로 반씩 보낸다. 글은 구멍 쪽에 붙는다
  const panelH = Math.round(Math.min(h * 0.8, Math.max(160, z.textH + 48)));
  const holeW = w - b.band.left - b.band.right;
  const room = h - z.chrome - panelH - b.band.bottom - z.foot;
  const half = Math.round(Math.max(0, room - holeW) / 2);
  if (comp === "top") {
    const frame: Frame = { ...b, band: { ...b.band, top: z.chrome + panelH + half, bottom: b.band.bottom + half } };
    return { frame, bumps: [], hero: false, body: { x: b.band.left, y: z.chrome, w: w - b.band.left - b.band.right, h: panelH + half - 8 } };
  }
  const frame: Frame = { ...b, band: { ...b.band, top: b.band.top + half, bottom: panelH + z.foot + half } };
  return { frame, bumps: [], hero: false, body: { x: b.band.left, y: h - frame.band.bottom + 4, w: w - b.band.left - b.band.right, h: panelH + half - 12 } };
}

/** 팩: 구멍 가운데 팩. 닫힌 팩과 연 뒤의 카드 더미가 같은 자리, 같은 크기다(열 때 튀지 않게) */
export function packLayout(z: StageSize): StageLayout {
  return { frame: base(z), bumps: [], hero: false, art: { x: EDGE + 16, y: z.chrome + 12, w: z.w - 2 * EDGE - 32, h: z.h - z.chrome - EDGE - z.foot - 24 } };
}

/**
 * 1위 곡: 예고(같은 높이의 막대 머리 셋), 경쟁(1위 횟수에 맞춰 솟는 막대), 공개(테두리가 물러나고 아트가 한쪽을 채운다).
 * plays: 1위부터 횟수, order: 순위마다 놓을 자리(왼쪽부터, 없으면 1위가 오른쪽 끝)
 */
export function top1Layout(stage: "tease" | "race" | "hero", plays: number[], z: StageSize, order?: number[]): StageLayout {
  const { w, h } = z;
  const b = base(z);
  const bars = stage === "race";
  const hero = stage === "hero";
  const teaseH = Math.round(clamp(z.textH + 36, h * 0.24, h * 0.5));
  const frame: Frame = hero ? { ...b, band: { top: 0, right: 0, bottom: 0, left: 0 }, radius: 0, fillet: 12 } : { ...b, band: { ...b.band, bottom: (bars ? Math.round(clamp(z.textH + 36, 72, h * 0.32)) : teaseH) + z.foot }, fillet: BAR_FILLET };
  const top = h - z.chrome - frame.band.bottom;
  const first = plays[0] ?? 1;
  const depth = (p: number) => (bars ? Math.max(96, Math.round((p / first) * top * 0.72)) : hero ? 0 : Math.round(30 * z.zoom));
  // 넓은 화면은 막대를 가운데에 모은다(막대 하나 240px까지)
  const n = Math.max(1, plays.length);
  const cols = placeBars(edgeLength(frame, "bottom"), n, 240 * z.zoom);
  const bumps: Bump[] = plays.map((p, i) => {
    const [from, to] = cols.at(n - 1 - (order?.[i] ?? n - 1 - i));
    return { edge: "bottom", from, to, depth: depth(p) };
  });
  if (hero) {
    if (z.wide) {
      const s = Math.min(h - z.chrome - 64, Math.round(w * 0.4));
      return { frame, bumps, hero, art: { x: z.side ? w - 48 - s : 48, y: z.chrome + Math.round((h - z.chrome - s) / 2) - 8, w: s, h: s } };
    }
    const room = h - z.chrome - 16 - z.heroTextH - HERO_BOTTOM - z.foot - 24;
    const s = Math.max(120, Math.min(w - 48, room));
    return { frame, bumps, hero, art: { x: z.side ? w - 24 - s : 24, y: z.chrome + 16 + Math.max(0, Math.round((room - s) / 2)), w: s, h: s } };
  }
  if (bars) return { frame, bumps, hero, bars: bumps.map((x) => bumpBox(frame, x)), body: { x: EDGE, y: h - frame.band.bottom, w: w - 2 * EDGE, h: frame.band.bottom - EDGE - z.foot } };
  return { frame, bumps, hero, ...slots(frame, "bottom", z) };
}
