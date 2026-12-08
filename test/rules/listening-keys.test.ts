// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/listening-keys.ts의 albumSegmentKeyOf, src/rules/track-title.ts의 chapterSongOf: 앨범 챕터 제목에서 곡 번호만 떼고, 판정 열쇠는 영상마다 따로다

import { test } from "node:test";
import assert from "node:assert/strict";
import { albumSegmentKeyOf } from "../../src/rules/listening-keys.ts";
import { chapterSongOf } from "../../src/rules/track-title.ts";

test("곡 번호는 구두점이 붙은 것만 뗀다", () => {
  for (const [title, song] of [
    ["01. 새벽", "새벽"],
    ["1) 바람", "바람"],
    ["03 - 편지", "편지"],
    ["7 Rings", "7 Rings"],
    ["1989", "1989"],
    ["새벽", "새벽"],
  ])
    assert.equal(chapterSongOf(title as string), song, title);
});

test("같은 곡 이름도 영상이 다르면 열쇠가 다르고, 번호와 대소문자는 열쇠에 남지 않는다", () => {
  assert.equal(albumSegmentKeyOf("yt:a", "01. Intro"), albumSegmentKeyOf("yt:a", "intro"));
  assert.notEqual(albumSegmentKeyOf("yt:a", "Intro"), albumSegmentKeyOf("yt:b", "Intro"));
});
