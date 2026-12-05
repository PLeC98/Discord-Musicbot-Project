// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// dashboard/src/utils/stats-format.ts: 청취 시간 문구와 큰 숫자 카드가 같은 시간 수를 표시한다

import { test } from "node:test";
import assert from "node:assert/strict";
import { heardParts, heardText } from "../../../dashboard/src/utils/stats-format.ts";

const HOUR = 3_600_000;
const MINUTE = 60_000;

test("100시간부터는 분을 버리고 시간을 반올림해 큰 숫자 카드와 같은 수를 쓴다", () => {
  const ms = 146 * HOUR + 50 * MINUTE;
  assert.equal(heardText(ms), "147시간");
  assert.equal(heardParts(ms).value, "147");
  assert.equal(heardText(146 * HOUR + 20 * MINUTE), "146시간");
});

test("100시간 아래는 시간과 분, 1시간 아래는 분, 1분 아래는 따로 쓴다", () => {
  assert.equal(heardText(99 * HOUR + 30 * MINUTE), "99시간 30분");
  assert.equal(heardText(42 * MINUTE), "42분");
  assert.equal(heardText(20_000), "1분 미만");
  assert.equal(heardText(0), "0분");
});
