// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/sources/track-info: 응답을 저장할 형식으로 바꾸고, 결과 없음, 속도 제한이나 과부하, 실패를 구분한다. 네트워크는 가짜
import { test, after } from "node:test";
import assert from "node:assert/strict";
import * as musicbrainz from "../../src/sources/track-info/musicbrainz.ts";
import * as itunes from "../../src/sources/track-info/itunes.ts";
import * as vocadb from "../../src/sources/track-info/vocadb.ts";
import * as acoustid from "../../src/sources/track-info/acoustid.ts";
import config from "../../src/config/index.ts";
import { _reset as resetLinks, linkStatus } from "../../src/infra/link-status.ts";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
let seen: string[] = [];
const serve = (answer: (url: string) => Response) => {
  seen = [];
  const fake = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    seen.push(url);
    return answer(url);
  }) as typeof fetch;
  musicbrainz.useFetch(fake);
  itunes.useFetch(fake);
  vocadb.useFetch(fake);
  acoustid.useFetch(fake);
};
after(() => {
  musicbrainz.useFetch(null);
  itunes.useFetch(null);
  vocadb.useFetch(null);
  acoustid.useFetch(null);
  acoustid._useAppKey(null);
  config.listening.acoustidUserKey = null;
});

test("MusicBrainz: ISRC 조회의 녹음과 가수 표기를 저장할 형식으로 바꾼다", async () => {
  serve(() =>
    json({
      isrc: "JPXX02400001",
      recordings: [{ id: "r1", title: "꽃잎", length: 289506, disambiguation: "", video: false, "first-release-date": "2024-04-12", "artist-credit": [{ name: "가수 A", joinphrase: "", artist: { id: "a1", name: "가수 A", "sort-name": "A, Singer" } }] }],
    }),
  );
  const got = await musicbrainz.byIsrc("JPXX02400001");
  assert.ok(seen[0]?.startsWith("https://musicbrainz.org/ws/2/isrc/JPXX02400001?fmt=json&inc=artist-credits"));
  assert.deepEqual(got, {
    kind: "found",
    value: [{ id: "r1", title: "꽃잎", lengthMs: 289506, disambiguation: "", video: false, firstRelease: "2024-04-12", credits: [{ name: "가수 A", joinphrase: "", artistId: "a1", artistName: "가수 A", artistSortName: "A, Singer" }], score: null, genres: [], isrcs: [], works: [] }],
  });
});

test("MusicBrainz: 가수 조회는 별칭과 장르를, 녹음 조회는 장르, ISRC, 작품을 남긴다", async () => {
  serve((url) =>
    url.includes("/artist/")
      ? json({ id: "a1", name: "가수 A", "sort-name": "A", type: "Person", country: "KR", disambiguation: "", aliases: [{ name: "Singer A", "sort-name": "A, Singer", locale: "en", primary: true, type: "Artist name" }, { name: "검색용" }], genres: [{ name: "k-pop", count: 3 }] })
      : json({
          id: "r1",
          title: "꽃잎",
          length: null,
          "artist-credit": [],
          genres: [{ name: "ballad", count: 1 }],
          isrcs: ["KRXX01"],
          relations: [
            { "target-type": "work", work: { id: "w1", title: "꽃잎", type: "Song" } },
            { "target-type": "url", url: {} },
          ],
        }),
  );
  const artist = await musicbrainz.artist("a1");
  assert.ok(seen[0]?.endsWith("artist/a1?fmt=json&inc=aliases+genres"));
  assert.deepEqual(artist, {
    kind: "found",
    value: {
      id: "a1",
      name: "가수 A",
      sortName: "A",
      type: "Person",
      country: "KR",
      disambiguation: "",
      score: null,
      aliases: [
        { name: "Singer A", sortName: "A, Singer", locale: "en", primary: true, type: "Artist name" },
        { name: "검색용", sortName: null, locale: null, primary: false, type: null },
      ],
      genres: [{ name: "k-pop", count: 3 }],
    },
  });
  const rec = await musicbrainz.recording("r1");
  assert.equal(rec.kind, "found");
  if (rec.kind === "found") assert.deepEqual([rec.value.genres, rec.value.isrcs, rec.value.works], [[{ name: "ballad", count: 1 }], ["KRXX01"], [{ id: "w1", title: "꽃잎", type: "Song" }]]);
});

test("MusicBrainz: 검색 질의는 특수 문자를 이스케이프하고, 결과가 없으면 없음", async () => {
  serve(() => json({ count: 0, recordings: [] }));
  assert.deepEqual(await musicbrainz.findRecordings({ artistId: "a1", title: 'say "hi" (a/b)' }), { kind: "none" });
  assert.equal(decodeURIComponent(new URL(seen[0] ?? "").searchParams.get("query") ?? ""), 'arid:a1 AND recording:"say \\"hi\\" \\(a\\/b\\)"');
  assert.equal(new URL(seen[0] ?? "").searchParams.get("limit"), "100", "날짜 없는 공연 녹음이 앞을 채워도 첫 발매까지 받는다");
  serve(() => json({ artists: [] }));
  await musicbrainz.findArtists("가수 A");
  assert.equal(new URL(seen[0] ?? "").searchParams.get("query"), 'artist:"가수 A" OR alias:"가수 A" OR sortname:"가수 A"');
  assert.equal(new URL(seen[0] ?? "").searchParams.get("limit"), "25", "이름이 그대로 같은 가수가 뒤에 나와도 받는다");
});

test("MusicBrainz: 503은 속도 제한(연결 실패로 남기지 않는다), 404는 결과 없음, 그 밖의 상태와 끊김은 실패", async () => {
  resetLinks();
  serve(() => json({ error: "busy" }, 503, { "retry-after": "2" }));
  assert.deepEqual(await musicbrainz.artist("a1"), { kind: "busy", retryAfterMs: 2000 });
  assert.equal(linkStatus("musicbrainz")?.recent.at(-1)?.ok, true);
  serve(() => json({ error: "Not Found" }, 404));
  assert.deepEqual(await musicbrainz.recording("r1"), { kind: "none" });
  serve(() => json({}, 500));
  assert.deepEqual(await musicbrainz.recording("r1"), { kind: "failed", reason: "HTTP 500" });
  musicbrainz.useFetch((async () => Promise.reject(Object.assign(new Error("down"), { cause: { code: "ECONNRESET" } }))) as typeof fetch);
  assert.deepEqual(await musicbrainz.recording("r1"), { kind: "failed", reason: "ECONNRESET" });
});

test("iTunes: 곡만 글자 정보로 남기고 장르는 영어로 조회한다. 403과 429는 속도 제한", async () => {
  serve(() =>
    json({
      resultCount: 2,
      results: [
        { kind: "song", trackId: 1, artistId: 9, artistName: "가수 A", trackName: "꽃잎", collectionName: "앨범", primaryGenreName: "K-Pop", releaseDate: "2020-01-01T08:00:00Z", trackTimeMillis: 200000, country: "USA", artworkUrl100: "https://x/art.jpg", previewUrl: "https://x/p.m4a" },
        { kind: "music-video", trackId: 2, artistName: "가수 A", trackName: "꽃잎" },
      ],
    }),
  );
  const got = await itunes.searchSongs("가수 a 꽃잎", "us");
  const url = new URL(seen[0] ?? "");
  assert.deepEqual([url.searchParams.get("country"), url.searchParams.get("lang"), url.searchParams.get("entity"), url.searchParams.get("term")], ["us", "en_us", "song", "가수 a 꽃잎"]);
  assert.deepEqual(got, { kind: "found", value: [{ trackId: 1, artistId: 9, artistName: "가수 A", trackName: "꽃잎", collectionName: "앨범", genre: "K-Pop", releaseDate: "2020-01-01T08:00:00Z", lengthMs: 200000, country: "USA" }] });
  serve(() => json({ resultCount: 0, results: [] }));
  assert.deepEqual(await itunes.searchSongs("없는 곡", "jp"), { kind: "none" });
  serve(() => json({}, 403));
  assert.deepEqual(await itunes.searchSongs("가수 a 꽃잎", "us"), { kind: "busy", retryAfterMs: null });
});

test("VocaDB: 등록된 영상은 이름과 태그, 등록되지 않은 영상(빈 본문)은 없음", async () => {
  serve(() =>
    json({
      id: 7,
      name: "노래",
      defaultName: "うた",
      songType: "Original",
      publishDate: "2020-02-02T00:00:00Z",
      names: [
        { value: "うた", language: "Japanese" },
        { value: "uta", language: "Romaji" },
      ],
      tags: [
        { tag: { name: "electropop", categoryName: "Genres" }, count: 4 },
        { tag: { name: "VOCALOID", categoryName: "Vocalists" }, count: 2 },
      ],
    }),
  );
  const got = await vocadb.songByYoutube("vid00000001");
  assert.equal(new URL(seen[0] ?? "").searchParams.get("pvId"), "vid00000001");
  assert.deepEqual(got, {
    kind: "found",
    value: {
      id: 7,
      name: "うた",
      songType: "Original",
      publishDate: "2020-02-02T00:00:00Z",
      names: [
        { value: "うた", language: "Japanese" },
        { value: "uta", language: "Romaji" },
      ],
      tags: [
        { name: "electropop", category: "Genres", count: 4 },
        { name: "VOCALOID", category: "Vocalists", count: 2 },
      ],
    },
  });
  serve(() => new Response("", { status: 200 }));
  assert.deepEqual(await vocadb.songByYoutube("vid00000002"), { kind: "none" });
  serve(() => new Response("null", { status: 200 }));
  assert.deepEqual(await vocadb.songByYoutube("vid00000003"), { kind: "none" });
});

test("AcoustID: 결과의 점수와 녹음(id, 제목, 길이, 가수, 제출 수)을 저장할 형식으로 바꾸고, 녹음이 없으면 결과 없음", async () => {
  serve(() => json({ status: "ok", results: [{ id: "t1", score: 0.9, recordings: [{ id: "r1", title: "꽃잎", duration: 200.4, artists: [{ id: "a1", name: "가수 A" }], sources: 7 }, { id: "r2" }] }] }));
  assert.deepEqual(await acoustid.lookup("AQAD", 200, "user"), {
    kind: "found",
    value: [
      {
        score: 0.9,
        recordings: [
          { id: "r1", title: "꽃잎", lengthMs: 200_400, artists: [{ id: "a1", name: "가수 A" }], sources: 7 },
          { id: "r2", title: null, lengthMs: null, artists: [], sources: 0 },
        ],
      },
    ],
  });
  serve(() => json({ status: "ok", results: [{ id: "t1", score: 0.5 }] }));
  assert.deepEqual(await acoustid.lookup("AQAD", 200, "user"), { kind: "none" });
});

test("AcoustID: 오류 번호로 구분한다. 6과 21은 user key 거절, 4는 앱 키 거절, 3(지문이 잘못됨)은 결과 없음, 429와 503은 속도 제한, 그 밖은 실패", async () => {
  const error = (code: number) => json({ status: "error", error: { code, message: "x" } }, 400);
  const cases: Array<[Response, unknown]> = [
    [error(6), { kind: "rejected", by: "user" }],
    [error(21), { kind: "rejected", by: "user" }],
    [error(4), { kind: "rejected", by: "app" }],
    [error(3), { kind: "none" }],
    [json({}, 503), { kind: "busy", retryAfterMs: null }],
    [json({}, 429), { kind: "busy", retryAfterMs: null }],
    [error(5), { kind: "failed", reason: "error 5" }],
    [json({ status: "ok" }, 500), { kind: "failed", reason: "HTTP 500" }],
  ];
  for (const [res, want] of cases) {
    serve(() => res);
    assert.deepEqual(await acoustid.lookup("AQAD", 200, "user"), want);
  }
});

test("AcoustID 키 확인: 가짜 지문으로 조회해 오류 3이면 맞음, 거절이면 rejected, 키나 앱 키가 없으면 조회하지 않는다", async () => {
  config.listening.acoustidUserKey = null;
  assert.deepEqual(await acoustid.checkAcoustidKey(), { ok: false, reason: "missing" });
  config.listening.acoustidUserKey = "user";
  acoustid._useAppKey("");
  serve(() => json({}, 500));
  assert.deepEqual(await acoustid.checkAcoustidKey(), { ok: false, reason: "rejected" });
  assert.deepEqual(seen, []);
  acoustid._useAppKey("app");
  serve(() => json({ status: "error", error: { code: 3, message: "invalid fingerprint" } }, 400));
  assert.deepEqual(await acoustid.checkAcoustidKey(), { ok: true });
  serve(() => json({ status: "error", error: { code: 6, message: "invalid user API key" } }, 400));
  assert.deepEqual(await acoustid.checkAcoustidKey(), { ok: false, reason: "rejected" });
  serve(() => json({}, 502));
  assert.deepEqual(await acoustid.checkAcoustidKey(), { ok: false, reason: "unreachable" });
});
