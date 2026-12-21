// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/track-lookup.ts, src/rules/track-lookup-plan.ts: 조회 키, 다시 조회할 시각, 저장한 결과로 붙이는 것과 기다리는 조회. 이름은 지어낸 것
import { test } from "node:test";
import assert from "node:assert/strict";
import { keyOf, requestOf, retryAtOf, queryText, type LookupRequest } from "../../src/rules/track-lookup.ts";
import { heardOf, planLookups, recordedReader, type StoredLookup } from "../../src/rules/track-lookup-plan.ts";
import type { TrackInfo, TrackInput } from "../../src/rules/track-info.ts";
import type { ItunesSong, MbArtist, MbRecording, VocaSong } from "../../src/rules/lookup-data.ts";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 27);

test("조회 키와 요청은 서로 바뀌고, 모르는 키는 null", () => {
  const all: LookupRequest[] = [
    { service: "musicbrainz", op: "isrc", isrc: "KRXX01234567" },
    { service: "musicbrainz", op: "find-artist", name: "가수 a" },
    { service: "musicbrainz", op: "find-recording", artistId: "a1", title: "꽃잎: 둘" },
    { service: "musicbrainz", op: "recording", id: "r1" },
    { service: "musicbrainz", op: "artist", id: "a1" },
    { service: "itunes", op: "search", country: "jp", term: "가수 a 꽃잎" },
    { service: "vocadb", op: "youtube", videoId: "abc" },
  ];
  for (const r of all) assert.deepEqual(requestOf(keyOf(r)), r);
  for (const bad of ["", "mb:isrc:", "mb:what:x", "itunes:usa:x", "spotify:track:x", "mb:recordings:a1"]) assert.equal(requestOf(bad), null, bad);
  // 받는 개수가 다른 저장 결과(가수 5개, 녹음 10개)는 읽지 않는다
  for (const old of ["mb:find-artist:가수 a", "mb:find-recording:a1\u0000꽃잎"]) assert.equal(requestOf(old), null, old);
  assert.equal(queryText("  Ｓinger　A  "), "singer a");
});

test("결과 없음은 1일, 7일, 30일 뒤에 다시 조회하고 그 뒤로는 조회하지 않는다. 찾은 것은 다시 조회하지 않는다", () => {
  assert.equal(retryAtOf(0, NOW), null);
  assert.equal(retryAtOf(1, NOW), NOW + DAY);
  assert.equal(retryAtOf(2, NOW), NOW + 7 * DAY);
  assert.equal(retryAtOf(3, NOW), NOW + 30 * DAY);
  assert.equal(retryAtOf(4, NOW), null);
});

const info = (over: Partial<TrackInfo> = {}): TrackInfo => ({
  target: "yt:vid00000001",
  kind: "song",
  artists: ["가수 A"],
  featured: [],
  title: "꽃잎",
  album: null,
  releaseYear: null,
  genres: [],
  evidence: "confirmed",
  evidenceSource: "card",
  songKey: null,
  work: null,
  original: null,
  version: null,
  workKey: null,
  links: [],
  ...over,
});
const input = (over: Partial<TrackInput> = {}): TrackInput => ({ key: "yt:vid00000001", kind: "track", raw: { title: "가수 A - 꽃잎", description: "" }, rawSource: "yt-dlp", requests: [], lengthMs: 200_000, ...over });

const rec = (over: Partial<MbRecording> = {}): MbRecording => ({ id: "r1", title: "꽃잎", lengthMs: 201_000, disambiguation: "", video: false, firstRelease: "2019-05-01", credits: [{ name: "가수 A", joinphrase: "", artistId: "a1", artistName: "가수 A", artistSortName: null }], score: 100, genres: [], isrcs: [], works: [], ...over });
const artist = (over: Partial<MbArtist> = {}): MbArtist => ({ id: "a1", name: "가수 A", sortName: "A", type: "Person", country: "KR", disambiguation: "", score: 100, aliases: [], genres: [{ name: "k-pop", count: 2 }], ...over });
const k = keyOf;
const ISRC_KEY = k({ service: "musicbrainz", op: "isrc", isrc: "KRXX01234567" });
const FIND_ARTIST = k({ service: "musicbrainz", op: "find-artist", name: "가수 a" });
const FIND_REC = k({ service: "musicbrainz", op: "find-recording", artistId: "a1", title: "꽃잎" });
const REC = k({ service: "musicbrainz", op: "recording", id: "r1" });
const ARTIST = k({ service: "musicbrainz", op: "artist", id: "a1" });
const ITUNES_US = k({ service: "itunes", op: "search", country: "us", term: "가수 a 꽃잎" });
const ITUNES_JP = k({ service: "itunes", op: "search", country: "jp", term: "가수 a 꽃잎" });

const storeOf = (rows: Record<string, unknown>) => {
  const map = new Map<string, StoredLookup>(Object.entries(rows).map(([key, value]) => [key, value === null ? { status: "none", value: null, retryAt: null } : { status: "found", value, retryAt: null }]));
  return (key: string) => map.get(key) ?? null;
};

test("확인되지 않은 곡과 음악이 아닌 것은 조회하지 않는다", () => {
  for (const one of [info({ evidence: "candidate" }), info({ kind: "not-music" }), info({ kind: "cover" }), info({ artists: [] })]) {
    const plan = planLookups(input(), one, storeOf({}), NOW);
    assert.deepEqual([plan.keys, plan.wants, plan.genres, plan.links], [[], [], [], []]);
  }
});

test("이름 검색: 가수를 찾고 그 가수의 녹음에서 곡 제목과 길이가 맞는 것을 선택한 뒤 녹음과 가수를 조회한다", () => {
  assert.deepEqual(planLookups(input(), info(), storeOf({}), NOW).wants, [FIND_ARTIST]);
  const found = { [FIND_ARTIST]: [artist({ score: 98, genres: [] })] };
  assert.deepEqual(planLookups(input(), info(), storeOf(found), NOW).wants, [FIND_REC]);
  const recs = {
    ...found,
    [FIND_REC]: [rec({ id: "r-video", video: true, firstRelease: "2018-01-01" }), rec({ id: "r-long", lengthMs: 400_000, firstRelease: "2017-01-01" }), rec({ id: "r-live", disambiguation: "live", firstRelease: "2021-01-01" }), rec({ firstRelease: "2019-05-01" })],
  };
  assert.deepEqual(planLookups(input(), info(), storeOf(recs), NOW).wants, [REC, ARTIST]);
  const done = planLookups(
    input(),
    info(),
    storeOf({
      ...recs,
      [REC]: rec({
        genres: [
          { name: "korean ballad", count: 2 },
          { name: "pop", count: 0 },
        ],
      }),
      [ARTIST]: artist(),
    }),
    NOW,
  );
  assert.deepEqual(done.wants, []);
  assert.deepEqual(done.genres, [{ name: "korean ballad", count: 2, source: "musicbrainz" }]);
  // 같은 곡으로 본 녹음 중 가장 이른 것(라이브도 같은 곡이다). 영상과 길이가 다른 녹음은 빠진다
  assert.equal(done.releaseYear, 2019);
});

test("이름 검색: 이름이 맞는 가수만 점수 순으로 세 명까지 보고(점수가 낮아도), 곡 제목이 다르거나 길이가 1분 넘게 다른 녹음은 쓰지 않는다", () => {
  const same = (id: string, score: number) => artist({ id, score });
  const found = [artist({ id: "x", name: "다른 가수", score: 100 }), same("a1", 70), same("a2", 60), same("a3", 50), same("a4", 40)];
  const recOf = (artistId: string) => k({ service: "musicbrainz", op: "find-recording", artistId, title: "꽃잎" });
  // 한 명씩 차례로, 앞의 가수에게 그 곡이 없으면 다음 가수
  assert.deepEqual(planLookups(input(), info(), storeOf({ [FIND_ARTIST]: found }), NOW).wants, [recOf("a1")]);
  const tried = planLookups(input(), info(), storeOf({ [FIND_ARTIST]: found, [recOf("a1")]: null, [recOf("a2")]: null, [recOf("a3")]: null }), NOW);
  assert.ok(!tried.keys.includes(recOf("a4")), "네 번째 가수는 보지 않는다");
  const other = planLookups(input(), info(), storeOf({ [FIND_ARTIST]: [artist()], [FIND_REC]: [rec({ title: "꽃잎 엔딩 테마 리믹스 모음" }), rec({ id: "r-far", lengthMs: 290_000 })] }), NOW);
  assert.ok(!other.keys.some((key) => key.startsWith("mb:recording:")));
  // 15초 안의 녹음이 없으면 1분까지 넓혀 본다(같은 곡의 다른 연주)
  const loose = planLookups(input(), info(), storeOf({ [FIND_ARTIST]: [artist()], [FIND_REC]: [rec({ lengthMs: 250_000 })] }), NOW);
  assert.ok(loose.keys.includes(REC));
});

test("가수 별칭이 맞으면 검색 결과의 가수로 본다(카드가 로마자로 준 이름)", () => {
  const ours = info({ artists: ["Kasu Ei"], title: "Hanabira" });
  const find = k({ service: "musicbrainz", op: "find-artist", name: "kasu ei" });
  const plan = planLookups(input(), ours, storeOf({ [find]: [artist({ aliases: [{ name: "Kasu Ei", sortName: null, locale: "en", primary: true, type: "Artist name" }] })] }), NOW);
  assert.deepEqual(plan.wants, [k({ service: "musicbrainz", op: "find-recording", artistId: "a1", title: "hanabira" })]);
});

test("ISRC: 녹음의 가수가 맞으면 곡 제목이 달라도 그 녹음이고, 이름이 바로 맞지 않으면 가수의 별칭을 본다", () => {
  const withIsrc = input({ requests: [{ spotify: { id: "s1", releaseDate: "2019", isrc: "krxx-0123-4567" } }] });
  const ours = info({ artists: ["Kasu Ei"], title: "Hanabira" });
  assert.deepEqual(planLookups(withIsrc, ours, storeOf({}), NOW).wants, [ISRC_KEY]);
  const byIsrc = { [ISRC_KEY]: [rec()] };
  assert.deepEqual(planLookups(withIsrc, ours, storeOf(byIsrc), NOW).wants, [ARTIST]);
  const aliased = { ...byIsrc, [ARTIST]: artist({ aliases: [{ name: "Kasu Ei", sortName: null, locale: "en", primary: true, type: "Artist name" }] }) };
  const plan = planLookups(withIsrc, ours, storeOf(aliased), NOW);
  assert.deepEqual(plan.wants, [REC]);
  const done = planLookups(withIsrc, ours, storeOf({ ...aliased, [REC]: rec() }), NOW);
  assert.deepEqual(done.genres, [{ name: "k-pop", count: 2, source: "musicbrainz" }]);
  // MusicBrainz의 가수 이름은 표시 이름 후보이고, 녹음 제목이 다르면 같은 곡으로 잇는다
  assert.deepEqual(
    done.links.map((l) => [l.kind, l.aName, l.bName, l.source]),
    [
      ["artist", "Kasu Ei", "가수 A", "musicbrainz"],
      ["song", "Hanabira", "꽃잎", "musicbrainz"],
    ],
  );
  assert.ok(!done.keys.includes(FIND_ARTIST), "ISRC로 정했으면 이름으로 찾지 않는다");
  assert.equal(done.byIsrc, true, "ISRC로 정했다고 남긴다(AcoustID 훑기에서 뺀다)");
});

test("별칭은 이름 짝으로 묶기만 하고 표시 이름 후보로 넣지 않는다(가수 이름 종류, ja ko en만)", () => {
  const a = artist({
    name: "가수 A",
    aliases: [
      { name: "カスエイ", sortName: null, locale: "ja", primary: true, type: "Artist name" },
      { name: "Singer A", sortName: null, locale: "en", primary: false, type: "Artist name" },
      { name: "본명", sortName: null, locale: "ko", primary: false, type: "Legal name" },
      { name: "Певец", sortName: null, locale: "ru", primary: true, type: "Artist name" },
      { name: "검색어", sortName: null, locale: null, primary: false, type: "Search hint" },
    ],
  });
  const plan = planLookups(input(), info(), storeOf({ [FIND_ARTIST]: [a], [FIND_REC]: [rec()], [REC]: rec(), [ARTIST]: a }), NOW);
  assert.deepEqual(
    plan.links.map((l) => [l.bName, l.b]),
    [
      [null, "カスエイ"],
      [null, "singera"],
    ],
  );
});

test("MusicBrainz에서 곡이나 장르를 못 찾으면 iTunes를 조회한다(일본 글자면 jp 먼저, 맞는 곡이 없으면 다른 스토어)", () => {
  const none = { [FIND_ARTIST]: null };
  assert.deepEqual(planLookups(input(), info(), storeOf(none), NOW).wants, [ITUNES_US]);
  const song = (over: Partial<ItunesSong> = {}): ItunesSong => ({ trackId: 1, artistId: 2, artistName: "가수 A", trackName: "꽃잎", collectionName: null, genre: "K-Pop", releaseDate: "2018-03-01T08:00:00Z", lengthMs: 195_000, country: "USA", ...over });
  const missed = { ...none, [ITUNES_US]: [song({ trackName: "다른 곡" }), song({ lengthMs: 600_000 })] };
  assert.deepEqual(planLookups(input(), info(), storeOf(missed), NOW).wants, [ITUNES_JP]);
  const done = planLookups(input(), info(), storeOf({ ...missed, [ITUNES_JP]: [song()] }), NOW);
  assert.deepEqual([done.genres, done.releaseYear, done.wants], [[{ name: "K-Pop", count: null, source: "itunes" }], 2018, []]);
  const ja = planLookups(input(), info({ artists: ["かすえい"], title: "花びら" }), storeOf({ [k({ service: "musicbrainz", op: "find-artist", name: "かすえい" })]: null }), NOW);
  assert.deepEqual(ja.wants, [k({ service: "itunes", op: "search", country: "jp", term: "かすえい 花びら" })]);
  // MusicBrainz에 장르가 있으면 iTunes는 조회하지 않는다
  const mb = planLookups(input(), info(), storeOf({ [FIND_ARTIST]: [artist()], [FIND_REC]: [rec()], [REC]: rec(), [ARTIST]: artist() }), NOW);
  assert.ok(!mb.keys.some((key) => key.startsWith("itunes:")));
});

test("보컬 합성 곡은 VocaDB의 장르 태그를 먼저 쓰고 곡 이름의 다른 표기를 잇는다. 출처의 장르(파일 태그)가 있으면 그것이 먼저다", () => {
  const vocal = input();
  const synth = info({ vocalSynth: true });
  const VOCA = k({ service: "vocadb", op: "youtube", videoId: "vid00000001" });
  const voca: VocaSong = {
    id: 1,
    name: "花びら",
    songType: "Original",
    publishDate: null,
    names: [
      { value: "花びら", language: "Japanese" },
      { value: "Hanabira", language: "Romaji" },
      { value: "꽃잎", language: "Korean" },
    ],
    tags: [
      { name: "electropop", category: "Genres", count: 3 },
      { name: "初音ミク", category: "Vocalists", count: 9 },
    ],
  };
  const rows = { [FIND_ARTIST]: [artist()], [FIND_REC]: [rec()], [REC]: rec(), [ARTIST]: artist(), [VOCA]: voca };
  const plan = planLookups(vocal, synth, storeOf(rows), NOW);
  assert.deepEqual(plan.genres, [{ name: "electropop", count: 3, source: "vocadb" }]);
  assert.deepEqual(
    plan.links.filter((l) => l.source === "vocadb").map((l) => l.bName),
    ["花びら", "Hanabira"],
  );
  const tagged = planLookups(vocal, info({ vocalSynth: true, genres: [{ name: "Rock", count: null, source: "file-tags" }] }), storeOf(rows), NOW);
  assert.deepEqual(tagged.genres, [{ name: "Rock", count: null, source: "file-tags" }]);
  assert.ok(!planLookups(input(), info(), storeOf(rows), NOW).keys.includes(VOCA), "표시가 없으면 VocaDB를 조회하지 않는다");
});

test("발매 연도는 출처의 연도와 조회의 날짜 중 이른 것이고, 다시 물을 때가 된 조회는 기다리면서도 지금 결과를 쓴다", () => {
  const rows = { [FIND_ARTIST]: [artist()], [FIND_REC]: [rec({ firstRelease: "2015-01-01" })], [REC]: rec(), [ARTIST]: artist() };
  assert.equal(planLookups(input(), info({ releaseYear: 2020 }), storeOf(rows), NOW).releaseYear, 2015);
  assert.equal(planLookups(input(), info({ releaseYear: 2010 }), storeOf(rows), NOW).releaseYear, 2010);
  const due = (key: string) => (key === FIND_ARTIST ? { status: "none" as const, value: null, retryAt: NOW - 1 } : null);
  const plan = planLookups(input(), info(), due, NOW);
  assert.deepEqual(plan.wants, [FIND_ARTIST, ITUNES_US]);
});

test("ISRC: 함께 부른 곡에서 첫 가수가 별칭으로만 맞으면 그 가수와 잇고, 함께 부른 다른 가수와는 잇지 않는다", () => {
  const withIsrc = input({ requests: [{ spotify: { id: "s1", releaseDate: null, isrc: "KRXX01234567" } }] });
  const ours = info({ artists: ["Kasu Ei", "가수 B"], title: "꽃잎" });
  const duet = rec({
    credits: [
      { name: "가수 A", joinphrase: ", ", artistId: "a1", artistName: "가수 A", artistSortName: null },
      { name: "가수 B", joinphrase: "", artistId: "b1", artistName: "가수 B", artistSortName: null },
    ],
  });
  const B = k({ service: "musicbrainz", op: "artist", id: "b1" });
  const rows = { [ISRC_KEY]: [duet], [REC]: duet, [ARTIST]: artist({ aliases: [{ name: "Kasu Ei", sortName: null, locale: "en", primary: true, type: "Artist name" }] }), [B]: artist({ id: "b1", name: "가수 B" }) };
  const plan = planLookups(withIsrc, ours, storeOf(rows), NOW);
  assert.deepEqual(plan.wants, []);
  assert.deepEqual(
    plan.links.filter((l) => l.kind === "artist").map((l) => [l.aName, l.bName]),
    [["Kasu Ei", "가수 A"]],
  );
  // 첫 가수가 어느 쪽으로도 맞지 않으면 장르는 쓰되 가수 짝은 남기지 않는다
  const none = planLookups(withIsrc, ours, storeOf({ ...rows, [ARTIST]: artist() }), NOW);
  assert.equal(none.genres.length > 0, true);
  assert.deepEqual(
    none.links.filter((l) => l.kind === "artist"),
    [],
  );
});

test("이름 짝은 자기 근거로 확인된 곡만 남긴다(후보, 이미 확인된 곡과 대조해 확인한 곡은 장르만)", () => {
  const rows = { [FIND_ARTIST]: [artist()], [FIND_REC]: [rec({ title: "꽃잎 (Petal)" })], [REC]: rec({ title: "꽃잎 (Petal)" }), [ARTIST]: artist({ name: "Singer A" }) };
  assert.ok(planLookups(input(), info(), storeOf(rows), NOW).links.length > 0);
  for (const evidenceSource of ["known-song", "known-artist"] as const) {
    const plan = planLookups(input(), info({ evidenceSource }), storeOf(rows), NOW);
    assert.deepEqual([plan.links, plan.genres.length > 0], [[], true], evidenceSource);
  }
});

// AcoustID를 쓸 때의 계획
const HEARD = k({ service: "acoustid", op: "fingerprint", target: "yt:vid00000001" });
const heard = (recordings: unknown[], score = 0.9) => [{ score, recordings }];
const heardRec = (over: Record<string, unknown> = {}) => ({ id: "r1", title: "꽃잎", lengthMs: 200_000, artists: [{ id: "a1", name: "가수 A" }], sources: 3, ...over });

test("AcoustID를 쓰면 이름 찾기보다 먼저 조회하고, 응답의 녹음 가수가 맞으면 그 녹음을 쓴다(이름 찾기를 조회하지 않는다)", () => {
  const on = { acoustid: true };
  assert.deepEqual(planLookups(input(), info(), storeOf({}), NOW, on).wants, [HEARD]);
  assert.deepEqual(planLookups(input(), info(), storeOf({ [HEARD]: heard([heardRec()]) }), NOW, on).wants, [REC]);
  const done = planLookups(input(), info(), storeOf({ [HEARD]: heard([heardRec()]), [REC]: rec({ genres: [{ name: "ballad", count: 1 }] }), [ARTIST]: artist() }), NOW, on);
  assert.deepEqual([done.wants, done.genres.map((g) => g.name)], [[], ["ballad"]]);
  assert.equal(done.byIsrc, false);
  assert.ok(!done.keys.includes(FIND_ARTIST), "이름 찾기 키를 쓰지 않는다");
  // 끄면 조회하지 않는다
  assert.deepEqual(planLookups(input(), info(), storeOf({}), NOW).wants, [FIND_ARTIST]);
});

test("AcoustID 녹음은 제목 있는 녹음이 있는 결과 중 점수가 가장 높은 것에서 제출 수가 가장 많은 것. 가수가 맞지 않으면(재업로드의 이름) 이름 찾기로 간다", () => {
  const on = { acoustid: true };
  const results = [...heard([heardRec({ id: "r9", sources: 99 })], 0.5), ...heard([heardRec({ id: "r2", sources: 1 }), heardRec({ id: "r1", sources: 8 })], 0.95)];
  assert.deepEqual(planLookups(input(), info(), storeOf({ [HEARD]: results }), NOW, on).wants, [REC]);
  // 점수가 가장 높은 결과에 제목 있는 녹음이 없으면 그다음 결과에서 고른다
  const untitled = [...heard([heardRec({ id: "r8", title: null })], 1), ...heard([heardRec({ id: "r1" })], 0.9)];
  assert.deepEqual(planLookups(input(), info(), storeOf({ [HEARD]: untitled }), NOW, on).wants, [REC]);
  const other = rec({ credits: [{ name: "올린 사람", joinphrase: "", artistId: "a7", artistName: "올린 사람", artistSortName: null }] });
  const ARTIST7 = k({ service: "musicbrainz", op: "artist", id: "a7" });
  assert.deepEqual(planLookups(input(), info(), storeOf({ [HEARD]: heard([heardRec()]), [REC]: other }), NOW, on).wants, [ARTIST7]);
  assert.deepEqual(planLookups(input(), info(), storeOf({ [HEARD]: heard([heardRec()]), [REC]: other, [ARTIST7]: artist({ id: "a7", name: "올린 사람", aliases: [] }) }), NOW, on).wants, [FIND_ARTIST]);
});

test("이름 짝: 소리로 찾은 녹음의 곡 제목이 같은 글자 체계인데도 다르면 다른 곡의 녹음이라 곡 짝을 잇지 않고, VocaDB 별칭은 기호를 떼고 두 글자 이상만 잇는다", () => {
  const on = { acoustid: true };
  const songs = (title: string) =>
    planLookups(input(), info(), storeOf({ [HEARD]: heard([heardRec({ title })]), [REC]: rec({ title }), [ARTIST]: artist() }), NOW, on)
      .links.filter((l) => l.kind === "song")
      .map((l) => l.bName);
  assert.deepEqual(songs("다른 노래"), []);
  assert.deepEqual(songs("Kkotip"), ["Kkotip"], "글자 체계가 다르면 비교할 수 없어 잇는다");
  const VOCA = k({ service: "vocadb", op: "youtube", videoId: "vid00000001" });
  const voca: VocaSong = {
    id: 1,
    name: "꽃잎",
    songType: "Original",
    publishDate: null,
    names: [
      { value: "z__", language: "English" },
      { value: "Hanabira", language: "Romaji" },
    ],
    tags: [],
  };
  const plan = planLookups(input(), info({ vocalSynth: true }), storeOf({ [FIND_ARTIST]: [artist()], [FIND_REC]: [rec()], [REC]: rec(), [ARTIST]: artist(), [VOCA]: voca }), NOW);
  assert.deepEqual(
    plan.links.filter((l) => l.source === "vocadb").map((l) => l.bName),
    ["Hanabira"],
  );
});

test("AcoustID 응답을 기다리는 동안 이름 찾기는 새로 조회하지 않고, 저장된 결과는 그대로 쓴다(장르가 빠지지 않는다)", () => {
  const on = { acoustid: true };
  const stored = storeOf({ [FIND_ARTIST]: [artist()], [FIND_REC]: [rec()], [REC]: rec({ genres: [{ name: "ballad", count: 1 }] }), [ARTIST]: artist() });
  const plan = planLookups(input(), info(), stored, NOW, on);
  assert.deepEqual([plan.wants, plan.genres.map((g) => g.name)], [[HEARD], ["ballad"]]);
  // 저장된 이름 찾기 결과가 없으면 기다리기만 한다
  assert.deepEqual(planLookups(input(), info(), storeOf({}), NOW, on).wants, [HEARD]);
  // 기다리는 동안 iTunes도 저장된 것만 읽는다
  const tunes: ItunesSong = { trackId: 1, artistId: 2, artistName: "가수 A", trackName: "꽃잎", collectionName: null, genre: "K-Pop", releaseDate: "2019-05-01T07:00:00Z", lengthMs: 200_000, country: "USA" };
  const withItunes = planLookups(input(), info(), storeOf({ [FIND_ARTIST]: null, [ITUNES_US]: [tunes] }), NOW, on);
  assert.deepEqual([withItunes.wants, withItunes.genres.map((g) => g.name)], [[HEARD], ["K-Pop"]]);
});

test("확인되지 않은 곡도 AcoustID로 조회하는 종류면 AcoustID 응답만 받아 둔다. 방송과 음악 아님은 조회하지 않는다", () => {
  const on = { acoustid: true };
  assert.deepEqual(planLookups(input(), info({ evidence: "candidate", evidenceSource: null }), storeOf({}), NOW, on).wants, [HEARD]);
  assert.deepEqual(planLookups(input(), info({ kind: "unknown", artists: [], title: null, evidence: "none" }), storeOf({}), NOW, on).wants, [HEARD]);
  assert.deepEqual(planLookups(input(), info({ kind: "not-music", evidence: "none" }), storeOf({}), NOW, on).wants, []);
  assert.deepEqual(requestOf(HEARD), { service: "acoustid", op: "fingerprint", target: "yt:vid00000001" });
});

test("판정 재료(heardOf): AcoustID 녹음을 고르고, 그 녹음 조회가 저장돼 있으면 이음말로 객원을 나눈다", () => {
  const featRec = rec({
    credits: [
      { name: "가수 A", joinphrase: " feat. ", artistId: "a1", artistName: "가수 A", artistSortName: null },
      { name: "객원", joinphrase: "", artistId: "a2", artistName: "객원", artistSortName: null },
    ],
  });
  assert.deepEqual(
    heardOf(
      storeOf({
        [HEARD]: heard([
          heardRec({
            artists: [
              { id: "a1", name: "가수 A" },
              { id: "a2", name: "객원" },
            ],
          }),
        ]),
      }),
      "yt:vid00000001",
    ),
    { artists: ["가수 A", "객원"], title: "꽃잎", lengthMs: 200_000 },
  );
  assert.deepEqual(heardOf(storeOf({ [HEARD]: heard([heardRec()]), [REC]: featRec }), "yt:vid00000001"), { artists: ["가수 A"], featured: ["객원"], title: "꽃잎", lengthMs: 200_000 });
  assert.equal(heardOf(storeOf({ [HEARD]: null }), "yt:vid00000001"), null);
});

test("판정이 묻는 녹음: 이름과 곡 제목을 첫 끊는 자리에서 자른 앞부분으로 묻고, 그 가수의 녹음과 맞는 가장 긴 앞부분을 반환한다. 정한 뒤에도 같은 키를 읽는다", () => {
  const cover = info({ kind: "cover", evidenceSource: "cover-mark", title: "하늘빛 - 새벽 노래", asks: [["하늘빛 | Lyrics", "새벽 노래 | 8D Audio"]] });
  const SKY = k({ service: "musicbrainz", op: "find-artist", name: "하늘빛" });
  const SKY_REC = k({ service: "musicbrainz", op: "find-recording", artistId: "a9", title: "새벽 노래" });
  const sky = artist({ id: "a9", name: "하늘빛", sortName: null });
  const asked = (rows: Record<string, unknown>) => recordedReader(storeOf(rows), NOW)("하늘빛 | Lyrics", "새벽 노래 | 8D Audio");
  const wants = (rows: Record<string, unknown>) => planLookups(input(), cover, storeOf(rows), NOW).wants;
  assert.deepEqual([wants({}), asked({})], [[SKY], undefined]);
  assert.deepEqual([wants({ [SKY]: [sky] }), asked({ [SKY]: [sky] })], [[SKY_REC], undefined], "녹음을 기다리는 동안은 모른다");
  const done = { [SKY]: [sky], [SKY_REC]: [rec({ id: "r9", title: "새벽 노래" })] };
  const plan = planLookups(input(), cover, storeOf(done), NOW);
  assert.deepEqual([asked(done), plan.wants, plan.keys], [{ artist: "하늘빛", title: "새벽 노래", since: "2019-05-01" }, [], [SKY, SKY_REC]]);
  assert.equal(asked({ ...done, [SKY_REC]: [rec({ id: "r9", title: "새벽 노래", video: true })] }), false, "뮤직비디오 녹음은 보지 않는다");
  assert.equal(asked({ ...done, [SKY]: [artist({ id: "a9", name: "다른 이름", sortName: null })] }), false, "이름이 맞지 않는 가수는 보지 않는다");
  assert.equal(asked({ ...done, [SKY]: null }), false, "가수가 없으면 녹음도 없다");
});

test('판정이 묻는 녹음: 가수 이름의 "and", "&"를 같게 취급하고, 띄어 쓴 이름 둘을 붙인 "/"에서도 끊고, 이은 이름이 가수로 없으면 첫 이름으로 찾되 이은 이름 전체를 반환한다', () => {
  const read = (rows: Record<string, unknown>, name: string) => recordedReader(storeOf(rows), NOW)(name, "새벽 노래");
  const PAIR = k({ service: "musicbrainz", op: "find-artist", name: "하늘 and 바다" });
  const PAIR_REC = k({ service: "musicbrainz", op: "find-recording", artistId: "a7", title: "새벽 노래" });
  const pair = { [PAIR]: [artist({ id: "a7", name: "하늘 & 바다", sortName: null })], [PAIR_REC]: [rec({ id: "r7", title: "새벽 노래" })] };
  assert.equal((read(pair, "하늘 and 바다") as { artist: string }).artist, "하늘 and 바다");
  const DAWN = k({ service: "musicbrainz", op: "find-artist", name: "새벽 하늘" });
  const DAWN_REC = k({ service: "musicbrainz", op: "find-recording", artistId: "a8", title: "새벽 노래" });
  const dawn = { [DAWN]: [artist({ id: "a8", name: "새벽 하늘", sortName: null })], [DAWN_REC]: [rec({ id: "r8", title: "새벽 노래" })] };
  assert.equal((read(dawn, "새벽 하늘/별빛 바다") as { artist: string }).artist, "새벽 하늘");
  const GLUED = k({ service: "musicbrainz", op: "find-artist", name: "ab/cd" });
  assert.equal(read({}, "ab/cd"), undefined);
  assert.equal(read({ [GLUED]: null }, "ab/cd"), false, '띄어 쓰지 않은 이름("AC/DC")은 끊지 않는다');
  const JOINT = k({ service: "musicbrainz", op: "find-artist", name: "새벽 하늘 & 별빛 바다" });
  assert.equal(read({ [JOINT]: null }, "새벽 하늘 & 별빛 바다"), undefined, "이은 이름이 가수로 없으면 첫 이름으로 한 번 더 찾는다");
  assert.equal((read({ [JOINT]: null, ...dawn }, "새벽 하늘 & 별빛 바다") as { artist: string }).artist, "새벽 하늘 & 별빛 바다", "첫 이름으로 찾아도 반환하는 가수는 이은 이름 전체다");
  assert.equal((read({ [JOINT]: [artist({ id: "a8", name: "새벽 하늘 & 별빛 바다", sortName: null })], [k({ service: "musicbrainz", op: "find-recording", artistId: "a8", title: "새벽 노래" })]: [rec({ id: "r8", title: "새벽 노래" })] }, "새벽 하늘 & 별빛 바다") as { artist: string }).artist, "새벽 하늘 & 별빛 바다", "이은 이름 그대로 가수가 있으면 그 가수를 반환한다");
});

test("판정이 넓혀 조회하는 녹음: MusicBrainz에서 찾지 못할 때만 iTunes 검색(앞부분끼리 이은 검색어) 결과를 읽고, 맞은 것 중 가장 긴 앞부분과 그 곡의 가장 이른 발매일을 반환한다", () => {
  const cover = info({ kind: "cover", evidenceSource: "cover-mark", title: "하늘빛 - 새벽 노래", asks: [["하늘빛 | Lyrics", "새벽 노래 | 8D Audio", "itunes"]] });
  const SKY = k({ service: "musicbrainz", op: "find-artist", name: "하늘빛" });
  const SKY_US = k({ service: "itunes", op: "search", country: "us", term: "하늘빛 새벽 노래" });
  const song = (over: Partial<ItunesSong> = {}): ItunesSong => ({ trackId: 1, artistId: 2, artistName: "하늘빛", trackName: "새벽 노래", collectionName: null, genre: "K-Pop", releaseDate: "2018-03-01T08:00:00Z", lengthMs: 195_000, country: "USA", ...over });
  const asked = (rows: Record<string, unknown>, wide = true) => recordedReader(storeOf(rows), NOW)("하늘빛 | Lyrics", "새벽 노래 | 8D Audio", wide ? "itunes" : undefined);
  const wants = (rows: Record<string, unknown>) => planLookups(input(), cover, storeOf(rows), NOW).wants;
  assert.deepEqual([wants({}), asked({})], [[SKY], undefined], "MusicBrainz를 먼저 조회한다");
  assert.deepEqual([wants({ [SKY]: null }), asked({ [SKY]: null })], [[SKY_US], undefined]);
  assert.equal(asked({ [SKY]: null }, false), false, "넓혀 조회하지 않으면 iTunes 결과를 읽지 않는다");
  const done = { [SKY]: null, [SKY_US]: [song({ releaseDate: "2020-01-01T08:00:00Z" }), song(), song({ trackName: "다른 노래", releaseDate: "2001-01-01T08:00:00Z" })] };
  assert.deepEqual([asked(done), wants(done)], [{ artist: "하늘빛", title: "새벽 노래", since: "2018-03-01" }, []]);
  assert.equal(asked({ [SKY]: null, [SKY_US]: [song({ artistName: "다른 가수" })] }), false, "가수가 맞지 않는 곡은 뺀다");
  assert.equal(asked({ [SKY]: null, [SKY_US]: null }), false);
  const TONE = k({ service: "musicbrainz", op: "find-artist", name: queryText("Thuỳ Linh") });
  const TONE_US = k({ service: "itunes", op: "search", country: "us", term: queryText("Thuỳ Linh 새벽 노래") });
  const toned = recordedReader(storeOf({ [TONE]: null, [TONE_US]: [song({ artistName: "Thùy Linh" })] }), NOW)("Thuỳ Linh", "새벽 노래", "itunes");
  assert.deepEqual(toned, { artist: "Thuỳ Linh", title: "새벽 노래", since: "2018-03-01" }, "라틴 글자의 성조 부호는 떼고 비교한다(베트남어는 부호를 놓는 자리가 두 가지다)");
});

test("가수와 곡을 이어 쓴 글 조회: 글 그대로 iTunes에서 검색해, 가수 이름과 곡 이름이 겹치지 않고 둘 다 낱말 단위로 글 안에 든 곡 중 발매일이 가장 이른 곡을 반환한다", () => {
  const TEXT = "새벽 노래 하늘빛 Piano";
  const cover = info({ kind: "cover", evidenceSource: "cover-mark", title: TEXT, asks: [[TEXT, TEXT, "text"]] });
  const US = k({ service: "itunes", op: "search", country: "us", term: queryText(TEXT) });
  const song = (over: Partial<ItunesSong> = {}): ItunesSong => ({ trackId: 1, artistId: 2, artistName: "하늘빛", trackName: "새벽 노래", collectionName: null, genre: "K-Pop", releaseDate: "2018-03-01T08:00:00Z", lengthMs: 195_000, country: "USA", ...over });
  const read = (songs: ItunesSong[] | null | undefined) => recordedReader(storeOf(songs === undefined ? {} : { [US]: songs }), NOW)(TEXT, TEXT, "text");
  assert.deepEqual([planLookups(input(), cover, storeOf({}), NOW).wants, read(undefined)], [[US], undefined], "조회하기 전에는 결과를 모른다");
  assert.deepEqual(read([song({ releaseDate: "2020-01-01T08:00:00Z" }), song({ trackName: "새벽 노래 (Live)" })]), { artist: "하늘빛", title: "새벽 노래", since: "2018-03-01" }, "곡 이름에서 괄호를 뗀 값으로 비교하고, 발매일이 가장 이른 곡을 쓴다");
  assert.equal(read([song({ artistName: "별빛" })]), false, "가수 이름이 글 안에 없으면 뺀다");
  assert.equal(read([song({ trackName: "새벽", artistName: "새벽 노래" })]), false, "가수 이름과 곡 이름이 겹치면 뺀다");
  assert.equal(read([song({ artistName: "하늘" })]), false, "낱말의 일부만 맞으면 뺀다");
  assert.equal(read(null), false);
});
