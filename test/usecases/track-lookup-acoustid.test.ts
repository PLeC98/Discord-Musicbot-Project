// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/track-lookup.ts의 AcoustID 조회: 지문을 만들어 조회하고, 키 거절, 캐시 파일 없음, 끔을 다룬다. 네트워크와 ffmpeg는 가짜, 이름은 지어낸 것

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("track-lookup-acoustid-");
const config = (await import("../../src/config/index.ts")).default;
const listening = await import("../../src/store/listening.ts");
const audioCache = await import("../../src/store/audio-cache.ts");
const { trackInfoOf } = await import("../../src/store/track-info.ts");
const { lookupReader } = await import("../../src/store/track-lookups.ts");
const { listeningDb } = await import("../../src/store/listening-db.ts");
const trackInfo = await import("../../src/usecases/track-info.ts");
const lookups = await import("../../src/usecases/track-lookup.ts");
const musicbrainz = await import("../../src/sources/track-info/musicbrainz.ts");
const itunes = await import("../../src/sources/track-info/itunes.ts");
const vocadb = await import("../../src/sources/track-info/vocadb.ts");
const acoustid = await import("../../src/sources/track-info/acoustid.ts");
const secrets = await import("../../src/store/secrets.ts");
const serviceKeys = await import("../../src/store/service-keys.ts");
type Run = import("../../src/media/fingerprint.ts").Run;

const asked: string[] = [];
let answer: (url: string) => Response = () => new Response("{}", { status: 500 });
const fake = (async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  asked.push(url);
  return answer(url);
}) as typeof fetch;
const sources = [musicbrainz, itunes, vocadb, acoustid];
for (const m of sources) m.useFetch(fake);
acoustid._useAppKey("app-key");
lookups._pace({ musicbrainz: { gapMs: 0, busyMs: 5, failMs: 20 }, itunes: { gapMs: 0, busyMs: 5, failMs: 20 }, vocadb: { gapMs: 0, busyMs: 5, failMs: 20 }, acoustid: { gapMs: 0, busyMs: 5, failMs: 20 } });
after(() => {
  for (const m of sources) m.useFetch(null);
  acoustid._useAppKey(null);
  config.listening.acoustidUserKey = null;
  store.close();
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const credit = [{ name: "가수 A", joinphrase: "", artist: { id: "a1", name: "가수 A", "sort-name": "A" } }];
const HEARD = { status: "ok", results: [{ id: "t1", score: 0.93, recordings: [{ id: "r1", title: "꽃잎", duration: 200, artists: [{ id: "a1", name: "가수 A" }], sources: 4 }] }] };
let acoustidAnswer = () => json(HEARD);
const server = (url: string) => {
  if (url.includes("api.acoustid.org")) return acoustidAnswer();
  if (url.includes("/recording/r1")) return json({ id: "r1", title: "꽃잎", length: 200_000, "first-release-date": "2016-04-01", "artist-credit": credit, genres: [{ name: "korean ballad", count: 2 }] });
  if (url.includes("/artist/a1")) return json({ id: "a1", name: "가수 A", "sort-name": "A", aliases: [], genres: [{ name: "k-pop", count: 1 }] });
  // 이름 찾기와 iTunes는 찾은 것이 없다
  if (url.includes("/ws/2/artist?")) return json({ artists: [] });
  if (new URL(url).hostname === "itunes.apple.com") return json({ resultCount: 0, results: [] });
  return json({}, 404);
};
answer = server;

// 가짜 ffmpeg: 지문을 낸다(dl:broken의 파일은 실패한다). 받은 인자를 남긴다
const runs: string[][] = [];
const fingerprint: Run = async (args) => {
  runs.push(args);
  const code = args.includes(audioCache.getFilePath("dl:broken")) ? 1 : 0;
  const stdout = code ? "" : "AQADtest\n";
  return { code, signal: null, stdout, output: Buffer.from(stdout), stderr: "", aborted: false, timedOut: false };
};
// 그 항목의 캐시 파일로 지문을 만든 횟수
const madeFor = (key: string) => runs.filter((args) => args.includes(audioCache.getFilePath(key))).length;

const AT = 3_600_000;
// 파일 태그로 가수와 곡 제목이 확인된 직접 링크(ISRC 없음)
const song = (key: string) => listening.putAudioMeta({ key, platform: "direct", title: `${key}.mp3`, uploader: null, uploaderId: null, thumbnail: null, lengthMs: 200_000, kind: "file", seenAt: AT }, { v: 1, title: "꽃잎", artist: "가수 A", album: null, year: null, genre: null, isrc: null }, "file-tags", AT);
// 다운로드를 마친 캐시 파일
function cache(key: string) {
  const file = audioCache.getFilePath(key);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "opus");
  audioCache.recordDownloadStart(key, { title: key, duration: 200 });
  audioCache.recordDownloadComplete(key, file, 4, { title: key }, { durationSec: 200 });
}

async function settled() {
  for (let i = 0; i < 600 && !(trackInfo._idle() && lookups._idle()); i++) await wait(5);
  assert.ok(trackInfo._idle() && lookups._idle(), "판정과 조회가 끝나지 않았다");
}

async function running(body: () => Promise<void>) {
  const stopInfo = trackInfo.watchTrackInfo();
  const stopLookups = lookups.watchTrackLookups(trackInfo.judgeAgain, { chromaprint: true, fingerprint });
  try {
    await body();
  } finally {
    stopLookups();
    stopInfo();
  }
}

const usesKey = (target: string, key: string) => !!listeningDb.get().prepare("SELECT 1 FROM track_lookups WHERE target = ? AND key = ?").get(target, key);
const searched = () => asked.some((url) => url.includes("/ws/2/artist?"));
const heardAsked = () => asked.filter((url) => url.includes("api.acoustid.org")).length;

test("캐시 파일로 지문을 만들어 조회하고, 응답의 녹음으로 MusicBrainz 녹음과 가수를 조회해 장르와 발매 연도를 붙인다. 이름 찾기는 조회하지 않는다", async () => {
  config.listening.acoustidUserKey = "user-key";
  song("dl:heard");
  cache("dl:heard");
  asked.length = 0;
  runs.length = 0;
  await running(settled);
  const info = trackInfoOf("dl:heard");
  assert.deepEqual(info?.genres, [{ name: "korean ballad", count: 2, source: "musicbrainz" }]);
  assert.equal(info?.releaseYear, 2016);
  assert.equal(heardAsked(), 1);
  assert.ok(!searched(), "이름 찾기를 조회하지 않는다");
  assert.equal(runs.length, 1);
  const args = runs[0] ?? [];
  assert.deepEqual(
    [args.slice(args.indexOf("-t"), args.indexOf("-t") + 2), args.slice(args.indexOf("-f"), args.indexOf("-f") + 2)],
    [
      ["-t", "120"],
      ["-f", "chromaprint"],
    ],
  );
});

test("user key가 거절되면 그 키로는 조회하지 않고, 기다리던 항목은 이름 찾기로 간다", async () => {
  config.listening.acoustidUserKey = "bad-key";
  acoustidAnswer = () => json({ status: "error", error: { code: 6, message: "invalid user API key" } }, 400);
  song("dl:rejected");
  cache("dl:rejected");
  asked.length = 0;
  try {
    await running(async () => {
      await settled();
      assert.equal(lookups.acoustidBlock(), "rejected");
    });
  } finally {
    acoustidAnswer = () => json(HEARD);
  }
  assert.equal(heardAsked(), 1, "거절된 뒤로는 조회하지 않는다");
  assert.ok(searched(), "이름 찾기로 간다");
});

test("캐시 파일이 없으면 조회할 수 없었다고 쓰고(이름 찾기로 간다), 나중에 캐시되면 다시 조회한다", async () => {
  config.listening.acoustidUserKey = "user-key";
  song("dl:late");
  asked.length = 0;
  await running(async () => {
    await settled();
    assert.deepEqual(lookupReader()("acoustid:dl:late")?.value, { unavailable: true });
    assert.equal(madeFor("dl:late"), 0);
    // 이름 찾기로 간다(같은 가수의 찾기 결과는 앞 테스트에서 받아 두었다)
    assert.ok(usesKey("dl:late", "mb:artists:가수 a"));
    cache("dl:late");
    await settled();
    assert.equal(madeFor("dl:late"), 1);
    assert.equal(lookupReader()("acoustid:dl:late")?.status, "found");
  });
});

test("user key가 없으면 지문도 AcoustID 요청도 없다", async () => {
  config.listening.acoustidUserKey = null;
  song("dl:off");
  cache("dl:off");
  asked.length = 0;
  runs.length = 0;
  await running(settled);
  assert.deepEqual([heardAsked(), runs.length, lookups.acoustidBlock()], [0, 0, "no-key"]);
  assert.equal(lookupReader()("acoustid:dl:off"), null);
});

test("연결하면 AcoustID 키를 아직 쓰지 않은 항목을 훑어 조회한다", async () => {
  config.listening.acoustidUserKey = null;
  secrets._useKey(Buffer.alloc(32, 7).toString("base64"));
  runs.length = 0;
  await running(async () => {
    await settled();
    assert.equal(madeFor("dl:off"), 0);
    serviceKeys.save("acoustid", { userKey: "user-key" });
    await settled();
    assert.equal(madeFor("dl:off"), 1);
    assert.equal(lookupReader()("acoustid:dl:off")?.status, "found");
    serviceKeys.remove("acoustid");
  });
});

test("ISRC로 녹음을 정한 곡은 지문을 만들지 않고 재기동해도 다시 판정하지 않는다. ISRC로 못 찾은 곡은 AcoustID로 조회한다", async () => {
  config.listening.acoustidUserKey = "user-key";
  const tagged = (key: string, isrc: string) => listening.putAudioMeta({ key, platform: "direct", title: `${key}.mp3`, uploader: null, uploaderId: null, thumbnail: null, lengthMs: 200_000, kind: "file", seenAt: AT }, { v: 1, title: "꽃잎", artist: "가수 A", album: null, year: null, genre: null, isrc }, "file-tags", AT);
  tagged("dl:isrc", "KRXX01234567");
  tagged("dl:isrc-miss", "KRXX07654321");
  cache("dl:isrc");
  cache("dl:isrc-miss");
  answer = (url) => {
    if (url.includes("isrc/KRXX01234567")) return json({ recordings: [{ id: "r1", title: "꽃잎", length: 200_000, "first-release-date": "2016-04-01", "artist-credit": credit }] });
    if (url.includes("isrc/")) return json({ recordings: [] });
    return server(url);
  };
  runs.length = 0;
  try {
    await running(settled);
    assert.equal(madeFor("dl:isrc"), 0, "ISRC로 정했으면 지문을 만들지 않는다");
    assert.equal(madeFor("dl:isrc-miss"), 1, "ISRC로 못 찾으면 AcoustID로 조회한다");
    assert.equal(trackInfoOf("dl:isrc")?.releaseYear, 2016);
    const judgedAt = () => listeningDb.get().prepare("SELECT judged_at FROM track_info WHERE target = ?").pluck().get("dl:isrc");
    const before = judgedAt();
    await wait(5);
    await running(settled);
    assert.equal(judgedAt(), before, "재기동해도 AcoustID 훑기가 판정 대상에 다시 넣지 않는다");
  } finally {
    answer = server;
  }
});

test("한 항목의 지문을 만드는 ffmpeg가 세 번 이어서 실패하면 그 항목은 결과 없음으로 쓰고 다른 항목은 이어서 조회한다", async () => {
  config.listening.acoustidUserKey = "user-key";
  song("dl:broken");
  cache("dl:broken");
  song("dl:after");
  cache("dl:after");
  runs.length = 0;
  await running(settled);
  assert.equal(madeFor("dl:broken"), 3);
  assert.equal(lookupReader()("acoustid:dl:broken")?.status, "none");
  assert.equal(lookupReader()("acoustid:dl:after")?.status, "found");
});

test("이름을 못 읽은 영상도 AcoustID 응답의 녹음으로 확인되고(근거 acoustid), 이어서 그 녹음의 장르가 붙는다", async () => {
  config.listening.acoustidUserKey = "user-key";
  listening.putAudioMeta({ key: "yt:heardvid", platform: "youtube", title: "재업로드", uploader: "아무 채널", uploaderId: "UCx", thumbnail: null, lengthMs: 200_000, kind: "track", seenAt: AT }, { v: 1, title: "재업로드", channel: "아무 채널", channelId: "UCx", tags: [], descriptionHead: "", credits: [], cards: [], category: "Music" }, "yt-dlp", AT);
  cache("yt:heardvid");
  await running(settled);
  const info = trackInfoOf("yt:heardvid");
  assert.deepEqual([info?.artists, info?.title, info?.evidence, info?.evidenceSource], [["가수 A"], "꽃잎", "confirmed", "acoustid"]);
  assert.deepEqual(info?.genres, [{ name: "korean ballad", count: 2, source: "musicbrainz" }]);
});
