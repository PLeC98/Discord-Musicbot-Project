// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/ui/recap-card/view.ts, src/ui/queue-mosaic/thumbnails.ts의 squareImagesOf, heroImageOf: 봇의 리캡 카드 경로. 곡 앨범 아트는 4:3 썸네일을 받아 검은 띠를 걷고 272px 정사각형으로,
// 큰 칸(1위 곡)은 큰 썸네일을 720px 정사각형으로 만들고, 같은 값의 카드는 한 번만 그려 기억한다(이미지도 다시 받지 않는다). 바탕이 다르면 다른 카드다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { _internals as thumbnails, heroImageOf, squareImagesOf, HERO_SQUARE, SQUARE } from "../../src/ui/queue-mosaic/thumbnails.ts";
import { keptRecapCard, recapCardImage } from "../../src/ui/recap-card/view.ts";
import type { Recap, RecapEntry } from "../../src/rules/listening-recap.ts";

// 4:3(480×360) 안에 위아래 45px 검은 띠, 가운데는 빨강(유튜브 hqdefault 같은 것)
async function letterboxed(): Promise<Buffer> {
  const inner = await sharp({ create: { width: 480, height: 270, channels: 3, background: { r: 220, g: 40, b: 40 } } })
    .png()
    .toBuffer();
  return sharp({ create: { width: 480, height: 360, channels: 3, background: { r: 0, g: 0, b: 0 } } })
    .composite([{ input: inner, left: 0, top: 45 }])
    .jpeg()
    .toBuffer();
}

const asked: string[] = [];
thumbnails.useFetch(async (url) => {
  asked.push(url);
  return letterboxed();
});
after(() => thumbnails.useFetch(async () => Buffer.alloc(0)));

const entry = (id: string): RecapEntry => ({ key: `song:${id}`, keys: [`yt:${id}`], title: id, artists: [], uploader: null, platform: "youtube", thumbnail: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`, confirmed: true, plays: 5, heardMs: 600_000, days: 2 }) as unknown as RecapEntry;

test("판 이미지는 4:3 썸네일(hqdefault)을 받아 띠를 걷고 정사각형으로 굽는다", async () => {
  const [jpeg] = await squareImagesOf([{ thumbnail: entry("aaaaaaaaaaa").thumbnail }]);
  assert.ok(jpeg);
  assert.ok(
    asked.some((url) => url.endsWith("/aaaaaaaaaaa/hqdefault.jpg")),
    "카드용은 hqdefault",
  );
  const meta = await sharp(jpeg).metadata();
  assert.deepEqual([meta.width, meta.height], [SQUARE, SQUARE]);
  const [r, g, b] = [...(await sharp(jpeg).extract({ left: 4, top: 4, width: 1, height: 1 }).raw().toBuffer())];
  assert.ok((r ?? 0) > 150 && (g ?? 0) < 90 && (b ?? 0) < 90, `띠가 걷혀 모서리도 빨강(${r}, ${g}, ${b})`);
});

test("같은 리캡의 카드는 한 번만 그리고 기억한다", async () => {
  const top = entry("bbbbbbbbbbb");
  const recap = {
    version: 2,
    opened: true,
    heardMs: 3_600_000,
    needMs: 0,
    chapters: [
      { kind: "songs", cards: [{ kind: "topSong", entry: top, share: 0.5, bestDay: null }] },
      { kind: "outro", cards: [{ kind: "summary", heardMs: 3_600_000, plays: 5, days: 2, topSong: top, topArtist: null, topBroadcast: null, personality: null }] },
    ],
  } as unknown as Recap;
  const input = { recap, scope: "guild" as const, name: "서버", owner: null, ownerId: "1", period: { kind: "month" as const, y: 2026, m: 10 }, ongoing: false, language: "ko" as const };
  const before = asked.length;
  assert.equal(keptRecapCard(input), null, "그리기 전에는 기억한 카드가 없다");
  const [first, second] = await Promise.all([recapCardImage(input, "u1"), recapCardImage(input, "u1")]);
  assert.ok(first && first === second, "동시에 호출하면 하나로 묶는다");
  assert.equal(await recapCardImage(input, "u1"), first, "다시 호출하면 기억한 것");
  assert.equal(keptRecapCard(input), first, "그린 뒤에는 그리지 않고 꺼낼 수 있다");
  assert.equal(asked.length - before, 2, "이미지는 한 번만 받는다(판 이미지와 큰 칸 이미지)");
  assert.ok(
    asked.some((url) => url.endsWith("/bbbbbbbbbbb/maxresdefault.jpg")),
    "1위 곡은 큰 썸네일",
  );
  assert.equal(await recapCardImage({ ...input, recap: { ...recap, opened: false } }, "u1"), null, "열리지 않은 리캡은 카드가 없다");
  const dark = await recapCardImage({ ...input, style: "dark" }, "u1");
  assert.ok(dark && dark !== first, "바탕이 다르면 다른 카드");
  assert.equal(asked.length - before, 2, "바탕을 바꿔도 이미지는 다시 받지 않는다");
});

test("새로 그리는 것은 모두 합쳐 넷, 한 사람은 하나씩만 기다린다(같은 카드를 기다리는 것은 세지 않는다)", async () => {
  const top = entry("ddddddddddd");
  const recap = { version: 2, opened: true, heardMs: 1, needMs: 0, chapters: [{ kind: "outro", cards: [{ kind: "summary", heardMs: 1, plays: 1, days: 1, topSong: top, topArtist: null, topBroadcast: null, personality: null }] }] } as unknown as Recap;
  const input = (m: number) => ({ recap, scope: "guild" as const, name: "서버", owner: null, ownerId: "9", period: { kind: "month" as const, y: 2025, m }, ongoing: false, language: "ko" as const });
  const first = recapCardImage(input(1), "a");
  assert.equal(await recapCardImage(input(2), "a"), "busy", "같은 사람의 두 번째 새 그리기");
  const others = [recapCardImage(input(1), "b"), recapCardImage(input(3), "c"), recapCardImage(input(4), "d"), recapCardImage(input(5), "e"), recapCardImage(input(6), "f")];
  const done = await Promise.all([first, ...others]);
  assert.ok(Buffer.isBuffer(done[1]), "같은 카드를 기다리는 사람은 줄을 잡지 않는다");
  assert.ok(Buffer.isBuffer(done[2]) && Buffer.isBuffer(done[3]) && Buffer.isBuffer(done[4]));
  assert.equal(done[5], "busy", "다섯 번째 새 그리기");
  assert.ok(Buffer.isBuffer(await recapCardImage(input(6), "f")), "줄이 비면 다시 그린다");
});

test("큰 칸 이미지는 큰 썸네일(maxresdefault)을 받아 큰 정사각형으로 굽는다", async () => {
  const jpeg = await heroImageOf(entry("ccccccccccc").thumbnail);
  assert.ok(jpeg);
  assert.ok(asked.some((url) => url.endsWith("/ccccccccccc/maxresdefault.jpg")));
  const meta = await sharp(jpeg).metadata();
  assert.deepEqual([meta.width, meta.height], [HERO_SQUARE, HERO_SQUARE]);
});
