// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// dashboard/src/utils/model-name.ts: AI 모델 이름 앞의 서비스 이름은 떼고 모델 ID에 있는 이름은 둔다

import { test } from "node:test";
import assert from "node:assert/strict";
import { shortModelName } from "../../../dashboard/src/utils/model-name.ts";

test("앞에 붙은 서비스 이름과 구분 기호를 뗀다", () => {
  assert.equal(shortModelName("OpenAI GPT-4", "gpt-4"), "GPT-4");
  assert.equal(shortModelName("Vertex AI - Gemini 3 Flash", "gemini-3-flash-preview"), "Gemini 3 Flash");
});

test("서비스 이름이 곧 모델 이름이면(ID에 있으면) 그대로 둔다", () => {
  assert.equal(shortModelName("DeepSeek V4 Flash (Thinking)", "deepseek-v4-flash"), "DeepSeek V4 Flash (Thinking)");
  assert.equal(shortModelName("Claude Fable 5", "anthropic/claude-fable-5"), "Claude Fable 5");
  assert.equal(shortModelName("GPT-6.1 Sol", "openai/gpt-6.1-sol"), "GPT-6.1 Sol");
  assert.equal(shortModelName("Qwen3.7 Max", "qwen3.7-max"), "Qwen3.7 Max");
});

test("ID에 맞는 낱말이 하나도 없으면 이름을 그대로 둔다", () => {
  assert.equal(shortModelName("Special Preview", "x-1"), "Special Preview");
  assert.equal(shortModelName("Solo", "other"), "Solo");
});
