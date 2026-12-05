// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/time-zone.ts: 통계의 시간대 이름. 런타임이 아는 IANA 이름만 받고 대소문자를 맞춘다

import { test } from "node:test";
import assert from "node:assert/strict";
import { timeZoneOf } from "../../src/rules/time-zone.ts";

test("아는 이름은 런타임의 표기로, 모르는 이름과 문자열이 아닌 값은 null", () => {
  assert.equal(timeZoneOf("Asia/Seoul"), "Asia/Seoul");
  assert.equal(timeZoneOf("asia/seoul"), "Asia/Seoul");
  assert.equal(timeZoneOf("UTC"), "UTC");
  for (const bad of ["Mars/Olympus", "", "x".repeat(65), null, 9, undefined]) assert.equal(timeZoneOf(bad), null, String(bad));
});
