// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/store/ai-keys.ts: AI 키는 비밀 표에 주소와 함께 묶인다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";
import * as aiKeys from "../../src/store/ai-keys.ts";
import * as secrets from "../../src/store/secrets.ts";

const store = openTempStore("ai-keys-");
secrets._useKey(Buffer.alloc(32, 7).toString("base64"));
after(() => {
  secrets._useKey();
  store.close();
});

test("묶인 주소로만 나온다. 상태는 none, ok, moved", () => {
  assert.equal(aiKeys.stateOf("openai", "https://api.openai.com/v1"), "none");
  aiKeys.put("openai", "sk-openai-0123456789", "https://api.openai.com/v1");
  assert.equal(aiKeys.read("openai", "https://api.openai.com/v1"), "sk-openai-0123456789");
  assert.equal(aiKeys.read("openai", "https://evil.example/v1"), "");
  assert.equal(aiKeys.stateOf("openai", "https://evil.example/v1"), "moved");
  assert.deepEqual(aiKeys.allValues(["openai", "groq"]), ["sk-openai-0123456789"]);
  aiKeys.remove("openai");
  assert.equal(aiKeys.stateOf("openai", "https://api.openai.com/v1"), "none");
});
