// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src 전체: 외부 호출에 마감이 붙어 있는지 호출부 단위로 확인한다.
// 값 자체(10초 등)가 아니라 "마감 없는 호출이 새로 들어오는 것"을 막는 게 목적이다.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";

const read = (rel: string) => fs.readFileSync(path.join(import.meta.dirname, "..", rel), "utf8");

// src에서 `name(...)` 호출을 괄호 균형으로 잘라낸다 (인자가 여러 줄이어도 통째로 잡기 위해).
function callSites(src: string, name: string) {
  const out: string[] = [];
  const re = new RegExp(`\\b${name.replace(".", "\\.")}\\(`, "g");
  let m;
  while ((m = re.exec(src))) {
    let depth = 0;
    let i = m.index + m[0].length - 1;
    for (; i < src.length; i++) {
      if (src[i] === "(") depth++;
      else if (src[i] === ")" && --depth === 0) break;
    }
    out.push(src.slice(m.index, i + 1));
  }
  return out;
}

test("Spotify의 모든 요청에 중단 신호가 붙어 있다", () => {
  const src = read("src/sources/spotify.ts");
  // 요청은 모두 바깥 경계(send)로 나간다. fetch를 바로 호출하면 테스트가 넘긴 가짜도 마감 검사도 비껴간다
  assert.deepEqual(callSites(src, "fetch"), [], "fetch를 바로 호출하는 곳");
  const calls = callSites(src, "send");
  assert.ok(calls.length >= 8, `호출부를 찾지 못했다 (${calls.length}개)`);
  for (const call of calls) {
    assert.match(call, /signal: AbortSignal\.timeout\(/, `마감 없는 요청: ${call.slice(0, 70)}`);
  }
});

test("디스코드 REST(OAuth 콜백, 초대 화면)의 모든 요청에 중단 신호가 붙어 있다", () => {
  const src = read("src/dashboard/discord-api.ts");
  const calls = callSites(src, "fetch");
  assert.ok(calls.length >= 1, "호출부를 찾지 못했다");
  for (const call of calls) assert.match(call, /signal: AbortSignal\.timeout\(/, `마감 없는 요청: ${call.slice(0, 70)}`);
});

test("앱 이모지 맞추기의 CDN 요청에 중단 신호가 붙어 있다", () => {
  const src = read("src/app/app-emojis.ts");
  const calls = callSites(src, "cdn.fetch");
  assert.ok(calls.length >= 1, "호출부를 찾지 못했다");
  for (const call of calls) assert.match(call, /signal: AbortSignal\.timeout\(/, `마감 없는 요청: ${call.slice(0, 70)}`);
});

test("유튜브 글자 검색의 요청(youtubei.js에 넘기는 전송)에 중단 신호가 붙어 있다", () => {
  const src = read("src/sources/youtube/text-search.ts");
  const calls = callSites(src, "http.fetch");
  assert.equal(calls.length, 1, "요청은 전송 하나로만 나간다");
  assert.match(calls[0], /signal: AbortSignal\.timeout\(/);
  assert.match(src, /Innertube\.create\(\{[^}]*fetch: send/, "youtubei.js가 그 전송을 쓴다");
});
