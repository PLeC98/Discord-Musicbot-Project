// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/recap-art.ts: 리캡 그림 대신 받기. 표는 받은 사람, 그 주소, 그 시간에만 쓰이고, 대신 받는 그림 서버의 https 주소에만 붙는다.
// 받은 것은 래스터 이미지일 때만 다시 구운 JPEG로 내보내고, 같은 그림은 한 번만 받는다. 다시 받아도 같을 실패는 10분, 일시적인 실패는 한 번 더 받은 뒤 30초 기억한다

import { test, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import * as secrets from "../../src/store/secrets.ts";
import { newSecretsKey } from "../../src/rules/secrets-key.ts";
import { _internals, artImageOf, artTokens, readArtToken } from "../../src/dashboard/recap-art.ts";

secrets._useKey(newSecretsKey());
after(() => secrets._useKey());

const ART = "https://phinf.pstatic.net/a/b.jpg";

test("표는 받은 사람, 그 주소에만 쓰이고, 고쳤거나 끝났으면 거절한다", () => {
  const now = 1_000_000;
  const token = _internals.tokenOf("u1", ART, now);
  assert.equal(readArtToken(token, "u1", now + 1000), ART);
  assert.equal(readArtToken(token, "u2", now + 1000), null, "다른 사람");
  assert.equal(readArtToken(token, "u1", now + 3 * 60 * 60 * 1000), null, "끝난 표");
  const [body, mac] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ u: "u1", a: "https://evil.example/x.jpg", e: now + 10_000 })).toString("base64url");
  assert.equal(readArtToken(`${forged}.${mac}`, "u1", now), null, "다른 주소로 바꾼 표");
  assert.equal(readArtToken(`${body}.${"A".repeat(mac?.length ?? 0)}`, "u1", now), null, "서명을 바꾼 표");
  assert.equal(readArtToken("말이 안 되는 표", "u1", now), null);
  assert.equal(readArtToken(`${body}`, "u1", now), null, "서명 없는 표");
});

test("표는 대신 받는 그림 서버의 https 주소에만, 같은 주소는 한 번만 붙는다", () => {
  const values = [{ thumbnail: ART, nested: [{ thumbnail: ART }, { thumbnail: "https://i.ytimg.com/vi/x/hqdefault.jpg" }] }, { thumbnail: "http://phinf.pstatic.net/a/c.jpg" }, { thumbnail: "https://pstatic.net.evil.example/a.jpg" }, { thumbnail: "https://a.b.pstatic.net/a.jpg" }, { thumbnail: "말이 안 되는 주소" }, { thumbnail: null, other: "https://phinf.pstatic.net/other.jpg" }];
  const tokens = artTokens("u1", values);
  assert.deepEqual(Object.keys(tokens), [ART]);
  assert.equal(readArtToken(tokens[ART] as string, "u1"), ART);
});

const png = () =>
  sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 200, g: 40, b: 40 } } })
    .png()
    .toBuffer();
let asked: string[] = [];
beforeEach(() => {
  asked = [];
});

test("받은 그림을 다시 구운 JPEG로 내보내고, 같은 그림은 한 번만 받는다", async () => {
  const image = await png();
  _internals.useFetch(async (url) => {
    asked.push(url);
    return image;
  });
  const [first, second] = await Promise.all([artImageOf(ART), artImageOf(ART)]);
  assert.ok(first && first === second);
  assert.deepEqual([first[0], first[1]], [0xff, 0xd8], "JPEG");
  assert.equal(await artImageOf(ART), first, "기억한 것");
  assert.equal(asked.length, 1);
});

test("래스터 이미지가 아니거나 읽을 수 없으면 내보내지 않고, 그런 실패와 4xx는 10분 동안 다시 받지 않는다", async () => {
  _internals.useFetch(async (url) => {
    asked.push(url);
    return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
  });
  assert.equal(await artImageOf(ART), null, "SVG");
  assert.equal(await artImageOf(ART), null);
  assert.equal(asked.length, 1, "실패도 기억한다");
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    mock.timers.tick(9 * 60_000);
    assert.equal(await artImageOf(ART), null);
    assert.equal(asked.length, 1, "10분 안");
    mock.timers.tick(2 * 60_000);
    await artImageOf(ART);
    assert.equal(asked.length, 2, "처음 실패에서 10분이 지나면 다시 받는다(사이에 물어도 늘지 않는다)");
  } finally {
    mock.timers.reset();
  }
  _internals.useFetch(async () => Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]));
  assert.equal(await artImageOf(ART), null, "JPEG 머리만 있는 깨진 파일");
  _internals.useFetch(async () => {
    throw Object.assign(new Error("HTTP 404"), { status: 404 });
  });
  assert.equal(await artImageOf(ART), null, "받기 실패");
});

test("통신 오류, 시간 초과, 5xx, 429는 1초 뒤 한 번 더 받고, 그래도 실패하면 30초만 기억한다", async () => {
  const image = await png();
  for (const error of [Object.assign(new Error("reset"), { code: "ECONNRESET" }), Object.assign(new Error("slow"), { name: "TimeoutError" }), Object.assign(new Error("HTTP 503"), { status: 503 }), Object.assign(new Error("HTTP 429"), { status: 429 })]) {
    let fails = 1;
    const waits: number[] = [];
    _internals.useFetch(
      async (url) => {
        asked.push(url);
        if (fails-- > 0) throw error;
        return image;
      },
      async (ms) => void waits.push(ms),
    );
    asked = [];
    assert.ok(await artImageOf(ART), `${error.message}: 한 번 더 받아 성공`);
    assert.deepEqual([asked.length, waits], [2, [1000]], error.message);
    fails = 2;
    _internals.useFetch(
      async (url) => {
        asked.push(url);
        if (fails-- > 0) throw error;
        return image;
      },
      async () => {},
    );
    asked = [];
    mock.timers.enable({ apis: ["Date"], now: Date.now() });
    try {
      assert.equal(await artImageOf(ART), null, `${error.message}: 두 번 실패`);
      mock.timers.tick(29_000);
      assert.equal(await artImageOf(ART), null);
      assert.equal(asked.length, 2, `${error.message}: 30초 안에는 다시 받지 않는다`);
      mock.timers.tick(2_000);
      assert.ok(await artImageOf(ART), `${error.message}: 30초 뒤 다시 받는다`);
    } finally {
      mock.timers.reset();
    }
  }
});
