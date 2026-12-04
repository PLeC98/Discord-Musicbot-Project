// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/ui/card-render/fit-text.ts: 칸 폭에 맞춰 뒤를 자르고 말줄임표를 붙인다. 글자를 하나씩 빼던 결과와 같고, 긴 글도 몇 번만 잰다

import { test } from "node:test";
import assert from "node:assert/strict";
import { ellipsized, longestFitting } from "../../src/ui/card-render/fit-text.ts";

// 글자 수를 폭으로 치는 가짜 폭 재기(넓은 글자는 2)
const widthOf = (s: string) => [...s].reduce((sum, c) => sum + (/[\u3000-\u9fff\uac00-\ud7af]/.test(c) ? 2 : 1), 0);

// 글자를 하나씩 빼며 자르던 옛 방식
function popping(s: string, maxWidth: number, measure: (t: string) => number) {
  if (measure(s) <= maxWidth) return s;
  const chars = [...s];
  while (chars.length && measure(`${chars.join("").trimEnd()}…`) > maxWidth) chars.pop();
  return chars.length ? `${chars.join("").trimEnd()}…` : "";
}

test("들어가면 그대로, 넘으면 뒤를 자르고 끝 공백을 떼어 말줄임표", () => {
  assert.equal(ellipsized("짧은", 10, widthOf), "짧은");
  assert.equal(ellipsized("abc def ghi", 5, widthOf), "abc…");
  assert.equal(ellipsized("가나다라마", 5, widthOf), "가나…");
  assert.equal(ellipsized("가나다", 1, widthOf), "");
});

test("여러 글, 여러 폭에서 글자를 하나씩 빼던 결과와 같다", () => {
  const texts = ["夜明けの歌 星の海 ひかり", "abc   def   ghi   jkl", "👨‍👩‍👧‍👦 가족 🎵🎵", "e\u0301e\u0301e\u0301 cafe\u0301", "가 나 다 라 마 바 사 아 자 차", "x".repeat(120)];
  for (const s of texts) for (let maxWidth = 0; maxWidth <= widthOf(s) + 2; maxWidth++) assert.equal(ellipsized(s, maxWidth, widthOf), popping(s, maxWidth, widthOf), `${s} @ ${maxWidth}`);
});

test("120자 글을 잘라도 재는 횟수는 글자 수가 아니라 그 로그 정도", () => {
  let count = 0;
  const counting = (s: string) => (count++, widthOf(s));
  ellipsized("가".repeat(120), 30, counting);
  assert.ok(count <= 12, `${count}번`);
});

test("longestFitting: 참인 가장 큰 값, 없으면 0", () => {
  for (let count = 0; count <= 20; count++)
    for (let edge = 0; edge <= count; edge++)
      assert.equal(
        longestFitting(count, (n) => n <= edge),
        edge,
      );
});
