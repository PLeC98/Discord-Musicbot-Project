// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// locales/ko/bot/autoplay.ts: 자동재생 장르 화면의 글자를 모두 적어 둔다. 문장을 고치면 여기도 같이 고친다

import { test } from "node:test";
import assert from "node:assert/strict";
import * as autoplay from "../../../../locales/ko/bot/autoplay.ts";

test("모든 문장", () => {
  assert.deepEqual(
    [autoplay.pickGenre(), autoplay.turnedOff(), autoplay.turnedOn("J-POP")],
    [
      { icon: "autoplay", title: "자동재생 장르 선택", description: "어떤 장르의 곡들을 틀까요?", placeholder: "여기를 눌러 장르를 선택해 주세요!" },
      { icon: "autoplay", title: "자동재생을 껐어요!", description: "장르를 바꾸려던 거라면 아래에서 선택해 주세요! 자동재생을 끄려던 거라면 선택하지 않고 두면 돼요.", placeholder: "여기를 눌러 바꿀 장르를 선택해 주세요!" },
      { icon: "autoplay", title: "자동재생을 시작할게요!", description: "**J-POP** 장르를 틀게요. 직접 넣어둔 곡들이 끝나면 자동재생 곡이 재생돼요.", by: "👤 요청한 사람" },
    ],
  );
});
