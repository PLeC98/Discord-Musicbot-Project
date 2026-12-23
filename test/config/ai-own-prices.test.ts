// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/config/schema/ai.ts: 모델마다 직접 입력한 가격(prices) 검사

import test from "node:test";
import assert from "node:assert";
import { aiProblems } from "../../src/config/schema/ai.ts";
import { rule } from "../../src/rules/rule-problem.ts";

const check = (prices: unknown) => aiProblems({ enabled: true, provider: "custom", baseUrl: "https://llm.example.com/v1", model: "m", prices });

test("입력, 출력을 모두 입력하면 통과하고 캐시 입력은 비워도 된다", () => {
  for (const ok of [undefined, null, {}, { custom: {} }, { custom: { m: { input: 0.5, output: 1.5 } } }, { custom: { m: { input: 0, output: 0, cached: 0 } } }, { custom: { m: { input: 1, output: 1, cached: null } } }]) assert.deepEqual(check(ok), []);
});

test("한쪽만 입력했거나 0보다 작으면 그 모델의 이름을 알려 주고 막는다", () => {
  for (const bad of [{ input: 1 }, { output: 1 }, { cached: 1 }, { input: -1, output: 1 }, { input: 1, output: 1, cached: "0.1" }, 3]) assert.deepEqual(check({ custom: { "a/b": bad } }), [rule("ai-price", { model: "a/b" })]);
});

test("프로바이더, 모델로 나뉘지 않으면 막는다", () => {
  for (const bad of ["1", [], { custom: 1 }]) assert.deepEqual(check(bad), [rule("ai-prices-shape")]);
});
