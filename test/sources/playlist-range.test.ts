// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/sources/lookup.ts, spotify.ts, youtube: 여러 곡 출처는 필요한 구간만 받는다. 스포티파이 재생목록, 앨범, 인기곡, 유튜브 재생목록, 해석기 전달.
// 다 받은 뒤 대기열에서 자르지 않는다(1만 곡 재생목록이면 1분 넘게 걸린다).

import { withConfig } from "../helpers/config.ts";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { YtDlpFlags } from "../../src/sources/ytdlp-spawn.ts";
import type { Range } from "../../src/sources/lookup.ts";
import * as tracks from "../helpers/tracks.ts";

// yt-dlp 실행 함수 가짜. getPlaylist에 넘긴다
const ytCalls: Array<{ url: string; options: YtDlpFlags }> = [];
let ytInfo: unknown = null;
const exec = async (url: string, options: YtDlpFlags = {}) => {
  ytCalls.push({ url, options });
  return ytInfo;
};

const spotifySource = await import("../../src/sources/spotify.ts");
const youtubeSource = await import("../../src/sources/youtube/index.ts");
// 링크 데이터는 빈 임시 DB에서 읽는다(확인된 제목 없음)
const store = (await import("../helpers/temp-store.ts")).openTempStore("playlist-range-");
after(() => store.close());
const lookup = await import("../../src/sources/lookup.ts");

const { graphql, official } = spotifySource._internals;

// ── 스포티파이 재생목록 (익명 GraphQL) ──

function fakePlaylist(total: number, unavailable = new Set<number>()) {
  const calls: Array<[number, number]> = [];
  const query = async (_op: string, _hash: string, variables: Record<string, unknown>) => {
    const { offset, limit } = variables as { offset: number; limit: number };
    calls.push([offset, limit]);
    const items = [];
    for (let i = offset; i < Math.min(total, offset + limit); i++) {
      const data = unavailable.has(i) ? { __typename: "NotFound" } : { name: `곡${i}`, uri: `spotify:track:t${i}`, artists: { items: [] }, trackDuration: { totalMilliseconds: 1000 } };
      items.push({ itemV2: { __typename: "TrackResponseWrapper", data } });
    }
    return { playlistV2: { __typename: "Playlist", content: { totalCount: total, items } } };
  };
  return { calls, query };
}

async function playlist(total: number, range: Range, unavailable?: Set<number>) {
  const fake = fakePlaylist(total, unavailable);
  return { ...(await graphql.playlist("P", range, { query: fake.query })), calls: fake.calls };
}

test("스포티파이 재생목록: 요청한 만큼만 페이지를 나눠 받고 총 곡 수를 돌려준다", async () => {
  const r = await playlist(1000, { offset: 0, limit: 150 });
  assert.deepEqual(r.calls, [
    [0, 100],
    [100, 50],
  ]);
  assert.equal(r.tracks.length, 150);
  assert.equal(r.total, 1000);
  assert.equal(r.nextOffset, 150);
});

test("스포티파이 재생목록: 중간 구간은 요청 한 번이다", async () => {
  const r = await playlist(9946, { offset: 5000, limit: 50 });
  assert.deepEqual(r.calls, [[5000, 50]]);
  assert.equal(r.tracks[0].title, "곡5000");
});

test("스포티파이 재생목록: 재생할 수 없는 곡은 건너뛰어 채우고, 다음 위치는 원본 기준이다", async () => {
  const r = await playlist(1000, { offset: 0, limit: 100 }, new Set([3, 4, 5]));
  assert.deepEqual(r.calls, [
    [0, 100],
    [100, 3],
  ]);
  assert.equal(r.tracks.length, 100);
  assert.equal(r.nextOffset, 103);
});

test("스포티파이 재생목록: 목록 끝에서 멈춘다", async () => {
  const r = await playlist(120, { offset: 0, limit: 500 });
  assert.deepEqual(r.calls, [
    [0, 100],
    [100, 100],
  ]);
  assert.equal(r.tracks.length, 120);
  assert.equal(r.nextOffset, 120);
});

// ── 스포티파이 앨범 (공식 API) ──

function apiItems(from: number, to: number) {
  return Array.from({ length: to - from }, (_, k) => ({ name: `곡${from + k}`, id: `t${from + k}`, artists: [], duration_ms: 1000 }));
}

async function album(range: Range) {
  const pages: Record<string, unknown> = {
    "/albums/A": { name: "앨범", images: [], tracks: { total: 120, items: apiItems(0, 50), next: "/albums/A/tracks?offset=50&limit=50" } },
    "/albums/A/tracks?offset=50&limit=50": { items: apiItems(50, 100), next: "/albums/A/tracks?offset=100&limit=50" },
    "/albums/A/tracks?offset=100&limit=50": { items: apiItems(100, 120), next: null },
  };
  const gets: string[] = [];
  const get = async (p: string) => {
    gets.push(p);
    return pages[p];
  };
  return { ...(await official.album("A", range, { get })), gets };
}

test("스포티파이 앨범: 앞부분은 앨범 응답에 딸린 곡부터, 모자라면 다음 페이지", async () => {
  const r = await album({ offset: 0, limit: 60 });
  assert.deepEqual(r.gets, ["/albums/A", "/albums/A/tracks?offset=50&limit=50"]);
  assert.equal(r.tracks.length, 60);
  assert.equal(r.tracks[0].album, "앨범");
  assert.equal(r.total, 120);
  assert.equal(r.nextOffset, 60);
});

test("스포티파이 앨범: 중간부터는 그 위치의 곡 페이지를 바로 받는다", async () => {
  const r = await album({ offset: 100, limit: 50 });
  assert.deepEqual(r.gets, ["/albums/A", "/albums/A/tracks?offset=100&limit=50"]);
  assert.equal(r.tracks[0].title, "곡100");
  assert.equal(r.nextOffset, 120);
});

test("스포티파이 인기곡: 통째로 받은 뒤 구간을 자른다", async () => {
  // 가수는 키가 있어도 익명 경로로만 받는다(공식 API 를 부르면 실패)
  const items = Array.from({ length: 10 }, (_, i) => ({ track: { uri: `spotify:track:t${i}`, name: `곡${i}`, artists: { items: [{ profile: { name: "가수" } }] }, duration: { totalMilliseconds: 90_000 } } }));
  const over = {
    get: async () => assert.fail("공식 API 를 불렀다"),
    query: async () => ({ artistUnion: { discography: { topTracks: { items } } } }),
  };
  const r = await withConfig({ spotify: { clientId: "cid", clientSecret: "cs" } }, () => spotifySource.getCollection("https://open.spotify.com/artist/X", { offset: 2, limit: 3 }, over));
  assert.deepEqual(
    r.tracks.map((t) => t.title),
    ["곡2", "곡3", "곡4"],
  );
  assert.equal(r.total, 10);
  assert.equal(r.nextOffset, 5);
});

// ── 유튜브 재생목록 ──

test("유튜브 재생목록: 구간만 요청하고, 총 곡 수와 원본 기준 다음 위치를 돌려준다", async () => {
  ytInfo = { title: "목록", playlist_count: 98, entries: [{ id: "a", title: "A" }, { id: "b", title: "B" }, null] };
  const r = await youtubeSource.getPlaylist("https://www.youtube.com/playlist?list=PLx", { offset: 50, limit: 3, exec });
  assert.ok(r);
  assert.equal(ytCalls.at(-1)?.options.playlistItems, "51:53");
  assert.equal(r.tracks.length, 2);
  assert.equal(r.total, 98);
  assert.equal(r.nextOffset, 53, "빈 항목도 원본 자리를 차지한다");

  ytInfo = { title: "Mix", entries: [{ id: "a", title: "A" }] };
  const mix = await youtubeSource.getPlaylist("https://www.youtube.com/watch?v=a&list=RDa", { exec });
  assert.ok(mix);
  assert.equal(ytCalls.at(-1)?.options.playlistItems, "1:50", "구간을 안 주면 한 번에 넣는 배치만큼");
  assert.equal(mix.total, null, "믹스는 끝이 없어 총 곡 수가 없다");
});

test("유튜브 재생목록: 목록, 곡에 제목이 없으면 표시 문구로 채우지 않고 비워 둔다(null)", async () => {
  ytInfo = {
    entries: [
      { id: "a", channel: "C" },
      { id: "b", title: "B" },
    ],
  };
  const r = await youtubeSource.getPlaylist("https://www.youtube.com/playlist?list=PLy", { exec });
  assert.ok(r);
  assert.equal(r.title, null);
  assert.deepEqual(
    r.tracks.map((t) => t.title),
    [null, "B"],
  );
});

test("유튜브 재생목록: 삭제, 비공개 영상(제목, 채널, 길이가 모두 없음)은 빼고 목록 안 위치를 센다. 길이 없는 라이브는 남긴다", async () => {
  ytInfo = {
    playlist_count: 40,
    entries: [{ id: "a", title: "A", channel: "C", duration: 200 }, { id: "gone" }, { id: "live", title: "라이브", channel: "C" }, { id: "old", title: "[Private video]" }, { id: "untitled", channel: "C", duration: 90 }],
  };
  const r = await youtubeSource.getPlaylist("https://www.youtube.com/playlist?list=PLz", { offset: 10, limit: 5, exec });
  assert.ok(r);
  assert.deepEqual(
    r.tracks.map((t) => t.title),
    ["A", "라이브", null],
  );
  assert.deepEqual([r.skipped, r.skippedAt, r.nextOffset], [2, [11, 13], 15]);

  ytInfo = { entries: [{ id: "gone" }] };
  const none = await youtubeSource.getPlaylist("https://www.youtube.com/playlist?list=PLz", { exec });
  assert.deepEqual([none?.tracks.length, none?.skipped], [0, 1], "모두 뺐어도 null이 아니라 뺀 곡 수를 준다");
});

// ── 해석기 ──

test("해석기는 구간을 어댑터에 넘기고 총 곡 수, 다음 위치를 담는다", async () => {
  const seen: Array<Range | undefined> = [];
  const sources = {
    spotify: {
      ...spotifySource,
      getCollection: async (_url: string, range?: Range) => {
        seen.push(range);
        return { tracks: [tracks.spotify("a")], total: 9946, nextOffset: 1 };
      },
    },
  };
  const r = await lookup.findTracks("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M", "ctx", { limit: 7 }, sources);
  assert.deepEqual(seen[0], { offset: 0, limit: 7 });
  assert.equal(r.total, 9946);
  assert.equal(r.nextOffset, 1);

  const single = await lookup.findTracks("https://open.spotify.com/track/3385Kx5khQ1JpCVFJjKAPa", undefined, undefined, sources);
  assert.equal(single.total, null, "한 곡이면 총 곡 수가 없다");
});
