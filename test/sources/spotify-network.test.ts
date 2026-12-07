// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/sources/spotify.ts: Spotify의 공식 API 경로와 익명 GraphQL 경로가 네트워크와 무엇을 주고받는지 고정한다.
//
// fetch만 가짜로 두고 토큰 발급, 재사용, 상태 추출, 저장, 재시도를 적어 둔다. 익명 상태는 진짜 저장소(externalCaches, 임시 DB)에 남는다.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { cacheDb } from "../../src/store/cache-db.ts";
import * as stores from "../../src/store/stores.ts";
import { fake } from "../helpers/fake.ts";
import sink from "../../src/infra/log/sink.ts";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "spotify-net-"));
const audioCache = await import("../../src/store/audio-cache.ts");
const externalCaches = await import("../../src/store/external-caches.ts");
audioCache._setCacheDir(path.join(TMP, "audio_cache"));
stores.open(TMP);
audioCache.initialize();

const config = (await import("../../src/config/index.ts")).default;
const spotifySource = await import("../../src/sources/spotify.ts");
const { graphql, deriveKey, totp } = spotifySource._internals;

const savedCreds = { ...config.spotify };
// 보낸 요청. 여기서 보는 필드만
type Init = { method?: string; headers?: Record<string, string>; body?: string };
const requests: Array<{ url: string; init: Init }> = [];

// Response는 Set-Cookie를 필터링하므로 필요한 것만 가진 가짜를 쓴다
const reply = (body: unknown, { status = 200, cookies = [] as string[] } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { getSetCookie: () => cookies },
  json: async () => (typeof body === "string" ? JSON.parse(body) : body),
  text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
});
// 요청 하나에 응답하는 길. 모르는 요청이면 undefined
type Route = (url: string, init: Init) => ReturnType<typeof reply> | undefined;
let routes: Route[] = [];

// 가짜 응답은 스포티파이 모듈이 읽는 필드만 가진다
spotifySource.useFetch(
  fake<typeof fetch>(async (url: string | URL, init: Init = {}) => {
    requests.push({ url: String(url), init });
    for (const route of routes) {
      const r = route(String(url), init);
      if (r) return r;
    }
    throw new Error(`테스트가 정하지 않은 요청: ${url}`);
  }),
);

after(() => {
  spotifySource.useFetch(null);
  Object.assign(config.spotify, savedCreds);
  audioCache.close();
  stores.close();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
});

beforeEach(() => {
  requests.length = 0;
  routes = [];
  spotifySource._reset();
  cacheDb.get().exec("DELETE FROM spotify_anon;");
  Object.assign(config.spotify, { clientId: "cid", clientSecret: "csecret" });
});

const apiTrack = (id: string, name: string) => ({
  id,
  name,
  artists: [{ name: "가수" }],
  duration_ms: 201500,
  album: {
    name: "앨범",
    images: [
      { url: "https://i.scdn.co/small", height: 64 },
      { url: "https://i.scdn.co/big", height: 640 },
    ],
  },
  external_urls: { spotify: `https://open.spotify.com/track/${id}` },
});

const tokenRoute: Route = (url) => (url === "https://accounts.spotify.com/api/token" ? reply({ access_token: "T1", expires_in: 3600 }) : undefined);

// ── 공식 API ──────────────────────────────────────────────────────────

test("공식 API: 토큰을 한 번 받아 재사용하고, 곡을 표준 모양으로 바꾼다", async () => {
  routes = [tokenRoute, (url) => (url.startsWith("https://api.spotify.com/v1/tracks/") ? reply({ ...apiTrack(url.split("/").pop() ?? "", "곡"), external_ids: { isrc: " KRA401900001 " } }) : undefined)];

  const [a] = (await spotifySource.getCollection("https://open.spotify.com/track/aaa111")).tracks;
  await spotifySource.getCollection("https://open.spotify.com/track/bbb222");

  const tokenCalls = requests.filter((r) => new URL(r.url).hostname === "accounts.spotify.com");
  assert.equal(tokenCalls.length, 1, "토큰은 만료 전까지 재사용");
  assert.equal(tokenCalls[0].init.method, "POST");
  assert.equal(tokenCalls[0]?.init.headers?.Authorization, `Basic ${Buffer.from("cid:csecret").toString("base64")}`);
  assert.equal(tokenCalls[0].init.body, "grant_type=client_credentials");
  const trackCall = requests.find((r) => r.url.endsWith("/tracks/aaa111"));
  assert.equal(trackCall?.init.headers?.Authorization, "Bearer T1");
  assert.deepEqual(a, { title: "곡", artist: "가수", album: "앨범", pageUrl: "https://open.spotify.com/track/aaa111", requestKey: "https://open.spotify.com/track/aaa111", duration: 201, thumbnail: "https://i.scdn.co/big", platform: "spotify", id: "aaa111", requestMeta: { spotify: { id: "aaa111", releaseDate: null, title: "곡", artists: ["가수"], album: "앨범", isrc: "KRA401900001" } } });
});

// 익명 GraphQL의 곡, 앨범(getTrack, getAlbum). 가짜 쿼리로 넘긴다(익명 토큰, 상태는 아래 테스트들이 본다)
const gqlTrack = (id: string, name: string) => ({ uri: `spotify:track:${id}`, name, duration: { totalMilliseconds: 201500 }, artists: { items: [{ profile: { name: "가수" } }] } });
const anonQuery = (seen: Array<[string, Record<string, unknown>]>) => async (op: string, _hash: string, vars: Record<string, unknown>) => {
  seen.push([op, vars]);
  if (op === "getTrack") return String(vars.uri).endsWith(":gone") ? { trackUnion: { __typename: "NotFound" } } : { trackUnion: { ...gqlTrack(String(vars.uri).split(":").pop() ?? "", "익명 곡"), firstArtist: { items: [{ profile: { name: "가수" } }] }, otherArtists: { items: [{ profile: { name: "피처링" } }] }, albumOfTrack: { name: "앨범", coverArt: { sources: [{ url: "https://i.scdn.co/big", height: 640 }] }, date: { isoString: "2003-06-02T00:00:00Z" } } } };
  if (op === "getAlbum") {
    const all = Array.from({ length: 7 }, (_, i) => ({ track: gqlTrack(`t${i}`, `수록곡 ${i}`) }));
    const offset = Number(vars.offset);
    return { albumUnion: { name: "앨범", coverArt: { sources: [{ url: "https://i.scdn.co/cover", height: 640 }] }, tracksV2: { totalCount: all.length, items: all.slice(offset, offset + Number(vars.limit)) } } };
  }
  throw new Error(`모르는 쿼리 ${op}`);
};

test("키가 없으면 곡, 앨범도 익명 GraphQL로 연다(공식 API는 호출하지 않는다)", async () => {
  Object.assign(config.spotify, { clientId: null, clientSecret: null });
  const seen: Array<[string, Record<string, unknown>]> = [];
  const [t] = (await spotifySource.getCollection("https://open.spotify.com/track/e1", undefined, { query: anonQuery(seen) })).tracks;
  assert.deepEqual(t, { title: "익명 곡", artist: "가수, 피처링", album: "앨범", pageUrl: "https://open.spotify.com/track/e1", requestKey: "https://open.spotify.com/track/e1", duration: 201, thumbnail: "https://i.scdn.co/big", platform: "spotify", id: "e1", requestMeta: { spotify: { id: "e1", releaseDate: "2003-06-02", title: "익명 곡", artists: ["가수", "피처링"], album: "앨범", isrc: null } } });

  const part = await spotifySource.getCollection("https://open.spotify.com/album/al1", { offset: 2, limit: 3 }, { query: anonQuery(seen) });
  assert.deepEqual(
    part.tracks.map((x) => [x.title, x.album, x.thumbnail]),
    [
      ["수록곡 2", "앨범", "https://i.scdn.co/cover"],
      ["수록곡 3", "앨범", "https://i.scdn.co/cover"],
      ["수록곡 4", "앨범", "https://i.scdn.co/cover"],
    ],
  );
  assert.deepEqual([part.total, part.nextOffset], [7, 5]);
  assert.deepEqual(
    seen.map(([op, vars]) => [op, vars.uri]),
    [
      ["getTrack", "spotify:track:e1"],
      ["getAlbum", "spotify:album:al1"],
    ],
  );
  assert.equal(requests.length, 0, "공식 API 토큰도 받지 않는다");
});

test("키가 틀려 토큰을 못 받으면(401) 운영자 로그에 남기고 익명 GraphQL로 넘어간다. 없는 곡은 없음이다", async () => {
  routes = [(url) => (url === "https://accounts.spotify.com/api/token" ? reply({ error: "invalid_client" }, { status: 401 }) : undefined)];
  const from = sink.buffer.length;
  const seen: Array<[string, Record<string, unknown>]> = [];
  const [t] = (await spotifySource.getCollection("https://open.spotify.com/track/e2", undefined, { query: anonQuery(seen) })).tracks;
  assert.equal(t.title, "익명 곡");
  assert.ok(sink.buffer.slice(from).some((e) => e.level === "warn" && /키가 틀림/.test(e.text)));
  assert.deepEqual(await spotifySource.getCollection("https://open.spotify.com/track/gone", undefined, { query: anonQuery(seen) }), { tracks: [], total: null, nextOffset: null });
});

test("가수 인기곡: 키가 있어도 공식 API를 호출하지 않고 익명 GraphQL로 받는다", async () => {
  // GraphQL 쿼리는 가짜로 넘긴다(익명 토큰, 상태는 아래 테스트들이 본다)
  const query = async (op: string, _hash: string, vars: Record<string, unknown>) => {
    assert.equal(op, "queryArtistOverview");
    assert.equal(vars.uri, "spotify:artist:ar1");
    return { artistUnion: { discography: { topTracks: { items: [{ track: { uri: "spotify:track:g1", name: "인기곡", artists: { items: [{ profile: { name: "가수" } }] }, duration: { totalMilliseconds: 90000 } } }] } } } };
  };
  routes = [tokenRoute, () => reply({}, { status: 404 })];
  const list = await spotifySource.getCollection("https://open.spotify.com/artist/ar1", undefined, { query });
  assert.deepEqual(
    list.tracks.map((t) => [t.title, t.pageUrl, t.duration]),
    [["인기곡", "https://open.spotify.com/track/g1", 90]],
  );
  assert.equal(requests.filter((r) => r.url.startsWith("https://api.spotify.com/")).length, 0);
});

// 모든 경로가 실패하면 빈 결과 대신 예외를 던진다(빈 결과면 원인 없이 "결과 없음"으로만 보임)
test("모든 경로가 실패하면 마지막 오류를 던진다. 없는 앨범(404)은 없음이다(익명 GraphQL로 다시 조회하지 않는다)", async () => {
  routes = [tokenRoute, () => reply({}, { status: 503 })];
  const failing = async () => {
    throw new Error("GraphQL 503");
  };
  const from = sink.buffer.length;
  await assert.rejects(spotifySource.getCollection("https://open.spotify.com/album/al1", undefined, { query: failing }), /GraphQL 503/);
  const lines = sink.buffer.slice(from).map((e) => `${e.level} ${e.text}`);
  assert.ok(
    lines.some((l) => l.startsWith("warn") && l.includes("주 경로 실패")),
    lines.join("\n"),
  );

  routes = [tokenRoute, () => reply({}, { status: 404 })];
  assert.deepEqual(await spotifySource.getCollection("https://open.spotify.com/album/al2", undefined, { query: failing }), { tracks: [], total: null, nextOffset: null });
});

test("모르는 주소는 요청 없이 빈 결과", async () => {
  assert.deepEqual(await spotifySource.getCollection("https://open.spotify.com/show/x"), { tracks: [], total: null, nextOffset: null });
  assert.equal(requests.length, 0);
});

// ── 익명 GraphQL: 상태, 토큰, 쿼리 ───────────────────────────────────

const HOME = `<script id="appServerConfig" type="text">${Buffer.from(JSON.stringify({ clientVersion: "9.9.9" })).toString("base64")}</script><script src="https://open.spotifycdn.com/cdn/build/web-player/web-player.abc123.js"></script>`;
const BUNDLE = `x={secret:'s3cr\\'et',version:12};"fetchPlaylist","query","${"a".repeat(64)}";"queryArtistOverview","query","${"b".repeat(64)}"`;

const anonRoutes = ({ tokenStatus = [200] } = {}): Route[] => {
  let mint = 0;
  return [
    (url) => (url === "https://open.spotify.com/" ? reply(HOME, { cookies: ["sp_t=abc; Path=/", "sp_landing=x; Path=/"] }) : undefined),
    (url) => (url.includes("web-player.abc123.js") ? reply(BUNDLE) : undefined),
    (url) => (url === "https://open.spotify.com/api/server-time" ? reply({ serverTime: 1700000000 }) : undefined),
    (url) => {
      if (!url.startsWith("https://open.spotify.com/api/token?")) return undefined;
      const status = tokenStatus[Math.min(mint++, tokenStatus.length - 1)];
      return status === 200 ? reply({ accessToken: `A${mint}`, accessTokenExpirationTimestampMs: Date.now() + 3600000 }) : reply({}, { status });
    },
  ];
};

test("익명 상태: 홈, 번들에서 버전, secret, 해시를 추출해 DB에 남기고, 다음에는 메모리에서", async () => {
  routes = anonRoutes();

  const state = await graphql._ensureState(false);

  assert.equal(state.clientVersion, "9.9.9");
  assert.deepEqual(state.secrets, [{ secret: "s3cr'et", version: 12 }]);
  assert.equal(state.hashes.fetchPlaylist, "a".repeat(64));
  assert.equal(state.hashes.queryArtistOverview, "b".repeat(64));
  const saved = externalCaches.getSpotifyAnonState();
  assert.equal(saved?.clientVersion, "9.9.9");

  const before = requests.length;
  await graphql._ensureState(false);
  assert.equal(requests.length, before, "12시간 안에는 다시 안 받는다");

  spotifySource._reset(); // 프로세스를 다시 시작한 것처럼
  await graphql._ensureState(false);
  assert.equal(requests.length, before, "프로세스를 다시 실행해도 DB에 남은 것이 새것이면 그것을 쓴다");
});

const down = (): Route[] => [
  () => {
    throw new Error("네트워크 끊김");
  },
];

test("익명 상태: 추출이 실패하면 저장값, 그것도 없으면 예외를 던진다(코드에 박힌 값으로 돌지 않는다)", async () => {
  routes = down();
  await assert.rejects(graphql._ensureState(true), /익명 상태 받기 실패: 네트워크 끊김/);
  assert.equal(externalCaches.getSpotifyAnonState(), null);

  routes = anonRoutes();
  await graphql._ensureState(false);
  spotifySource._reset(); // 프로세스를 다시 시작한 것처럼. 저장값은 DB에만
  routes = down();
  const state = await graphql._ensureState(true);
  assert.deepEqual(state.secrets, [{ secret: "s3cr'et", version: 12 }], "DB에 남은 값");
});

test("익명 상태: 홈, 번들이 오류이거나 secret이 없으면 추출 실패다. 저장값을 새것으로 덮지 않는다", async () => {
  routes = [() => reply("", { status: 500 })];
  await assert.rejects(graphql._ensureState(true), /홈 500/);
  assert.equal(externalCaches.getSpotifyAnonState(), null, "실패를 새 값으로 적지 않는다");

  const home = (url: string) => (url === "https://open.spotify.com/" ? reply(HOME) : undefined);
  routes = [home, (url) => (url.includes("web-player") ? reply("", { status: 404 }) : undefined)];
  await assert.rejects(graphql._ensureState(true), /번들 404/);
  routes = [home, (url) => (url.includes("web-player") ? reply("아무것도 없는 번들") : undefined)];
  await assert.rejects(graphql._ensureState(true), /secret을 찾지 못함/);
  routes = [() => reply("<html>번들 주소 없음</html>")];
  await assert.rejects(graphql._ensureState(true), /번들 주소가 없음/);

  routes = anonRoutes();
  const fresh = await graphql._ensureState(true);
  routes = [() => reply("", { status: 500 })];
  const kept = await graphql._ensureState(true);
  assert.equal(kept.fetchedAt, fresh.fetchedAt, "저장값을 그대로 쓴다(새것으로 치지 않는다)");
});

test("익명 상태: 추출에 실패하면 한동안 다시 추출하지 않는다. 토큰, 해시 오류의 강제 추출은 예외", async () => {
  routes = anonRoutes();
  await graphql._ensureState(false);
  if (graphql._state) graphql._state.fetchedAt = 0; // 낡았다

  routes = down();
  await graphql._ensureState(false);
  const afterFail = requests.length;
  await graphql._ensureState(false);
  assert.equal(requests.length, afterFail, "쉬는 동안은 저장값으로");
  await graphql._ensureState(true);
  assert.equal(requests.length, afterFail + 1, "강제 추출은 쉬지 않는다");
});

test("익명 상태: 번들에서 못 찾은 해시는 직전 값을 두고, 아예 없으면 그 쿼리만 실패한다", async () => {
  routes = anonRoutes();
  await graphql._ensureState(false);

  const onlyPlaylist = `x={secret:'s3cr\\'et',version:12};"fetchPlaylist","query","${"c".repeat(64)}"`;
  const withBundle = (bundle: string): Route[] => [(url) => (url === "https://open.spotify.com/" ? reply(HOME) : undefined), (url) => (url.includes("web-player") ? reply(bundle) : undefined)];
  routes = withBundle(onlyPlaylist);
  const next = await graphql._ensureState(true);
  assert.equal(next.hashes.fetchPlaylist, "c".repeat(64), "찾은 것은 새 값");
  assert.equal(next.hashes.queryArtistOverview, "b".repeat(64), "못 찾은 것은 직전 값");

  spotifySource._reset();
  cacheDb.get().exec("DELETE FROM spotify_anon;");
  routes = [...withBundle(onlyPlaylist), ...anonRoutes().slice(2)];
  await assert.rejects(graphql._query("queryArtistOverview", "queryArtistOverview", {}), /queryArtistOverview 해시가 없음/);
});

test("익명 토큰: 홈의 쿠키와 서버 시각으로 TOTP를 만들어 받고, 만료 전까지 재사용", async () => {
  routes = anonRoutes();

  const tok = await graphql._token();
  await graphql._token();

  assert.equal(tok, "A1");
  const mints = requests.filter((r) => r.url.startsWith("https://open.spotify.com/api/token?"));
  assert.equal(mints.length, 1);
  const qs = new URL(mints[0].url).searchParams;
  const key = deriveKey("s3cr'et");
  assert.equal(qs.get("totpVer"), "12");
  assert.equal(qs.get("totpServer"), totp(key, 1700000000 * 1000));
  assert.equal(qs.get("reason"), "init");
  assert.equal(mints[0]?.init.headers?.Cookie, "sp_t=abc; sp_landing=x");
  assert.equal(mints[0]?.init.headers?.["App-Platform"], "WebPlayer");
});

test("익명 토큰: 400, 403이면 secret을 다시 추출해 한 번 더", async () => {
  routes = anonRoutes({ tokenStatus: [403, 200] });

  assert.equal(await graphql._token(), "A2");
  const bundles = requests.filter((r) => r.url.includes("web-player.abc123.js"));
  assert.equal(bundles.length, 2, "처음 한 번 + 다시 추출 한 번");
});

test("익명 토큰: 그 밖의 실패는 그대로 던진다", async () => {
  routes = anonRoutes({ tokenStatus: [500] });
  await assert.rejects(graphql._token(), /익명 토큰 500/);
});

test("GraphQL 쿼리: 파트너 헤더와 저장된 해시로 보낸다. 해시가 만료됐으면 다시 추출해 한 번 더", async () => {
  let attempts = 0;
  routes = [
    ...anonRoutes(),
    (url, init) => {
      if (url !== "https://api-partner.spotify.com/pathfinder/v2/query") return undefined;
      attempts += 1;
      return attempts === 1 ? reply({ errors: [{ message: "PersistedQueryNotFound" }] }) : reply({ data: { ok: JSON.parse(init.body ?? "{}").operationName } });
    },
  ];

  const data = await graphql._query("fetchPlaylist", "fetchPlaylist", { uri: "spotify:playlist:p" });

  assert.deepEqual(data, { ok: "fetchPlaylist" });
  const q = requests.filter((r) => r.url.includes("api-partner"));
  assert.equal(q.length, 2);
  const body = JSON.parse(q[0]?.init.body ?? "{}");
  assert.equal(body.extensions.persistedQuery.sha256Hash, "a".repeat(64));
  assert.deepEqual(body.variables, { uri: "spotify:playlist:p" });
  assert.equal(q[0]?.init.headers?.Authorization, "Bearer A1");
  assert.equal(q[0]?.init.headers?.["Spotify-App-Version"], "9.9.9");
});

test("GraphQL 쿼리: 다른 오류와 JSON이 아닌 응답은 예외를 던진다", async () => {
  routes = [...anonRoutes(), (url) => (url.includes("api-partner") ? reply({ errors: [{ message: "Forbidden" }] }) : undefined)];
  await assert.rejects(graphql._query("fetchPlaylist", "fetchPlaylist", {}), /Forbidden/);

  graphql._anonToken = null;
  routes = [...anonRoutes(), (url) => (url.includes("api-partner") ? reply("<html>", { status: 502 }) : undefined)];
  await assert.rejects(graphql._query("fetchPlaylist", "fetchPlaylist", {}), /GraphQL 응답 파싱 실패 502/);
});

// 표시 문구("알 수 없는 아티스트")를 필드에 넣으면 자동재생 필터를 지나 매칭 검색어가 된다
test("가수가 없는 곡은 가수 필드를 비워 둔다(표시 문구는 그릴 때)", () => {
  const { normApiTrack } = spotifySource._internals;
  const t = normApiTrack({ id: "x", name: "곡", artists: [], duration_ms: 1000, album: { name: "앨범", images: [] }, external_urls: { spotify: "https://open.spotify.com/track/x" } });
  assert.equal(t?.artist, undefined);
});

// ── 곡 검색 ──

// 검색 화면 청크를 찾는 표(청크 이름, 청크 해시)가 든 번들과 그 청크
const SEARCH_BUNDLE = `${BUNDLE};a={77:"xpui-routes-search",78:"other"};b={76:"0000aaaa",77:"1234abcd"}`;
const SEARCH_CHUNK_URL = "https://open.spotifycdn.com/cdn/build/web-player/xpui-routes-search.1234abcd.js";
const searchRoutes = ({ chunk = reply(`"searchTracks","query","${"d".repeat(64)}"`) } = {}): Route[] => [(url) => (url.includes("web-player.abc123.js") ? reply(SEARCH_BUNDLE) : undefined), (url) => (url === SEARCH_CHUNK_URL ? chunk : undefined), ...anonRoutes()];
const searchAnswer = (names: string[]) => reply({ data: { searchV2: { tracksV2: { items: names.map((name, i) => ({ item: { data: { uri: `spotify:track:${String(i).repeat(22)}`, name, artists: { items: [{ profile: { name: "가수" } }] }, duration: { totalMilliseconds: 236000 }, albumOfTrack: { name: "앨범", coverArt: { sources: [] } } } } })) } } } });

test("익명 상태: 곡 검색 해시는 번들의 표로 찾은 검색 화면 청크에서 추출한다", async () => {
  routes = searchRoutes();
  const state = await graphql._ensureState(false);
  assert.equal(state.hashes.searchTracks, "d".repeat(64));
  assert.equal(state.hashes.fetchPlaylist, "a".repeat(64));
});

test("익명 상태: 검색 청크를 못 받으면 warn 하고 나머지 해시는 그대로, 검색 해시는 직전 값", async () => {
  routes = searchRoutes();
  await graphql._ensureState(false);
  const from = sink.buffer.length;
  routes = searchRoutes({ chunk: reply("", { status: 404 }) });
  const next = await graphql._ensureState(true);
  assert.equal(next.hashes.searchTracks, "d".repeat(64), "직전 값");
  assert.equal(next.hashes.fetchPlaylist, "a".repeat(64));
  assert.ok(sink.buffer.slice(from).some((e) => e.level === "warn" && e.text.startsWith("곡 검색 해시 추출 실패(직전 값 사용): 검색 청크 404")));
});

test("익명 상태와 토큰: 동시에 온 요청은 한 번만 추출하고 한 번만 받는다", async () => {
  routes = searchRoutes();
  await Promise.all([graphql._ensureState(false), graphql._ensureState(false), graphql._token(), graphql._token()]);
  assert.equal(requests.filter((r) => r.url.includes("web-player.abc123.js")).length, 1);
  assert.equal(requests.filter((r) => r.url.startsWith("https://open.spotify.com/api/token?")).length, 1);
});

test("곡 검색: searchTracks로 조회하고 곡 형식으로 바꾼다. 같은 검색어는 기억에서", async () => {
  routes = [...searchRoutes(), (url) => (url.includes("api-partner") ? searchAnswer(["閃光", "閃光 (Live)"]) : undefined)];
  const tracks = await spotifySource.searchTracks(" 閃光 ");
  assert.deepEqual(
    tracks.map((t) => [t.title, t.artist, t.duration, t.pageUrl, t.platform]),
    [
      ["閃光", "가수", 236, `https://open.spotify.com/track/${"0".repeat(22)}`, "spotify"],
      ["閃光 (Live)", "가수", 236, `https://open.spotify.com/track/${"1".repeat(22)}`, "spotify"],
    ],
  );
  const body = JSON.parse(requests.find((r) => r.url.includes("api-partner"))?.init.body ?? "{}");
  assert.equal(body.operationName, "searchTracks");
  assert.equal(body.variables.searchTerm, "閃光");
  assert.equal(body.extensions.persistedQuery.sha256Hash, "d".repeat(64));

  const asked = requests.length;
  assert.equal((await spotifySource.searchTracks("閃光"))[0].title, "閃光");
  assert.equal(requests.length, asked);
  assert.equal(spotifySource.rememberedTracks("閃光")?.length, 2);
  assert.equal(spotifySource.rememberedTracksPrefix("閃光 l")?.length, 2);
  assert.equal(spotifySource.rememberedTrack("1".repeat(22))?.title, "閃光 (Live)");
});

test("곡 검색 준비: 상태가 메모리에 없으면 거짓이고 뒤에서 준비를 시작한다. 준비되면 참", async () => {
  routes = searchRoutes();
  assert.equal(spotifySource.searchReady(), false);
  await graphql._ensureState(false);
  assert.equal(spotifySource.searchReady(), true);
  assert.equal(requests.filter((r) => r.url.includes("web-player.abc123.js")).length, 1, "준비는 한 번");
});

test("곡 검색 준비: 검색 해시가 없는 상태는 추출한 지 10분이 지났으면 다시 추출한다(방금 추출한 것은 다시 추출하지 않는다)", async () => {
  routes = anonRoutes(); // 검색 청크가 없는 번들
  await graphql._ensureState(false);
  assert.equal(spotifySource.searchReady(), false);
  const bundles = () => requests.filter((r) => r.url.includes("web-player.abc123.js")).length;
  await graphql._ensureState(false);
  assert.equal(bundles(), 1, "방금 추출했으면 검색 해시가 없어도 다시 추출하지 않는다");

  graphql._state = { ...graphql._state!, fetchedAt: Date.now() - 10 * 60_000 - 1 };
  routes = searchRoutes();
  assert.equal(spotifySource.searchReady(), false, "뒤에서 다시 추출 시작");
  await graphql._ensureState(false);
  assert.equal(bundles(), 2);
  assert.equal(spotifySource.searchReady(), true);
});

// ── 익명 토큰 관리 ──

const mints = () => requests.filter((r) => r.url.startsWith("https://open.spotify.com/api/token?")).length;

test("익명 토큰: 받은 토큰은 저장해 두고, 다시 시작해도 만료 전이면 그대로 쓴다. 상태를 다시 추출해도 토큰은 남는다", async () => {
  routes = anonRoutes();
  assert.equal(await graphql._token(), "A1");
  spotifySource._reset(); // 다시 시작
  assert.equal(await graphql._token(), "A1");
  assert.equal(mints(), 1);
  await graphql._ensureState(true);
  assert.equal(externalCaches.getSpotifyAnonToken()?.value, "A1", "상태를 덮어써도 토큰은 남는다");
  assert.equal(externalCaches.getSpotifyAnonState()?.token, undefined, "상태에는 토큰을 담지 않는다");
});

test("익명 토큰: 만료 시각까지는 곧 만료여도 다시 받지 않고, 지나면 새로 받아 저장한다", async () => {
  routes = anonRoutes();
  await graphql._ensureState(false); // 토큰은 상태 행에 저장된다
  externalCaches.setSpotifyAnonToken({ value: "SOON", expiresAt: Date.now() + 30_000 });
  spotifySource._reset();
  assert.equal(await graphql._token(), "SOON");
  assert.equal(await graphql._token(), "SOON");
  assert.equal(mints(), 0, "만료 전에 받으면 같은 토큰이 온다");

  externalCaches.setSpotifyAnonToken({ value: "GONE", expiresAt: Date.now() - 1 });
  spotifySource._reset();
  assert.equal(await graphql._token(), "A1");
  assert.equal(mints(), 1);
  assert.equal(externalCaches.getSpotifyAnonToken()?.value, "A1");
});

test("익명 토큰: 만료 뒤 받았는데 같은 토큰이 오면 다시 받지 않고 그것을 쓴다. 401로 버린 뒤에는 새로 받는다", async () => {
  const sameToken: Route = (url) => (url.startsWith("https://open.spotify.com/api/token?") ? reply({ accessToken: "OLD", accessTokenExpirationTimestampMs: Date.now() - 1 }) : undefined);
  routes = [sameToken, ...anonRoutes()];
  await graphql._ensureState(false);
  externalCaches.setSpotifyAnonToken({ value: "OLD", expiresAt: Date.now() - 1 });
  spotifySource._reset();
  assert.equal(await graphql._token(), "OLD");
  assert.equal(await graphql._token(), "OLD");
  assert.equal(mints(), 1, "같은 토큰이 왔으면 요청마다 받지 않는다");

  graphql._dropToken(); // 쿼리가 401을 받으면 버린다
  routes = anonRoutes();
  assert.equal(await graphql._token(), "A1");
  assert.equal(mints(), 2);
});

test("GraphQL 쿼리: 토큰이 거절(401)되면 버리고 새로 받아 한 번 더", async () => {
  let attempts = 0;
  routes = [
    ...anonRoutes(),
    (url) => {
      if (url !== "https://api-partner.spotify.com/pathfinder/v2/query") return undefined;
      attempts += 1;
      return attempts === 1 ? reply("", { status: 401 }) : reply({ data: { ok: true } });
    },
  ];
  assert.deepEqual(await graphql._query("fetchPlaylist", "fetchPlaylist", {}), { ok: true });
  assert.equal(mints(), 2);
  const sent = requests.filter((r) => r.url.includes("api-partner")).map((r) => r.init.headers?.Authorization);
  assert.deepEqual(sent, ["Bearer A1", "Bearer A2"]);
});

test("기동 준비: 저장해 둔 상태와 토큰이 쓸 만하면 아무것도 요청하지 않는다. 없으면 받아 둔다", async () => {
  routes = searchRoutes();
  await spotifySource.prepareAnonymous();
  assert.equal(mints(), 1);
  assert.equal(spotifySource.searchReady(), true);

  spotifySource._reset(); // 다시 시작
  requests.length = 0;
  await spotifySource.prepareAnonymous();
  assert.deepEqual(requests, [], "저장해 둔 것으로");
  assert.equal(spotifySource.searchReady(), true);
});
