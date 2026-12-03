// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/autoplay/sources/http.ts remembered: 화면을 위해 저쪽에서 받아 기억하는 값.
// 저쪽이 죽어 있어도(AnimeThemes 522) 요청마다 시간 초과까지 기다리지 않고 기억해 둔 값을 반환한다.
// 기다리면 그동안 자동재생 설정 화면이 모든 소스를 "모르는 종류"로 그린다.

import { test } from "node:test";
import assert from "node:assert/strict";
import { remembered } from "../../src/autoplay/sources/http.ts";

const opts = { ttlMs: 60_000, retryMs: 60_000, waitMs: 30 };

test("느리면 waitMs 까지만 기다리고 먼저 반환한다. 받은 값은 기억해 다음부터 쓴다", async () => {
  let loads = 0;
  let finish = (_value: { min: number; max: number }) => {};
  const slow = remembered<{ min: number; max: number }>(() => {
    loads++;
    return new Promise<{ min: number; max: number }>((done) => (finish = done));
  }, opts);
  const started = Date.now();
  assert.equal(await slow.get(), null);
  assert.ok(Date.now() - started < 1000, "시간 초과를 기다리지 않는다");
  assert.equal(await slow.get(), null, "받는 중에 또 호출하면 같은 물음을 기다린다");
  assert.equal(loads, 1);

  finish({ min: 1963, max: 2026 });
  await new Promise(setImmediate);
  assert.deepEqual(await slow.get(), { min: 1963, max: 2026 });
  assert.equal(loads, 1);
});

test("못 받았으면 retryMs 동안 다시 묻지 않는다. 처음 상태로 채우면 다시 묻는다", async () => {
  let loads = 0;
  const down = remembered(async () => {
    loads++;
    return null;
  }, opts);
  assert.equal(await down.get(), null);
  assert.equal(await down.get(), null);
  assert.equal(loads, 1, "죽어 있는 저쪽을 호출할 때마다 묻지 않는다");

  down.seed(null);
  await down.get();
  assert.equal(loads, 2);
});
