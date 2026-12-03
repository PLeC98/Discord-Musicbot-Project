// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/track-info.ts: 분류 표본(test/fixtures/track-info/kinds-sample.json)의 공식 리믹스, 팬 리믹스, 곡을 배경음악으로 쓴 영상, "곡 | 이름" 제목이 직접 적은 정답과 맞는다. 규칙으로 풀 수 없는 항목은 KNOWN에 이유와 함께 둔다

import { test } from "node:test";
import assert from "node:assert/strict";
import { fixedOf, missesOf, sampleOf } from "../helpers/track-info-answers.ts";

const items = sampleOf("kinds-sample");

/** 규칙으로 풀 수 없다고 본 항목과 이유 */
const KNOWN: Record<string, string> = {
  Ju_DO4qYHqw: "배경음악 라이브러리 곡. 설명란의 만든 사람 줄로 곡을 확인하지만 제목에 곡 이름이 없어 정답은 후보",
  Pj7810bRfjo: "단편 영화 곡. 작품 이름(Empty Shell)이 제목의 곡 자리에 붙어 있고 Score By 줄은 작곡가 줄로 읽지 않는다",
  S_71QIcczlQ: "리믹스 편곡의 커버. 제목이 '곡 (리믹스) / 원곡 가수 - 부른 사람(cover)'로 겹쳐 부른 사람 자리를 원곡 가수로 읽는다",
  DL95x2u1MUg: "리코더 커버인데 곡 제목(RUSH E)이 【】 안에만 있어 문장 전체를 곡 제목으로 읽는다",
  jMXPS85WPK0: "밈 영상 소개. 곡 카드도 제목의 가수도 없는 일반 카테고리 영상은 올린 사람의 곡 후보로 둔다",
  qj3HlPmohUE: "계산기 연주자를 소개하는 방송 클립. 제목의 '계산기로 연주하는'을 연주 영상으로 읽는다",
  "9-yHEhKWh7w": "확인용에서 틀렸다. 밈 노래 100개 메들리인데 '100 MEMES in 1 SONG'은 모음 표시 낱말에 없다",
};

test("분류 표본: 확인용까지 모두 정답과 맞는다(KNOWN 항목 제외, 작품 포함)", () => {
  assert.deepEqual(missesOf(items, KNOWN, { holdout: true, work: true }), []);
});

test("분류 표본: KNOWN에 둔 항목은 지금도 틀린다(고쳐지면 KNOWN에서 뺀다)", () => {
  assert.deepEqual(fixedOf(items, KNOWN, { work: true }), []);
});
