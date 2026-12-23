// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/live-retry.ts: 끊긴 라이브를 언제 또 열어 보고 언제 그만두나

import { test } from "node:test";
import assert from "node:assert/strict";
import { reopenDelayMs, reopenLimitMs } from "../../src/rules/live-retry.ts";

const MINUTE = 60_000;

test("간격: 1초씩 늘리다 두 배씩 1분까지, 10분이 지나면 5분마다", () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 30].map((tries) => reopenDelayMs(tries, 0) / 1000),
    [1, 2, 3, 4, 5, 10, 20, 40, 60, 60],
  );
  assert.equal(reopenDelayMs(20, 10 * MINUTE), 5 * MINUTE);
});

test("한도: 다음 곡이 있으면 15초, 없으면 10분, 24/7 자리면 6시간. 다음 곡이 있으면 24/7 자리여도 짧다", () => {
  assert.equal(reopenLimitMs({ hasNext: true, seated: true }), 15_000);
  assert.equal(reopenLimitMs({ hasNext: true, seated: false }), 15_000);
  assert.equal(reopenLimitMs({ hasNext: false, seated: false }), 10 * MINUTE);
  assert.equal(reopenLimitMs({ hasNext: false, seated: true }), 360 * MINUTE);
});
