// src/ui/recap-card/draw.ts: 리캡 카드 한 장을 9:16 JPEG로 그린다(앨범아트가 있든 없든, 긴 이름도), 바탕색은 1위 곡 그림에서. 워커에서도 같은 그림이 나온다

import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { RECAP_CARD_SIZE, drawRecapCard, type RecapCardData } from "../../src/ui/recap-card/draw.ts";
import { renderRecapCard } from "../../src/ui/card-render/render.ts";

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
  topSong: "아주 긴 곡 이름이 카드의 칸을 넘칠 때는 줄이다가 말줄임표를 붙인다",
  topArtist: "LiSA",
  personality: "repeat",
  topBroadcast: null,
  arts: [],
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
});

test("1위 곡 그림의 색을 바탕에 깐다", async () => {
  const red = await drawRecapCard(sample({ arts: [await letterboxed({ r: 210, g: 30, b: 30 })] }));
  const green = await drawRecapCard(sample({ arts: [await letterboxed({ r: 30, g: 170, b: 60 })] }));
  // 바탕 한 점(오른쪽 위 구석 근처)의 색이 그림마다 다르다
  const pixel = async (image: Buffer) => [...(await sharp(image).extract({ left: 980, top: 40, width: 1, height: 1 }).raw().toBuffer())];
  assert.notDeepEqual(await pixel(red), await pixel(green));
});

test("워커에서도 같은 크기로 그린다", async () => {
  const image = await renderRecapCard(sample(), { idleMs: 10 });
  assert.deepEqual(await sizeOf(image), { width: RECAP_CARD_SIZE.width, height: RECAP_CARD_SIZE.height });
});
