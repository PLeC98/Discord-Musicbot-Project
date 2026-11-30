// src/ui/recap-card/draw.ts: 리캡 카드 한 장을 9:16 JPEG로 그린다(앨범아트가 있든 없든, 긴 이름도, 어떤 무늬든). 바탕의 색조는 1위 곡 그림(없으면 다른 그림, 그것도 없으면 운영자 색)에서, 밝기는 고른 바탕에서 온다. 1위 곡이 없으면 1위 방송이 큰 칸에 온다. 워커에서도 같은 그림이 나온다

import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { RECAP_CARD_SIZE, drawRecapCard, type RecapCardData } from "../../src/ui/recap-card/draw.ts";
import { renderRecapCard } from "../../src/ui/card-render/render.ts";
import { CARD_SCENES } from "../../src/rules/recap-look.ts";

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
  songs: [
    { title: "아주 긴 곡 이름이 카드의 칸을 넘칠 때는 줄이다가 말줄임표를 붙인다", artist: "LiSA" },
    { title: "紅蓮華", artist: "LiSA" },
  ],
  artists: ["LiSA", "YOASOBI"],
  genre: "jpop",
  personality: "repeat",
  topBroadcast: null,
  style: "art",
  scheme: "tonalSpot",
  scene: "rings",
  brand: "음악봇",
  arts: [],
  extraArts: [],
  brandColor: "#1793d1",
  ...over,
});

async function sizeOf(image: Buffer) {
  assert.equal(image[0], 0xff, "JPEG");
  assert.equal(image[1], 0xd8, "JPEG");
  const meta = await sharp(image).metadata();
  return { width: meta.width, height: meta.height };
}

test("그림이 없어도, 있어도 9:16 JPEG 한 장", async () => {
  assert.deepEqual(await sizeOf(await drawRecapCard(sample())), { width: RECAP_CARD_SIZE.width, height: RECAP_CARD_SIZE.height });
  const arts = await Promise.all([letterboxed({ r: 200, g: 40, b: 40 }), letterboxed({ r: 40, g: 160, b: 80 }), null]);
  assert.deepEqual(await sizeOf(await drawRecapCard(sample({ arts, ongoing: true, period: { kind: "quarter", y: 2026, q: 4 } }))), { width: RECAP_CARD_SIZE.width, height: RECAP_CARD_SIZE.height });
  for (const scene of CARD_SCENES) assert.deepEqual(await sizeOf(await drawRecapCard(sample({ scene, songs: [], artists: [], genre: null, topBroadcast: "방송" }))), { width: RECAP_CARD_SIZE.width, height: RECAP_CARD_SIZE.height }, scene);
});

test("바탕을 고르면 밝기가 바뀐다(어둡게는 어둡고 밝게는 밝다)", async () => {
  const art = [await letterboxed({ r: 210, g: 30, b: 30 })];
  const luma = async (image: Buffer) => {
    const [r, g, b] = [...(await sharp(image).extract({ left: 980, top: 40, width: 1, height: 1 }).raw().toBuffer())];
    return 0.299 * (r ?? 0) + 0.587 * (g ?? 0) + 0.114 * (b ?? 0);
  };
  const dark = await luma(await drawRecapCard(sample({ arts: art, style: "dark", scene: "grid" })));
  const light = await luma(await drawRecapCard(sample({ arts: art, style: "light", scene: "grid" })));
  assert.ok(dark < 60 && light > 200, `어둡게 ${dark}, 밝게 ${light}`);
});

test("1위 곡 그림의 색을 바탕에 깐다", async () => {
  const red = await drawRecapCard(sample({ arts: [await letterboxed({ r: 210, g: 30, b: 30 })] }));
  const green = await drawRecapCard(sample({ arts: [await letterboxed({ r: 30, g: 170, b: 60 })] }));
  // 바탕 한 점(오른쪽 위 구석 근처)의 색이 그림마다 다르다
  const pixel = async (image: Buffer) => [...(await sharp(image).extract({ left: 980, top: 40, width: 1, height: 1 }).raw().toBuffer())];
  assert.notDeepEqual(await pixel(red), await pixel(green));
});

test("곡 그림이 없으면 다른 그림, 그림이 하나도 없으면 운영자 색으로 바탕을 깐다", async () => {
  const pixel = async (image: Buffer) => [...(await sharp(image).extract({ left: 980, top: 40, width: 1, height: 1 }).raw().toBuffer())];
  const noArt = { arts: [], songs: [] as RecapCardData["songs"] };
  const red = await pixel(await drawRecapCard(sample({ ...noArt, brandColor: "#d22020" })));
  const green = await pixel(await drawRecapCard(sample({ ...noArt, brandColor: "#20a040" })));
  assert.notDeepEqual(red, green, "운영자 색을 따른다");
  const extra = await pixel(await drawRecapCard(sample({ ...noArt, brandColor: "#d22020", extraArts: [null, await letterboxed({ r: 30, g: 170, b: 60 })] })));
  assert.notDeepEqual(extra, red, "다른 그림이 있으면 그 색이 먼저");
});

test("1위 곡도 1위 방송도 없어도 그린다", async () => {
  const image = await drawRecapCard(sample({ songs: [], topBroadcast: null, arts: [] }));
  assert.deepEqual(await sizeOf(image), { width: RECAP_CARD_SIZE.width, height: RECAP_CARD_SIZE.height });
});

test("워커에서도 같은 크기로 그린다", async () => {
  const image = await renderRecapCard(sample(), { idleMs: 10 });
  assert.deepEqual(await sizeOf(image), { width: RECAP_CARD_SIZE.width, height: RECAP_CARD_SIZE.height });
});
