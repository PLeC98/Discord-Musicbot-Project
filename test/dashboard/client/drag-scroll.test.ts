// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// dashboard/src/composables/drag-scroll.ts: 끌기 중 끝 자동 스크롤의 빠르기. 끝에 가까울수록 빠르고 끝 거리 밖은 멈추며, 끝을 넘어도 최대 빠르기를 넘지 않는다

import { test } from "node:test";
import assert from "node:assert/strict";
import { EDGE, SPEED, edgeSpeed } from "../../../dashboard/src/composables/drag-scroll.ts";

test("위, 아래 끝 거리 안에서만 끝 쪽으로, 가까울수록 빠르게", () => {
  const [top, bottom] = [100, 600];
  assert.equal(edgeSpeed(350, top, bottom), 0);
  assert.equal(edgeSpeed(top + EDGE, top, bottom), 0);
  assert.equal(edgeSpeed(bottom - EDGE, top, bottom), 0);
  assert.equal(edgeSpeed(top, top, bottom), -SPEED);
  assert.equal(edgeSpeed(bottom, top, bottom), SPEED);
  assert.equal(edgeSpeed(top + EDGE / 2, top, bottom), -SPEED / 2);
  assert.equal(edgeSpeed(bottom - EDGE / 4, top, bottom), (SPEED * 3) / 4);
  // 끝 밖으로 나가도 최대 빠르기
  assert.equal(edgeSpeed(top - 200, top, bottom), -SPEED);
  assert.equal(edgeSpeed(bottom + 200, top, bottom), SPEED);
});
