// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/stats-query.ts의 beforeOf, cursorText: 청취 기록 더 보기의 자리를 주소에 싣고 읽는다. 틀린 값은 처음부터

import { test } from "node:test";
import assert from "node:assert/strict";
import { beforeOf, cursorText } from "../../src/dashboard/stats-query.ts";

test("응답의 next가 다음 요청의 before로 그대로 돌아온다", () => {
  const cursor = { at: 1_764_000_000_000, id: "3bc42332-6f1e-4b8e-9a51-0c2d1f7e8a90" };
  assert.equal(cursorText(cursor), "1764000000000.3bc42332-6f1e-4b8e-9a51-0c2d1f7e8a90");
  assert.deepEqual(beforeOf(cursorText(cursor)), cursor);
  assert.equal(cursorText(null), null);
});

test("틀린 before는 null(처음부터)", () => {
  for (const bad of [undefined, "", "123", "abc.def", "1.", ".id", "1.a b", "1.a;drop", `1.${"x".repeat(65)}`, "1234567890123456.id", ["1.a"], 5]) assert.equal(beforeOf(bad), null, String(bad));
});
