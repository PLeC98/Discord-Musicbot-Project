// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/stream-reuse.ts: 받아 둔 유튜브 주소를 다시 쓸지 정하는 만료 판정

import { test } from "node:test";
import assert from "node:assert/strict";
import { expireOf, reuseState } from "../../src/rules/stream-reuse.ts";

const NOW = 1_800_000_000_000;
const HOUR = 60 * 60_000;
const url = (leftMs: number) => `https://rr1.googlevideo.com/videoplayback?expire=${(NOW + leftMs) / 1000}`;

test("곡의 남은 분량을 다 받고도 만료까지 1분이 남으면 다시 쓴다", () => {
  assert.equal(reuseState(url(HOUR + 60_000), HOUR, NOW), "ok");
  assert.equal(reuseState(url(HOUR + 59_000), HOUR, NOW), "expiring");
});

test("새 주소의 수명보다 긴 곡은 주소가 5시간 넘게 남았으면 다시 쓴다", () => {
  assert.equal(reuseState(url(5 * HOUR + 60_000), 10 * HOUR, NOW), "ok");
  assert.equal(reuseState(url(5 * HOUR), 10 * HOUR, NOW), "expiring");
});

test("만료 시각이 없거나 주소가 아니면 다시 쓸 수 있는지 알 수 없다", () => {
  assert.equal(expireOf("https://example.com/a?expire=0"), null);
  assert.equal(reuseState("https://example.com/a", 0, NOW), "unknown");
  assert.equal(reuseState("주소 아님", 0, NOW), "unknown");
});
