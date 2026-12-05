// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/sources/lookup.ts, src/ui/added-notice.ts: 여러 곡을 담은 출처(재생목록, 앨범, 아티스트)를 구분해 대기열 추가를 안내한다

import { test } from "node:test";
import assert from "node:assert/strict";
import * as lookup from "../../src/sources/lookup.ts";
import * as spotifySource from "../../src/sources/spotify.ts";
import * as youtubeSource from "../../src/sources/youtube/index.ts";
import * as tracks from "../helpers/tracks.ts";
import { addedView } from "../../src/ui/added-notice.ts";
import config from "../../src/config/index.ts";
import { post } from "../../src/ui/frame.ts";
import { textsOf } from "../helpers/cv2.ts";
import { textFor } from "../../src/ui/text/index.ts";
const KO = textFor("ko");
// 추가 안내가 표시한 글자(ui/added-notice)
const addedText = (tracks: Array<{ title?: string | null }>, collection: string | null, insertFirst = false, notice = {}) => textsOf(post(addedView(KO, { tracks, collection, insertFirst, notice })))[0];

const songs = (n: number) => Array.from({ length: n }, (_, i) => tracks.youtube(`v${i}`, { title: `곡${i}` }));

test("스포티파이 링크의 종류가 collection으로 담긴다", async () => {
  const sources = { spotify: { ...spotifySource, getCollection: async () => ({ tracks: songs(3), total: 3, nextOffset: 3 }) } };
  for (const [url, expected] of [
    ["https://open.spotify.com/album/1IugbCvkbYTkcCcD0WbQHe", "album"],
    ["https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M", "playlist"],
    ["https://open.spotify.com/artist/0du5cEVh5yTK9QJze8zA0C", "artist"],
  ]) {
    const r = await lookup.findTracks(url, undefined, undefined, sources);
    assert.equal(r.isPlaylist, true, url);
    assert.equal(r.collection, expected, url);
  }
  const single = await lookup.findTracks("https://open.spotify.com/track/3385Kx5khQ1JpCVFJjKAPa", undefined, undefined, sources);
  assert.equal(single.isPlaylist, false);
  assert.equal(single.collection, null);
});

test("유튜브 재생목록은 playlist", async () => {
  const sources = { youtube: { ...youtubeSource, getPlaylist: async () => ({ tracks: songs(2) }) } };
  const r = await lookup.findTracks("https://www.youtube.com/playlist?list=PL123", undefined, undefined, sources);
  assert.equal(r.collection, "playlist");
});

test("유튜브 재생목록에서 뺀 곡(삭제, 비공개 영상)을 담고, 구간이 모두 빠졌으면 nothing-playable", async () => {
  const some = { youtube: { ...youtubeSource, getPlaylist: async () => ({ tracks: songs(2), skipped: 3 }) } };
  const r = await lookup.findTracks("https://www.youtube.com/playlist?list=PL123", undefined, undefined, some);
  assert.deepEqual([r.success, r.tracks?.length, r.skipped], [true, 2, 3]);

  const none = { youtube: { ...youtubeSource, getPlaylist: async () => ({ tracks: [], skipped: 5 }) } };
  assert.deepEqual(await lookup.findTracks("https://www.youtube.com/playlist?list=PL123", undefined, undefined, none), { success: false, code: "nothing-playable", skipped: 5 });
});

test("안내 문구가 출처 이름을 따른다", () => {
  assert.equal(addedText(songs(11), "album"), "### ✅ 곡을 추가했어요!\n앨범의 11곡을 대기열에 넣었어요.");
  assert.equal(addedText(songs(10), "artist", true), "### ⏫ 곡을 추가했어요!\n아티스트 인기곡의 10곡을 대기열 맨 앞에 넣었어요.");
  assert.equal(addedText(songs(5), "mix"), "### ✅ 곡을 추가했어요!\n재생목록의 5곡을 대기열에 넣었어요.", "종류를 모르면 재생목록");
  assert.match(addedText([{ title: "곡" }], null), /\*\*곡\*\*을 대기열에 넣었어요/, "한 곡이면 제목 안내");
});

test("안내 문구: 받은 것보다 목록이 크면 전체 곡 수를, 자리가 모자라 덜 받았으면 그 사실을 붙인다", () => {
  const label = "playlist";
  assert.equal(addedText(songs(50), label, false, { total: 9946 }), "### ✅ 곡을 추가했어요!\n재생목록 9,946곡 중 50곡을 대기열에 넣었어요.");
  assert.equal(addedText(songs(5), label, false, { queueLimited: true }), "### ⚠️ 일부 곡을 추가했어요!\n재생목록의 5곡을 대기열에 넣었어요.\n**대기열이 가득 찼어요!** 목록의 일부만 넣었어요. (최대 " + config.bot.maxQueueSize + "곡)");
  assert.doesNotMatch(addedText([{ title: "곡" }], null, false, { total: 9946 }), /9,946/, "한 곡 안내에는 붙이지 않는다");
});
