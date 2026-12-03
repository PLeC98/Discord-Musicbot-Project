// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/track-info.ts: 표본(test/fixtures/track-info/genre-sample.json)에 직접 적은 정답과 맞는다. 규칙으로 풀 수 없는 항목은 KNOWN에 이유와 함께 둔다

import { test } from "node:test";
import assert from "node:assert/strict";
import { fixedOf, missesOf, sampleOf } from "../helpers/track-info-answers.ts";

const items = sampleOf("genre-sample");

/** 규칙으로 풀 수 없다고 본 항목과 이유 */
const KNOWN: Record<string, string> = {
  BWNRfMLmdXw: "AI로 만든 패러디인데 제목과 설명란 앞부분에 AI, 패러디 표시가 없다",
  TaePX9sKIcQ: "트랩 리믹스인데 리믹스라는 말이 설명란에만 있다(설명란의 리믹스 언급은 공식 영상에도 흔해 보지 않는다)",
  "VYkWj_D2-xA": "재즈 스탠더드 연습 영상. 제목의 Learn으로 강의(음악 아님)가 된다. 정답은 곡이나 모름",
  "tGzABA-cDBQ": "뮤직비디오 모음인데 제목에 모음 표시가 없다(채널 이름 K-Pop 2020뿐)",
  "2jMdRxeZEkQ": "곡 제목이 '베토벤, 피아노 소나타 8번 비창 중 2악장'으로 같은 곡이지만 정답의 표기와 글자가 달라 정답으로 치지 못한다",
};

test("표본: 규칙 개발용 세트가 정답과 맞는다(KNOWN 항목 제외)", () => {
  assert.deepEqual(missesOf(items, KNOWN), []);
});

test("표본: KNOWN에 둔 항목은 지금도 틀린다(고쳐지면 KNOWN에서 뺀다)", () => {
  assert.deepEqual(fixedOf(items, KNOWN), []);
});
