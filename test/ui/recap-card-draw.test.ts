// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/ui/recap-card/draw.ts: 리캡 카드 한 장을 9:16 JPEG로 그린다(앨범 아트가 있든 없든, 긴 이름도, 어떤 무늬든). 배경의 색조는 1위 곡 앨범 아트(없으면 다른 이미지, 그것도 없으면 운영자 색)에서, 밝기는 고른 배경에서 온다. 1위 곡이 없으면 1위 방송이 큰 칸에 온다. 워커에서도 같은 이미지가 나온다

import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { RECAP_CARD_SIZE, drawRecapCard, type RecapCardData } from "../../src/ui/recap-card/draw.ts";
import { drawRecapWide } from "../../src/ui/recap-card/draw-wide.ts";
import { STRIP, WIDE } from "../../src/rules/recap-wide-layout.ts";
import { renderRecapCard, renderRecapWide } from "../../src/ui/card-render/render.ts";

// 가운데는 색, 위아래는 검은 띠인 16:9 JPEG(4:3 영상의 썸네일 같은 것)
async function letterboxed(color: { r: number; g: number; b: number }): Promise<Uint8Array> {
  const inner = await sharp({ create: { width: 240, height: 140, channels: 3, background: color } })
    .png()
    .toBuffer();
  const jpeg = await sharp({ create: { width: 320, height: 180, channels: 3, background: { r: 0, g: 0, b: 0 } } })
    .composite([{ input: inner, left: 40, top: 20 }])
    .jpeg()
    .toBuffer();
  return new Uint8Array(jpeg);
}

const sample = (over: Partial<RecapCardData> = {}): RecapCardData => ({
  language: "ko",
  scope: "guild",
  name: "음악 감상실",
  owner: null,
  period: { kind: "month", y: 2026, m: 10 },
  ongoing: false,
  heardMs: 141 * 3_600_000,
  plays: 1234,
  days: 27,
  songs: [
    { title: "아주 긴 곡 이름이 카드의 칸을 넘칠 때는 줄이다가 말줄임표를 붙인다", artist: "LiSA" },
    { title: "紅蓮華", artist: "LiSA" },
  ],
  artists: ["LiSA", "YOASOBI"],
  genre: "jpop",
  genrePlays: 12,
  personality: "repeat",
  lead: null,
  style: "art",
  scheme: "tonalSpot",
  brand: "음악봇",
  arts: [],
  extraArts: [],
  artistArts: [],
  brandArt: null,
  brandColor: "#1793d1",
  ...over,
});

async function sizeOf(image: Buffer) {
  assert.equal(image[0], 0xff, "JPEG");
  assert.equal(image[1], 0xd8, "JPEG");
  const meta = await sharp(image).metadata();
  return { width: meta.width, height: meta.height };
}

test("앨범 아트가 없어도, 있어도 9:16 JPEG 한 장", async () => {
  assert.deepEqual(await sizeOf(await drawRecapCard(sample())), { width: RECAP_CARD_SIZE.width, height: RECAP_CARD_SIZE.height });
  const arts = await Promise.all([letterboxed({ r: 200, g: 40, b: 40 }), letterboxed({ r: 40, g: 160, b: 80 }), null]);
  assert.deepEqual(await sizeOf(await drawRecapCard(sample({ arts, ongoing: true, period: { kind: "quarter", y: 2026, q: 4 } }))), { width: RECAP_CARD_SIZE.width, height: RECAP_CARD_SIZE.height });
  assert.deepEqual(await sizeOf(await drawRecapCard(sample({ songs: [], artists: [], genre: null, lead: { kind: "broadcast", name: "방송", sub: null } }))), { width: RECAP_CARD_SIZE.width, height: RECAP_CARD_SIZE.height }, "방송만");
});

test("배경을 고르면 밝기가 바뀐다(어둡게는 어둡고 밝게는 밝다)", async () => {
  const art = [await letterboxed({ r: 210, g: 30, b: 30 })];
  const luma = async (image: Buffer) => {
    const [r, g, b] = [...(await sharp(image).extract({ left: 1070, top: 1910, width: 1, height: 1 }).raw().toBuffer())];
    return 0.299 * (r ?? 0) + 0.587 * (g ?? 0) + 0.114 * (b ?? 0);
  };
  const dark = await luma(await drawRecapCard(sample({ arts: art, style: "dark" })));
  const light = await luma(await drawRecapCard(sample({ arts: art, style: "light" })));
  assert.ok(dark < 60 && light > 200, `어둡게 ${dark}, 밝게 ${light}`);
});

test("1위 곡 앨범 아트의 색을 배경에 깐다", async () => {
  const red = await drawRecapCard(sample({ arts: [await letterboxed({ r: 210, g: 30, b: 30 })] }));
  const green = await drawRecapCard(sample({ arts: [await letterboxed({ r: 30, g: 170, b: 60 })] }));
  // 배경 한 점(오른쪽 아래 구석, 블러 처리한 앨범 아트가 닿지 않는 곳)의 색이 앨범 아트마다 다르다
  const pixel = async (image: Buffer) => [...(await sharp(image).extract({ left: 1070, top: 1910, width: 1, height: 1 }).raw().toBuffer())];
  assert.notDeepEqual(await pixel(red), await pixel(green));
});

test("곡 앨범 아트가 없으면 다른 이미지, 이미지가 하나도 없으면 운영자 색으로 배경을 깐다", async () => {
  const pixel = async (image: Buffer) => [...(await sharp(image).extract({ left: 1070, top: 1910, width: 1, height: 1 }).raw().toBuffer())];
  const noArt = { arts: [], songs: [] as RecapCardData["songs"] };
  const red = await pixel(await drawRecapCard(sample({ ...noArt, brandColor: "#d22020" })));
  const green = await pixel(await drawRecapCard(sample({ ...noArt, brandColor: "#20a040" })));
  assert.notDeepEqual(red, green, "운영자 색을 따른다");
  const extra = await pixel(await drawRecapCard(sample({ ...noArt, brandColor: "#d22020", extraArts: [null, await letterboxed({ r: 30, g: 170, b: 60 })] })));
  assert.notDeepEqual(extra, red, "다른 이미지가 있으면 그 색이 먼저");
});

test("1위 곡도 1위 방송도 없어도 그린다", async () => {
  const image = await drawRecapCard(sample({ songs: [], lead: null, arts: [] }));
  assert.deepEqual(await sizeOf(image), { width: RECAP_CARD_SIZE.width, height: RECAP_CARD_SIZE.height });
});

test("워커에서도 같은 크기로 그린다", async () => {
  const image = await renderRecapCard(sample(), { idleMs: 10 });
  assert.deepEqual(await sizeOf(image), { width: RECAP_CARD_SIZE.width, height: RECAP_CARD_SIZE.height });
});

test("가로 리캡 이미지: 위 2:1과 아래 목록 3:1 JPEG 둘, 목록이 짧으면 위 이미지 하나", async () => {
  const songs = ["가", "나", "다", "라", "마"].map((title) => ({ title, artist: "가수" }));
  const two = await drawRecapWide(sample({ songs, artists: ["가수 하나", "가수 둘", "가수 셋"] }));
  assert.equal(two.length, 2);
  assert.deepEqual(await sizeOf(two[0] as Buffer), { width: WIDE.width, height: WIDE.height });
  assert.deepEqual(await sizeOf(two[1] as Buffer), { width: STRIP.width, height: STRIP.height });
  assert.equal((await drawRecapWide(sample())).length, 1, "곡 둘, 가수 둘이면 아래 이미지 없음");
  const viaWorker = await renderRecapWide(sample({ songs, artists: ["가수 하나", "가수 둘", "가수 셋"] }), { idleMs: 10 });
  assert.equal(viaWorker.length, 2, "그리기 워커도 두 장");
  assert.deepEqual(await sizeOf(viaWorker[1] as Buffer), { width: STRIP.width, height: STRIP.height });
});
