// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/track-info.ts: 분류 표본(test/fixtures/track-info/kinds-sample.json)의 공식 리믹스, 팬 리믹스, 곡을 배경음악으로 쓴 영상, "곡 | 이름" 제목이 직접 적은 정답과 맞는다. 규칙으로 풀 수 없는 항목은 KNOWN에 이유와 함께 둔다

import { test } from "node:test";
import assert from "node:assert/strict";
import { fixedOf, missesOf, sampleOf } from "../helpers/track-info-answers.ts";

const items = sampleOf("kinds-sample");

/** 규칙으로 풀 수 없다고 본 항목과 이유 */
const KNOWN: Record<string, string> = {
  qj3HlPmohUE: "계산기 연주자를 소개하는 방송 클립. 제목의 '계산기로 연주하는'을 연주 영상으로 읽는다",
};

test("분류 표본: 확인용까지 모두 정답과 맞는다(KNOWN 항목 제외, 작품 포함)", () => {
  assert.deepEqual(missesOf(items, KNOWN, { holdout: true, work: true }), []);
});

test("분류 표본: KNOWN에 둔 항목은 지금도 틀린다(고쳐지면 KNOWN에서 뺀다)", () => {
  assert.deepEqual(fixedOf(items, KNOWN, { work: true }), []);
});
