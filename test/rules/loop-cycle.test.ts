// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/loop-cycle.ts, src/rules/autoplay-mode.ts: 반복 버튼의 순환과 반복 값 검사, 자동재생의 켜짐 판단

import { test } from "node:test";
import assert from "node:assert/strict";
import { isLoop, nextLoopMode, type Loop } from "../../src/rules/loop-cycle.ts";
import { AUTOPLAY_OFF, autoplayGenre } from "../../src/rules/autoplay-mode.ts";

test("버튼의 다음 모드는 끔 → 한곡 → 대기열 → 끔", () => {
  const modes: Loop[] = ["off", "track", "queue"];
  assert.deepEqual(modes.map(nextLoopMode), ["track", "queue", "off"]);
});

test("반복 값은 off, track, queue 만 받는다", () => {
  for (const ok of ["off", "track", "queue"]) assert.equal(isLoop(ok), true, ok);
  for (const bad of [false, "", "all", null, undefined]) assert.equal(isLoop(bad), false, String(bad));
});

test("자동재생은 장르면 켜짐, off 나 빈 값이면 꺼짐(off 를 참거짓으로 보면 켜진 것이 되어 함수로만 판단한다)", () => {
  assert.equal(autoplayGenre("kpop"), "kpop");
  for (const off of [AUTOPLAY_OFF, "", null, undefined]) assert.equal(autoplayGenre(off), null, String(off));
});
