// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/duration-input.ts: 사람이 적은 길이를 분으로 읽는다(비공개 세션의 직접 입력)

import { test } from "node:test";
import assert from "node:assert/strict";
import { minutesOf } from "../../src/rules/duration-input.ts";

test("숫자만이면 분, 시:분, 한국어와 영어 단위를 이어 쓴 것을 읽는다", () => {
  assert.equal(minutesOf("90"), 90);
  assert.equal(minutesOf("1:30"), 90);
  assert.equal(minutesOf("90분"), 90);
  assert.equal(minutesOf("1시간 30분"), 90);
  assert.equal(minutesOf("1.5시간"), 90);
  assert.equal(minutesOf(" 2h "), 120);
  assert.equal(minutesOf("1h30m"), 90);
  assert.equal(minutesOf("45 min"), 45);
});

test("읽지 못하는 글은 null(범위는 보지 않는다)", () => {
  for (const text of ["", "한 시간", "1:75", "3일", "1시간 반", "abc", "1시간30"]) assert.equal(minutesOf(text), null, text);
  assert.equal(minutesOf("48시간"), 2880);
});
