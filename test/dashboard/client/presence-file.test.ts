// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// dashboard/src/utils/presence-file.ts: 상태 문구 전체 내보내기, 불러오기. 파일 형식, 다른 파일 거부, 모양이 틀린 값

import { test } from "node:test";
import assert from "node:assert/strict";
import { statusFile, parseStatusFile } from "../../../dashboard/src/utils/presence-file.ts";
import { toMessages, toSpecial, fromMessages, fromSpecial } from "../../../dashboard/src/utils/presence-rows.ts";

test("내보낸 파일을 그대로 불러오면 같은 내용이 된다", () => {
  const set = { interval: 30, messages: ["🎵 /play", { text: "놀아요", type: "Playing" as const }], special: { 심야: { time: "22:00 ~ 06:00", messages: ["밤"] }, 새해: { date: "01-01 ~ 01-02", messages: ["새해"] } } };
  const { name, body } = statusFile(set);
  assert.equal(name, "status.json");
  const got = parseStatusFile(body);
  assert.ok(got);
  assert.equal(got.interval, 30);
  assert.deepEqual(fromMessages(toMessages(got.messages)), set.messages);
  assert.deepEqual(fromSpecial(toSpecial(got.special)), set.special);
});

test("상태 문구 파일이 아니면 null. 문구가 없는 것은 된다", () => {
  for (const text of ["not json", "null", "[]", '{"messages":[]}', '{"musicbotStatus":2,"messages":[]}', '{"musicbotStatus":1}', '{"musicbotGenres":1,"genres":{}}']) assert.equal(parseStatusFile(text), null, text);
  assert.deepEqual(parseStatusFile('{"musicbotStatus":1,"messages":[]}'), { interval: null, messages: [], special: {} });
});

test("모양이 틀린 값은 빈 값으로 둔다(편집기가 문제로 보여 준다)", () => {
  const got = parseStatusFile(JSON.stringify({ musicbotStatus: 1, interval: "x", messages: [3, { text: 5, type: 1 }], special: { a: 1, b: { date: 7, messages: "x" } } }));
  assert.deepEqual(got, { interval: null, messages: ["", { text: "", type: "" }], special: { b: { date: "", lunar: "", time: "", messages: [] } } });
});
