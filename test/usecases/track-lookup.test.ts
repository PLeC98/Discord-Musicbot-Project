// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/track-lookup.ts와 src/usecases/track-info.ts: 기다리는 조회를 실행하고 결과로 다시 판정한다(속도 제한이나 과부하, 실패, 정리 포함). 네트워크는 가짜, 이름은 지어낸 것

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("track-lookup-");
const listening = await import("../../src/store/listening.ts");
const { trackInfoOf } = await import("../../src/store/track-info.ts");
const { listeningDb } = await import("../../src/store/listening-db.ts");
const { purgeStep } = await import("../../src/store/listening-guilds.ts");
const trackInfo = await import("../../src/usecases/track-info.ts");
const lookups = await import("../../src/usecases/track-lookup.ts");
const musicbrainz = await import("../../src/sources/track-info/musicbrainz.ts");
const itunes = await import("../../src/sources/track-info/itunes.ts");
const vocadb = await import("../../src/sources/track-info/vocadb.ts");

const asked: string[] = [];
let answer: (url: string) => Response = () => new Response("{}", { status: 500 });
const fake = (async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  asked.push(url);
  return answer(url);
}) as typeof fetch;
for (const m of [musicbrainz, itunes, vocadb]) m.useFetch(fake);
lookups._pace({ musicbrainz: { gapMs: 0, busyMs: 5, failMs: 20 }, itunes: { gapMs: 0, busyMs: 5, failMs: 20 }, vocadb: { gapMs: 0, busyMs: 5, failMs: 20 } });
after(() => {
  for (const m of [musicbrainz, itunes, vocadb]) m.useFetch(null);
  store.close();
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const credit = [{ name: "가수 A", joinphrase: "", artist: { id: "a1", name: "가수 A", "sort-name": "A" } }];
// 실제 서버처럼: ISRC, 녹음, 가수
const server = (url: string) => {
  if (url.includes("/isrc/")) return json({ recordings: [{ id: "r1", title: "꽃잎 (Petal)", length: 200_000, "first-release-date": "2016-04-01", "artist-credit": credit }] });
  if (url.includes("/recording/r1")) return json({ id: "r1", title: "꽃잎 (Petal)", length: 200_000, "artist-credit": credit, genres: [{ name: "korean ballad", count: 2 }] });
  if (url.includes("/artist/a1")) return json({ id: "a1", name: "가수 A", "sort-name": "A", aliases: [{ name: "Singer A", locale: "en", primary: true, type: "Artist name" }], genres: [{ name: "k-pop", count: 1 }] });
  return json({}, 404);
};

const AT = 3_600_000;
// 직접 링크의 파일 태그(가수, 곡 제목, ISRC). 출처가 준 이름이라 확인된 곡이다
listening.putAudioMeta({ key: "dl:petal", platform: "direct", title: "petal.mp3", uploader: null, uploaderId: null, thumbnail: null, lengthMs: 200_000, kind: "file", seenAt: AT }, { v: 1, title: "꽃잎", artist: "가수 A", album: null, year: 2018, genre: null, isrc: "KRXX01600001" }, "file-tags", AT);

async function settled() {
  for (let i = 0; i < 600 && !(trackInfo._idle() && lookups._idle()); i++) await wait(5);
  assert.ok(trackInfo._idle() && lookups._idle(), "판정과 조회가 끝나지 않았다");
}

async function running(body: () => Promise<void>) {
  const stopInfo = trackInfo.watchTrackInfo();
  const stopLookups = lookups.watchTrackLookups(trackInfo.judgeAgain);
  try {
    await body();
  } finally {
    stopLookups();
    stopInfo();
  }
}

const rows = (sql: string) => listeningDb.get().prepare(sql).all();

test("ISRC로 녹음을 정하고 녹음과 가수를 조회해 장르, 발매 연도, 이름 짝을 붙인다. 속도 제한 응답을 한 번 받아도 재시도한다", async () => {
  let busyOnce = true;
  answer = (url) => {
    if (url.includes("/artist/a1") && busyOnce) {
      busyOnce = false;
      return json({ error: "busy" }, 503);
    }
    return server(url);
  };
  await running(settled);
  const info = trackInfoOf("dl:petal");
  assert.deepEqual(info?.genres, [{ name: "korean ballad", count: 2, source: "musicbrainz" }]);
  assert.equal(info?.releaseYear, 2016, "파일 태그의 2018보다 이른 첫 발매일");
  assert.deepEqual(
    info?.links.filter((l) => l.source === "musicbrainz").map((l) => [l.kind, l.bName ?? l.b]),
    [
      ["artist", "singera"],
      ["song", "꽃잎 (Petal)"],
    ],
  );
  assert.equal(asked.filter((u) => u.includes("/artist/a1")).length, 2, "속도 제한 응답을 받은 요청을 한 번 더");
  assert.deepEqual(
    (rows("SELECT key, status FROM lookups ORDER BY key") as Array<{ key: string; status: string }>).map((r) => `${r.key} ${r.status}`),
    ["mb:artist:a1 found", "mb:isrc:KRXX01600001 found", "mb:recording:r1 found"],
  );
  assert.equal(rows("SELECT * FROM track_lookups WHERE target = 'dl:petal'").length, 3);
});

test("이미 결과가 있는 조회는 다시 판정해도 조회하지 않는다", async () => {
  asked.length = 0;
  listeningDb.get().prepare("UPDATE track_info SET rule_version = 0").run();
  await running(settled);
  assert.deepEqual(asked, []);
  assert.equal(trackInfoOf("dl:petal")?.releaseYear, 2016);
});

test("연결이 실패하면 조회를 버리지 않고 큐에 두었다가 재시도한다", async () => {
  listening.putAudioMeta({ key: "dl:wind", platform: "direct", title: "wind.mp3", uploader: null, uploaderId: null, thumbnail: null, lengthMs: 180_000, kind: "file", seenAt: AT }, { v: 1, title: "바람", artist: "가수 B", album: null, year: null, genre: null, isrc: null }, "file-tags", AT);
  let down = 1;
  answer = (url) => {
    if (down-- > 0) throw Object.assign(new Error("down"), { cause: { code: "ECONNRESET" } });
    return new URL(url).hostname === "itunes.apple.com" ? json({ results: [] }) : json({ artists: [] });
  };
  await running(settled);
  assert.equal(asked.filter((u) => u.includes("query=artist")).length, 2, "실패한 요청을 쉬었다 한 번 더");
  const found = rows("SELECT key, status, misses, retry_at FROM lookups WHERE key = 'mb:artists:가수 b'") as Array<{ status: string; misses: number; retry_at: number | null }>;
  assert.equal(found[0]?.status, "none");
  assert.equal(found[0]?.misses, 1);
  assert.ok((found[0]?.retry_at ?? 0) > Date.now(), "결과 없음은 하루 뒤에 다시 조회한다");
});

test("하루 상한에 닿은 서비스는 조회하지 않는다", async () => {
  lookups._pace({ vocadb: { dayCap: 0 } });
  asked.length = 0;
  await running(async () => {
    lookups.wantLookups(["vocadb:youtube:vid00000001"], true);
    await wait(50);
  });
  assert.ok(!asked.some((u) => u.includes("vocadb.net")));
  lookups._pace({ vocadb: { dayCap: 300 } });
});

test('커버 "A - B"는 두 쪽 조회 결과가 오면 다시 판정해 곡과 원곡자를 가른다', async () => {
  const title = "하늘빛 - 새벽 노래 (Acoustic Cover)";
  listening.putAudioMeta({ key: "yt:sides", platform: "youtube", title, uploader: "별빛", uploaderId: null, thumbnail: null, lengthMs: 200_000, kind: "track", seenAt: AT }, { v: 3, title, channel: "별빛", channelId: "UC-star", category: "Music", tags: [], descriptionHead: "", credits: [], cards: [], chapters: [] }, "yt-dlp", AT);
  answer = (url) => {
    const q = decodeURIComponent(url);
    if (new URL(url).hostname === "itunes.apple.com") return json({ results: [] });
    if (q.includes('query=artist:"하늘빛"')) return json({ artists: [{ id: "sky", name: "하늘빛", "sort-name": "하늘빛" }] });
    if (q.includes("query=artist:")) return json({ artists: [] });
    if (q.includes('arid:sky AND recording:"새벽 노래"')) return json({ recordings: [{ id: "dawn", title: "새벽 노래", length: 230_000, "artist-credit": [{ name: "하늘빛", joinphrase: "", artist: { id: "sky", name: "하늘빛", "sort-name": "하늘빛" } }] }] });
    if (q.includes("query=")) return json({ recordings: [] });
    return json({}, 404);
  };
  await running(settled);
  const info = trackInfoOf("yt:sides");
  assert.deepEqual([info?.kind, info?.title, info?.original], ["cover", "새벽 노래", "하늘빛"]);
});

test("쓰지 않게 된 조회 결과는 항목과 함께 정리된다", () => {
  // 재생이 없는 항목은 정리가 지운다(캐시 파일도 없다고 본다)
  for (let i = 0; i < 20 && !purgeStep(500, () => false).done; i++);
  assert.equal(rows("SELECT * FROM track_lookups").length, 0);
  assert.equal(rows("SELECT * FROM lookups").length, 0);
});
