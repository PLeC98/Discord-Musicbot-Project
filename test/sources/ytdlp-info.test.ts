// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/sources/ytdlp-info.ts: yt-dlp JSON 경계. 쓰는 필드만 뽑고, 모양이 바뀐 필드만 버린다.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readInfo } from "../../src/sources/ytdlp-info.ts";

test("쓰는 필드만 뽑고 나머지는 버린다", () => {
  const info = readInfo({ id: "abc", title: "곡", duration: 200, webpage_url: "https://www.youtube.com/watch?v=abc", requested_subtitles: {}, _version: { v: 1 } });
  assert.deepEqual(info, { id: "abc", title: "곡", duration: 200, webpage_url: "https://www.youtube.com/watch?v=abc" });
});

test("모양이 바뀐 필드는 그 필드만 버린다. 곡을 통째로 버리지 않는다", () => {
  const info = readInfo({ id: 123, title: "곡", duration: "200", is_live: "no", thumbnails: [{ url: "https://i/1.jpg", width: 10 }] });
  assert.ok(info);
  assert.equal(info.id, 123, "사운드클라우드 id는 숫자다");
  assert.equal(info.title, "곡");
  assert.equal("duration" in info, false);
  assert.equal("is_live" in info, false);
  assert.deepEqual(info.thumbnails, [{ url: "https://i/1.jpg", width: 10 }]);
});

test("null은 null로 남는다(라이브의 길이 등). 객체가 아니면 null", () => {
  assert.equal(readInfo({ duration: null })?.duration, null);
  assert.equal(readInfo(null), null);
  assert.equal(readInfo("문자열"), null);
  assert.equal(readInfo([{ id: "a" }]), null);
});
