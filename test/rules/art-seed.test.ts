// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/art-seed.ts: 같은 픽셀이면 언제 뽑아도 같은 대표색이 나오고(화면과 봇 카드가 같은 색), 뽑는 동안 바꾼 Math.random을 되돌린다

import { test } from "node:test";
import assert from "node:assert/strict";
import { SEED_SIDE, seedOfPixels } from "../../src/rules/art-seed.ts";

// 색 군집 여섯 개가 섞인 이미지(양자화의 초기 배정에 따라 대표색이 갈리기 쉽다)
function imageOf(seed: number): Uint8ClampedArray {
  let s = seed;
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const px = new Uint8ClampedArray(SEED_SIDE * SEED_SIDE * 4);
  for (let i = 0; i < px.length; i += 4) {
    const group = Math.floor(rnd() * 6);
    px[i] = 40 * group + rnd() * 40;
    px[i + 1] = 200 - 30 * group + rnd() * 30;
    px[i + 2] = 60 + 20 * group * rnd();
    px[i + 3] = 255;
  }
  return px;
}

test("같은 이미지는 여러 번 뽑아도 대표색이 항상 같다", () => {
  for (let image = 0; image < 10; image++) {
    const px = imageOf(image + 1);
    const seeds = new Set(Array.from({ length: 20 }, () => seedOfPixels(px)));
    assert.equal(seeds.size, 1, `이미지 ${image}`);
  }
});

test("뽑은 뒤 Math.random이 원래 함수로 돌아온다", () => {
  const random = Math.random;
  seedOfPixels(imageOf(7));
  assert.equal(Math.random, random);
});
