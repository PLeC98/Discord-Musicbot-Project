// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// Spotify 소스. 링크 타입별로 두 경로를 쓴다.
//   track/album/artist → 운영자가 키를 넣었으면 공식 Web API(공유 HTTP 클라이언트, client credentials), 실패하거나 키가 없으면 익명 GraphQL
//   playlist           → 익명 GraphQL 전용(공식은 100곡 상한이라 사실상 불가)
//   곡 검색            → 익명 GraphQL 전용(/search 자동완성)
//
// 익명 경로는 웹플레이어의 공개 동작(TOTP → /api/token → api-partner/pathfinder)을 재현한다.
// 외부 코드를 옮기지 않고 번들에서 직접 밝혀낸 원리로 구현했다(LavaSrc, discord-player-spotify는 원리 교차 확인에만 참고).
// secret/해시/clientVersion은 DB에 캐시하고, TTL이 지나거나 실패하면 번들에서 다시 추출한다.

import crypto from "crypto";
import { parseSpotify } from "../rules/links.ts";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "spotify" });
import config from "../config/index.ts";
import * as externalCaches from "../store/external-caches.ts";
import { messageOf, codedError, codeOf } from "../rules/error-kind.ts";
import { httpFor } from "../infra/http.ts";
import { queryMemo } from "../infra/query-memo.ts";
import { repeatingFailure } from "../infra/repeating-failure.ts";
import type { KeyCheck } from "../rules/service-keys.ts";
import { PLAYLIST_ADD_DEFAULT } from "../rules/limits.ts";
import { L } from "../infra/log/text.ts";
import type { RequestMeta } from "../rules/listening.ts";
import { logTextError } from "../infra/log/log-text.ts";

// 바깥으로 나가는 요청은 공유 HTTP 클라이언트로 보낸다(호출한 결과가 남는다). 테스트는 useFetch로 가짜를 넘긴다(null이면 실제 fetch)
const http = httpFor("spotify");
const send = http.fetch;
const useFetch = http.useFetch;

// 응답의 형식. 여기서 읽는 필드만
type ApiImage = { url?: string; height?: number | null };
type ApiTrack = { id?: string; name?: string; duration_ms?: number; artists?: Array<{ name?: string }>; album?: { name?: string; images?: ApiImage[]; release_date?: string }; external_urls?: { spotify?: string }; external_ids?: { isrc?: string } };
type ApiAlbum = { name?: string; images?: ApiImage[]; release_date?: string; tracks?: { items?: ApiTrack[]; next?: string | null; total?: number } };
type ApiPage = { items?: ApiTrack[]; next?: string | null };
type GqlTrack = { id?: string; uri?: string; name?: string; trackDuration?: { totalMilliseconds?: number }; duration?: { totalMilliseconds?: number }; artists?: { items?: Array<{ profile?: { name?: string } }> }; albumOfTrack?: { name?: string; coverArt?: { sources?: ApiImage[] }; date?: GqlDate } };
/** 발매일. isoString이 없고 연도만 오는 응답이 있다 */
type GqlDate = { isoString?: string; year?: number };
type GqlPlaylist = { playlistV2?: { __typename?: string; content?: { totalCount?: number; items?: Array<{ itemV2?: { __typename?: string; data?: GqlTrack & { __typename?: string } } }> } } };
type GqlArtist = { artistUnion?: { discography?: { topTracks?: { items?: Array<{ track?: GqlTrack }> } } } };
type GqlArtistList = { items?: Array<{ profile?: { name?: string } }> };
/** getTrack의 곡. 가수는 firstArtist, otherArtists로 온다 */
type GqlTrackUnion = { trackUnion?: GqlTrack & { __typename?: string; firstArtist?: GqlArtistList; otherArtists?: GqlArtistList } };
type GqlSearch = { searchV2?: { tracksV2?: { items?: Array<{ item?: { data?: GqlTrack } }> } } };
type GqlAlbum = { albumUnion?: { __typename?: string; name?: string; coverArt?: { sources?: ApiImage[] }; date?: GqlDate; tracksV2?: { totalCount?: number; items?: Array<{ track?: GqlTrack }> } } };

/** 스포티파이 곡(두 경로 공통 출력). requestMeta는 청취 기록에만 남기는 요청 메타데이터(곡 id, 발매일, Spotify가 준 이름, ISRC) */
type SpotifyTrack = { title: string; artist?: string; album: string | null; pageUrl: string; requestKey: string; duration: number; thumbnail: string | null; platform: "spotify"; id?: string; requestMeta?: RequestMeta };
/** 여러 곡 출처의 한 구간. total은 모르면 null */
type Part = { tracks: SpotifyTrack[]; total: number | null; nextOffset: number | null };
type Range = { offset?: number; limit?: number };
/** auth: 받을 때 쓴 키(공식 API). 키가 바뀌면 버린다 */
type Token = { value: string; expiresAt: number; auth?: string };
/** 웹플레이어 번들에서 추출한 익명 상태 */
type AnonState = { secrets: Array<{ secret: string; version: number }>; hashes: Record<string, string>; clientVersion: string; fetchedAt: number };

const isTrack = (t: SpotifyTrack | null): t is SpotifyTrack => t !== null;

/** 요청 함수. get은 공식 API, query는 익명 GraphQL. 테스트가 가짜를 넘기는 곳(넘기지 않은 것은 실제 요청) */
type Net = { get: (path: string) => Promise<unknown>; query: (operationName: string, hashKey: string, variables: Record<string, unknown>) => Promise<unknown> };
// 실제 요청 함수. 아래 두 프로바이더의 것을 호출한다
const net = (over: Partial<Net> = {}): Net => ({ get: (p) => official._get(p), query: (op, hash, vars) => graphql._query(op, hash, vars), ...over });

const ua = () => config.userAgents.browser;
const API_BASE = "https://api.spotify.com/v1";
const PARTNER = "https://api-partner.spotify.com/pathfinder/v2/query";
const REFERER = "https://open.spotify.com/";
const htmlHeaders = () => ({ "User-Agent": ua(), "Accept-Language": "en" });

// 응답이 없으면 끊는다. 웹플레이어 번들은 수 MB라 따로 둔다.
const TIMEOUT_MS = 10000;
const BUNDLE_TIMEOUT_MS = 30000;

// 웹플레이어 버전(Spotify-App-Version 헤더). 홈에서 못 읽고 저장값도 없을 때만 쓴다. 헤더 값이라 기본을 둔다
const CLIENT_VERSION = "1.2.80.289.gd6b01cc3";
// secret, 해시는 코드에 두지 않는다. 늘 번들에서 추출하고 DB에 남긴다. 낡은 값을 코드에 두면 추출 실패를 가린다
const STATE_TTL_MS = 12 * 60 * 60 * 1000;
// 추출에 실패하면 이만큼은 다시 추출하지 않고 저장값을 쓴다. 스포티파이 쪽이 고장 났을 때 요청마다 번들(수 MB)을 다운로드하지 않게
const EXTRACT_RETRY_MS = 10 * 60 * 1000;
// 번들에서 해시를 추출하는 쿼리
const OPERATIONS = ["fetchPlaylist", "queryArtistOverview", "getTrack", "getAlbum"];
// 곡 검색 연산은 기본 번들이 아니라 검색 화면 청크에 있다
const SEARCH_CHUNK = "xpui-routes-search";
/** 검색 한 번에 받는 곡 수. 후보 10개보다 넉넉히 받는다(같은 녹음이 싱글, 앨범, 모음집에 실려 이름이 겹치는 것을 빼고도 채우게) */
const SEARCH_LIMIT = 20;
/** 같은 검색어를 다시 쓰는 시간(ms)과 기억하는 검색어 수 */
const SEARCH_MEMO_MS = 10 * 60_000;
const SEARCH_MEMO_MAX = 500;

// ── 정규화(두 경로 공통 출력) ──
function pickImageUrl(sources: ApiImage[] | null | undefined): string | null {
  if (!Array.isArray(sources) || !sources.length) return null;
  const withUrl = sources.filter((s): s is ApiImage & { url: string } => !!(s && s.url));
  if (!withUrl.length) return null;
  const sized = withUrl.filter((s): s is ApiImage & { url: string; height: number } => typeof s.height === "number" && s.height > 0);
  if (sized.length) return sized.sort((a, b) => b.height - a.height)[0].url;
  return (withUrl.find((s) => s.url.includes("0000b273")) || withUrl[withUrl.length - 1]).url; // 640px(0000b273) 우선
}

// 공식 API 곡 → SpotifyTrack. 앨범의 곡(SimplifiedTrack)은 album 필드가 없어 albumOverride로 앨범 정보를 넣는다.
function normApiTrack(t: ApiTrack | null | undefined, albumOverride?: { name?: string; images?: ApiImage[]; release_date?: string }): SpotifyTrack | null {
  if (!t || !t.name) return null;
  const album = albumOverride || t.album;
  const url = t.external_urls?.spotify || (t.id ? `https://open.spotify.com/track/${t.id}` : null);
  // 주소도 id도 없으면 가리킬 곳이 없다
  if (!url) return null;
  return {
    title: t.name,
    artist:
      (t.artists || [])
        .map((a) => a.name)
        .filter(Boolean)
        .join(", ") || undefined,
    album: album?.name || null,
    pageUrl: url,
    requestKey: url,
    duration: Math.floor((t.duration_ms || 0) / 1000),
    thumbnail: pickImageUrl(album?.images),
    platform: "spotify",
    id: t.id,
    requestMeta: apiMeta(t, album),
  };
}

// 청취 기록에 남길 곡 id, 앨범 발매일(공식 API는 문자열, GraphQL은 날짜나 연도), 곡 이름, ISRC(공식 API의 곡 응답에만 온다)
const spotifyMeta = (id: string | undefined, releaseDate: string | null | undefined, names: { title: string; artists: string[]; album: string | null }, isrc: string | null | undefined): RequestMeta => ({
  spotify: { id: id ?? null, releaseDate: releaseDate || null, title: names.title, artists: names.artists, album: names.album, isrc: isrc?.trim() || null },
});
const apiMeta = (t: ApiTrack, album: { name?: string; release_date?: string } | undefined) => spotifyMeta(t.id, album?.release_date, { title: t.name ?? "", artists: (t.artists || []).flatMap((a) => (a.name ? [a.name] : [])), album: album?.name || null }, t.external_ids?.isrc);
const gqlMeta = (id: string, d: GqlTrack) => spotifyMeta(id, gqlDate(d.albumOfTrack?.date), { title: d.name ?? "", artists: artistNames(d), album: d.albumOfTrack?.name || null }, null);
const gqlDate = (date: GqlDate | undefined) => date?.isoString?.slice(0, 10) ?? (date?.year ? String(date.year) : null);

// 가수 이름들. 없으면 비워 둔다(표시 문구는 그릴 때)
function artistsOf(d: GqlTrack) {
  return artistNames(d).join(", ") || undefined;
}
const artistNames = (d: GqlTrack) => (d.artists?.items || []).flatMap((a) => (a.profile?.name ? [a.profile.name] : []));

// GraphQL 곡 data(playlist item.itemV2.data / artist topTracks item.track) → SpotifyTrack.
function normGqlTrack(d: GqlTrack | null | undefined): SpotifyTrack | null {
  if (!d || !d.name) return null;
  const id = (d.uri || "").split(":").pop() || d.id;
  if (!id) return null;
  const url = `https://open.spotify.com/track/${id}`;
  const durMs = d.trackDuration?.totalMilliseconds ?? d.duration?.totalMilliseconds ?? 0;
  return {
    title: d.name,
    artist: artistsOf(d),
    album: d.albumOfTrack?.name || null, // GraphQL은 앨범명이 없을 수 있다(표시용)
    pageUrl: url,
    requestKey: url,
    duration: Math.floor(durMs / 1000),
    thumbnail: pickImageUrl(d.albumOfTrack?.coverArt?.sources),
    platform: "spotify",
    id,
    requestMeta: gqlMeta(id, d),
  };
}

/** 재생목록 한 페이지의 항목들 */
type GqlItems = NonNullable<NonNullable<NonNullable<GqlPlaylist["playlistV2"]>["content"]>["items"]>;

// 재생할 수 있는 곡만 남긴다(지역 제한, 삭제된 곡은 NotFound로 온다)
function playable(items: GqlItems) {
  const out: SpotifyTrack[] = [];
  for (const it of items) {
    const track = it.itemV2?.__typename === "TrackResponseWrapper" && it.itemV2.data?.__typename !== "NotFound" ? normGqlTrack(it.itemV2.data) : null;
    if (track) out.push(track);
  }
  return out;
}

// 앨범 한 페이지. 앨범 이름, 앨범아트는 곡에 없어 앨범의 것을 붙인다. 없는 앨범은 NotFound로 온다. count: 받은 항목 수(원본 위치를 센다)
async function albumPage(query: Net["query"], id: string, offset: number, limit: number) {
  const a = ((await query("getAlbum", "getAlbum", { uri: `spotify:album:${id}`, locale: "", offset, limit })) as GqlAlbum | null)?.albumUnion;
  if (!a || a.__typename === "NotFound") throw codedError("not-found", L.spotify.albumNotFound({ id }));
  const items = a.tracksV2?.items ?? [];
  const albumOfTrack = { name: a.name, coverArt: a.coverArt, date: a.date };
  const tracks = items.map((it) => (it.track ? normGqlTrack({ ...it.track, albumOfTrack }) : null)).filter(isTrack);
  return { tracks, count: items.length, total: a.tracksV2?.totalCount ?? null };
}

// 재생목록 한 페이지. 접근할 수 없으면 예외를 던진다
async function playlistPage(query: Net["query"], id: string, offset: number, limit: number) {
  const data = (await query("fetchPlaylist", "fetchPlaylist", { uri: `spotify:playlist:${id}`, offset, limit, enableWatchFeedEntrypoint: false })) as GqlPlaylist | null;
  const pl = data?.playlistV2;
  if (!pl || pl.__typename === "NotFound") throw codedError("unavailable-playlist", L.spotify.playlistNotFound());
  return { items: pl.content?.items || [], total: pl.content?.totalCount ?? null };
}

// ── TOTP (익명 토큰용) ──
function deriveKey(secretStr: string): Buffer {
  // 번들 로직: char ^ (i%33+9) → 숫자열 이어붙임 → UTF-8 바이트 = HMAC-SHA1 키
  return Buffer.from(
    secretStr
      .split("")
      .map((c, i) => c.charCodeAt(0) ^ ((i % 33) + 9))
      .join(""),
    "utf8",
  );
}
function totp(key: Buffer, timestampMs: number): string {
  let counter = Math.floor(timestampMs / 1000 / 30);
  const buf = Buffer.alloc(8);
  for (let i = 7; i >= 0; i--) {
    buf[i] = counter & 0xff;
    counter = Math.floor(counter / 256);
  }
  const h = crypto.createHmac("sha1", key).update(buf).digest();
  const o = h[19] & 0xf;
  const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(bin % 1e6).padStart(6, "0");
}

// 번들에서 secret 목록 추출 (문자열형 `secret:'...',version:N`). JS 이스케이프 해제.
function parseSecrets(js: string): Array<{ secret: string; version: number }> {
  const out: Array<{ secret: string; version: number }> = [];
  const re = /secret:(['"])((?:\\.|(?!\1).)*)\1,\s*version:(\d+)/g;
  let m;
  while ((m = re.exec(js))) out.push({ secret: m[2].replace(/\\(['"\\])/g, "$1"), version: Number(m[3]) });
  return out;
}

function partnerHeaders(tok: string, clientVersion: string | undefined) {
  return {
    Authorization: `Bearer ${tok}`,
    "Spotify-App-Version": clientVersion || CLIENT_VERSION,
    "App-Platform": "WebPlayer",
    Referer: REFERER,
    Origin: "https://open.spotify.com",
    Accept: "application/json",
    "User-Agent": ua(),
    "Content-Type": "application/json",
  };
}

// ── 공식 API 프로바이더 ──
const official = {
  _token: null as Token | null,

  async _accessToken(): Promise<string> {
    // 키가 없으면 라우팅이 호출하지 않는다(routesOf). 직접 호출한 것만 여기 닿는다
    if (!config.spotify.clientId || !config.spotify.clientSecret) throw codedError("spotify-failed", L.spotify.apiKeyMissing());
    const auth = Buffer.from(`${config.spotify.clientId}:${config.spotify.clientSecret}`).toString("base64");
    // 키를 바꿨으면 쥐고 있던 토큰을 버린다(옛 키로 받은 것이다)
    if (this._token && this._token.auth === auth && Date.now() < this._token.expiresAt - 60000) return this._token.value;
    const r = await send("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded", "User-Agent": ua() },
      body: "grant_type=client_credentials",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // 400, 401은 자격 증명이 틀린 것이다(운영자 설정). 라우팅이 익명 GraphQL로 넘기고 이 줄은 운영자 로그에 남는다
    if (!r.ok) throw codedError("spotify-failed", L.spotify.tokenIssueFailed({ status: r.status }));
    const j = (await r.json()) as { access_token: string; expires_in?: number };
    this._token = { value: j.access_token, expiresAt: Date.now() + (j.expires_in || 3600) * 1000, auth };
    return this._token.value;
  },

  async _get(path: string): Promise<unknown> {
    const tok = await this._accessToken();
    const url = path.startsWith("http") ? path : `${API_BASE}${path}`;
    const r = await send(url, { headers: { Authorization: `Bearer ${tok}`, "User-Agent": ua() }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    // 없는 곡, 앨범, 가수는 없음이다(resolveType). 요청 제한은 rate-limited 코드를 단다
    if (!r.ok) throw codedError(r.status === 404 ? "not-found" : r.status === 429 ? "rate-limited" : "spotify-failed", L.spotify.apiFailed({ status: r.status, path: path.slice(0, 40) }));
    return r.json();
  },

  async track(id: string, over: Partial<Net> = {}) {
    const n = normApiTrack((await net(over).get(`/tracks/${id}`)) as ApiTrack);
    return n ? [n] : [];
  },

  async album(id: string, { offset = 0, limit = PLAYLIST_ADD_DEFAULT }: Range = {}, over: Partial<Net> = {}): Promise<Part> {
    const { get } = net(over);
    const a = (await get(`/albums/${id}`)) as ApiAlbum; // 앨범 이름, 앨범아트는 여기에만 있다
    const albumMeta = { name: a.name, images: a.images, release_date: a.release_date };
    let items: ApiTrack[] = offset === 0 ? a.tracks?.items || [] : [];
    let next = offset === 0 ? a.tracks?.next : `/albums/${id}/tracks?offset=${offset}&limit=50`;
    while (next && items.length < limit) {
      const p = (await get(next)) as ApiPage;
      items = items.concat(p.items || []);
      next = p.next;
    }
    const part = items.slice(0, limit);
    return {
      tracks: part.map((t) => normApiTrack(t, albumMeta)).filter(isTrack),
      total: a.tracks?.total ?? null,
      nextOffset: offset + part.length,
    };
  },

  async artist(id: string, over: Partial<Net> = {}) {
    const a = (await net(over).get(`/artists/${id}/top-tracks`)) as { tracks?: ApiTrack[] }; // market은 생략해도 된다
    return (a.tracks || [])
      .slice(0, 10)
      .map((t) => normApiTrack(t))
      .filter(isTrack);
  },
};

// 검색 화면 청크의 searchTracks 해시. 청크 주소는 기본 번들의 청크 이름 표({번호:"xpui-routes-search"})와 해시 표({번호:"<8자>"})로 찾는다. 못 찾으면 예외를 던진다
async function searchChunkHash(js: string, bundleUrl: string): Promise<string> {
  const id = js.match(new RegExp(`(\\d+):"${SEARCH_CHUNK}"`))?.[1];
  const chunk = id ? js.match(new RegExp(`[,{]${id}:"([a-f0-9]{8})"`))?.[1] : undefined;
  if (!chunk) throw logTextError(L.spotify.searchChunkMissing());
  const res = await send(new URL(`${SEARCH_CHUNK}.${chunk}.js`, bundleUrl).href, { headers: { "User-Agent": ua() }, signal: AbortSignal.timeout(BUNDLE_TIMEOUT_MS) });
  if (!res.ok) throw logTextError(L.spotify.searchChunkStatus({ status: res.status }));
  const hash = (await res.text()).match(/"searchTracks","query","([0-9a-f]{64})"/)?.[1];
  if (!hash) throw logTextError(L.spotify.searchHashMissing());
  return hash;
}

// 검색 해시만 따로 받는다(해시 표에 더할 것). 실패해도 나머지(재생목록 등)는 그대로 쓰고 검색 해시는 직전 값을 둔다(빈 표)
async function searchHash(js: string, bundleUrl: string, previous: AnonState | null): Promise<Record<string, string>> {
  try {
    return { searchTracks: await searchChunkHash(js, bundleUrl) };
  } catch (e) {
    log.warn(L.spotify.searchHashFailed({ kept: Boolean(previous?.hashes.searchTracks), error: messageOf(e) }));
    return {};
  }
}

// ── 익명 GraphQL 프로바이더 ──
const graphql = {
  _anonToken: null as Token | null,
  _state: null as AnonState | null,
  _failedAt: 0,

  // 추출하지 않고 쓸 수 있는 상태. 없으면 null(추출한다)
  _reusable(forceRefresh: boolean, usable: AnonState | null): AnonState | null {
    if (forceRefresh || !usable) return null;
    const age = Date.now() - usable.fetchedAt;
    // 검색 해시가 없으면 추출한 지 10분이 지난 뒤 다시 추출한다. 다른 해시는 쓰다가 만료로 실패하면 그 자리에서 다시 추출하지만,
    // 자동완성은 추출을 기다리지 않아 그대로 두면 다음 추출(12시간)까지 검색을 못 쓴다
    const searchMissing = !usable.hashes.searchTracks && age >= EXTRACT_RETRY_MS;
    if (age < STATE_TTL_MS && !searchMissing) return usable;
    // 방금 추출에 실패했으면 쉬는 동안은 저장값을 쓴다. 토큰, 해시 오류로 호출한 강제 추출은 쉬지 않는다
    return Date.now() - this._failedAt < EXTRACT_RETRY_MS ? usable : null;
  },

  _ensuring: null as { forced: boolean; run: Promise<AnonState> } | null,

  // 함께 온 요청은 도는 것 하나를 기다린다(동시에 추출하지 않게). 강제 추출은 강제로 도는 것만 함께 기다린다
  _ensureState(forceRefresh: boolean): Promise<AnonState> {
    if (this._ensuring && (this._ensuring.forced || !forceRefresh)) return this._ensuring.run;
    const run: Promise<AnonState> = this._ensureStateNow(forceRefresh).finally(() => {
      if (this._ensuring?.run === run) this._ensuring = null;
    });
    this._ensuring = { forced: forceRefresh, run };
    return run;
  },

  async _ensureStateNow(forceRefresh: boolean): Promise<AnonState> {
    const stored = this._state ?? (externalCaches.getSpotifyAnonState() as AnonState | null); // 이 모듈이 저장한 형식
    const usable = stored?.secrets?.length ? stored : null;
    const reused = this._reusable(forceRefresh, usable);
    if (reused) return (this._state = reused);
    try {
      const extracted = await this._extract(usable);
      this._state = { ...extracted, fetchedAt: Date.now() };
      this._failedAt = 0;
      externalCaches.setSpotifyAnonState(extracted);
    } catch (e) {
      this._failedAt = Date.now();
      if (!usable) throw logTextError(L.spotify.anonStateFailed({ error: messageOf(e) }), { cause: e });
      log.warn({ tags: ["fallback"] }, L.spotify.anonStateExtractFailed({ error: messageOf(e) }));
      this._state = usable;
    }
    return this._state;
  },

  // 홈과 웹플레이어 번들에서 추출한다. 응답이 오류이거나 secret을 못 찾으면 예외를 던진다(호출부가 저장값으로 넘어간다).
  // 못 찾은 해시는 직전 값을 둔다. 그 쿼리만 해시 만료로 실패해 다시 추출하게 된다
  async _extract(previous: AnonState | null = null): Promise<Omit<AnonState, "fetchedAt">> {
    const homeRes = await send("https://open.spotify.com/", { headers: htmlHeaders(), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!homeRes.ok) throw logTextError(L.spotify.homeStatus({ status: homeRes.status }));
    const home = await homeRes.text();
    let clientVersion = previous?.clientVersion || CLIENT_VERSION;
    const cfg = home.match(/id="appServerConfig"[^>]*>([^<]+)</);
    if (cfg) {
      try {
        clientVersion = JSON.parse(Buffer.from(cfg[1], "base64").toString()).clientVersion || clientVersion;
      } catch (e) {
        // 버전을 못 읽으면 직전 값
        log.warn(L.spotify.clientVersionReadFailed({ clientVersion, error: messageOf(e) }));
      }
    }
    const scriptUrl = (home.match(/https:\/\/[^"']*\/web-player\.[a-f0-9]+\.js/) || [])[0];
    if (!scriptUrl) throw logTextError(L.spotify.bundleUrlMissing());
    const jsRes = await send(scriptUrl, { headers: { "User-Agent": ua() }, signal: AbortSignal.timeout(BUNDLE_TIMEOUT_MS) });
    if (!jsRes.ok) throw logTextError(L.spotify.bundleStatus({ status: jsRes.status }));
    const js = await jsRes.text();
    const secrets = parseSecrets(js);
    if (!secrets.length) throw logTextError(L.spotify.bundleSecretMissing());
    const hashes = { ...previous?.hashes };
    for (const name of OPERATIONS) {
      const found = js.match(new RegExp(`"${name}","query","([0-9a-f]{64})"`));
      if (found) hashes[name] = found[1];
    }
    return { secrets, hashes: { ...hashes, ...(await searchHash(js, scriptUrl, previous)) }, clientVersion };
  },

  async _mintToken(): Promise<{ accessToken: string; accessTokenExpirationTimestampMs?: number }> {
    const state = await this._ensureState(false);
    const home = await send("https://open.spotify.com/", { headers: htmlHeaders(), signal: AbortSignal.timeout(TIMEOUT_MS) });
    const cookies = (home.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).join("; ");
    const stJson = (await send("https://open.spotify.com/api/server-time", { headers: { ...htmlHeaders(), Cookie: cookies, Referer: REFERER }, signal: AbortSignal.timeout(TIMEOUT_MS) }).then((r) => r.json())) as { serverTime?: unknown };
    const serverSec = Number(stJson.serverTime) || Math.floor(Date.now() / 1000);
    const { secret, version } = state.secrets[0];
    const key = deriveKey(secret);
    const qs = new URLSearchParams({ reason: "init", productType: "web-player", totp: totp(key, Date.now()), totpServer: totp(key, serverSec * 1000), totpVer: String(version) });
    const r = await send(`https://open.spotify.com/api/token?${qs.toString()}`, { headers: { ...htmlHeaders(), Cookie: cookies, Referer: REFERER, "App-Platform": "WebPlayer" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) throw Object.assign(logTextError(L.spotify.anonTokenStatus({ status: r.status })), { status: r.status });
    return (await r.json()) as { accessToken: string; accessTokenExpirationTimestampMs?: number };
  },

  _minting: null as Promise<string> | null,
  _tokenLoaded: false,
  // 만료 뒤 다시 받았는데 쥐고 있던 것과 같은 토큰이 왔다(봇 시계가 빠르거나 스포티파이가 아직 그것을 준다). 그 토큰은 401이 날 때까지 쓴다
  _sameAgain: null as string | null,

  // 쥐고 있는 토큰. 처음 한 번은 저장해 둔 것을 읽는다(다시 시작해도 만료 전이면 그대로 쓴다)
  _heldToken(): Token | null {
    if (!this._anonToken && !this._tokenLoaded) {
      this._tokenLoaded = true;
      this._anonToken = externalCaches.getSpotifyAnonToken();
    }
    return this._anonToken;
  },

  // 만료 시각까지 쓰고 지나면 새로 받는다. 만료 전에 다시 받으면 스포티파이가 같은 토큰을 돌려주므로 미리 받지 않는다
  _token(): Promise<string> {
    const held = this._heldToken();
    if (held && (Date.now() < held.expiresAt || this._sameAgain === held.value)) return Promise.resolve(held.value);
    return this._renew();
  },

  // 새 토큰. 함께 온 요청은 받는 중인 것 하나를 기다린다
  _renew(): Promise<string> {
    const minting: Promise<string> = (this._minting ??= this._tokenNow().finally(() => {
      if (this._minting === minting) this._minting = null;
    }));
    return minting;
  },

  // 스포티파이가 거절한 토큰을 버린다. 다음 요청이 새로 받는다
  _dropToken() {
    this._anonToken = null;
    this._sameAgain = null;
    this._tokenLoaded = true;
    externalCaches.setSpotifyAnonToken(null);
  },

  async _tokenNow(): Promise<string> {
    let j;
    try {
      j = await this._mintToken();
    } catch (e) {
      const status = (e as { status?: unknown } | null)?.status;
      if (status === 400 || status === 403) {
        log.warn({ tags: ["retry"] }, L.spotify.anonTokenRetry({ status }));
        await this._ensureState(true);
        j = await this._mintToken();
      } else throw e;
    }
    const token = { value: j.accessToken, expiresAt: j.accessTokenExpirationTimestampMs || Date.now() + 3600000 };
    this._sameAgain = token.value === this._anonToken?.value ? token.value : null;
    this._anonToken = token;
    externalCaches.setSpotifyAnonToken(token);
    return token.value;
  },

  async _query(operationName: string, hashKey: string, variables: Record<string, unknown>): Promise<unknown> {
    const run = async () => {
      const state = await this._ensureState(false);
      // 번들에서 못 찾은 해시. 해시 만료와 같이 다시 추출하게 한다
      if (!state.hashes[hashKey]) throw Object.assign(logTextError(L.spotify.operationHashMissing({ hashKey })), { retry: "hash" });
      const tok = await this._token();
      const r = await send(PARTNER, { method: "POST", headers: partnerHeaders(tok, state.clientVersion), body: JSON.stringify({ operationName, variables, extensions: { persistedQuery: { version: 1, sha256Hash: state.hashes[hashKey] } } }), signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (r.status === 401) {
        this._dropToken();
        throw Object.assign(logTextError(L.spotify.anonTokenRejected()), { retry: "token" });
      }
      const text = await r.text();
      let j: { data?: unknown; errors?: Array<{ message?: string }> };
      try {
        j = JSON.parse(text);
      } catch {
        throw logTextError(L.spotify.graphqlParseFailed({ status: r.status }));
      }
      if (j.errors) {
        // 저쪽 문구가 없으면 우리 문구를 쓴다. 해시 만료는 저쪽 문구로만 알아본다
        const msg = j.errors[0]?.message || "";
        throw Object.assign(msg ? new Error(msg) : logTextError(L.spotify.graphqlError()), { retry: /persistedquery/i.test(msg) && /not.?found/i.test(msg) ? "hash" : null });
      }
      return j.data;
    };
    // 한 번만 재시도한다. 해시가 만료됐으면 다시 추출하고, 토큰이 거절됐으면(이미 버렸다) 새로 받는다
    try {
      return await run();
    } catch (e) {
      const retry = (e as { retry?: unknown } | null)?.retry;
      if (retry === "hash") {
        log.warn({ tags: ["retry"] }, L.spotify.hashExpired());
        await this._ensureState(true);
        return run();
      }
      if (retry === "token") {
        log.warn({ tags: ["retry"] }, L.spotify.anonTokenRejectedRetry());
        return run();
      }
      throw e;
    }
  },

  // offset부터 재생 가능한 곡을 limit개까지. 원본 위치는 임의 접근이라 어느 구간이든 요청 비용이 같다.
  async playlist(id: string, { offset = 0, limit = PLAYLIST_ADD_DEFAULT }: Range = {}, over: Partial<Net> = {}): Promise<Part> {
    const { query } = net(over);
    const PAGE = 100;
    const MAX_PAGES = 200; // 무한루프 가드
    const out: SpotifyTrack[] = [];
    let cursor = offset;
    let total: number | null = null;
    for (let page = 0; page < MAX_PAGES && out.length < limit; page++) {
      const want = Math.min(PAGE, limit - out.length);
      const page = await playlistPage(query, id, cursor, want);
      const items = page.items;
      if (total == null) total = page.total;
      out.push(...playable(items));
      // 재생할 수 없는 곡은 건너뛰므로 불러온 곡 수와 원본 위치가 어긋난다. 다음 위치는 원본 기준으로 센다
      cursor += items.length;
      if (items.length < want) break;
      if (total != null && cursor >= total) break;
    }
    return { tracks: out, total, nextOffset: cursor };
  },

  // 곡 하나. 없는 곡은 NotFound로 온다
  async track(id: string, over: Partial<Net> = {}) {
    const t = ((await net(over).query("getTrack", "getTrack", { uri: `spotify:track:${id}` })) as GqlTrackUnion | null)?.trackUnion;
    if (!t || t.__typename === "NotFound") throw codedError("not-found", L.spotify.trackNotFound({ id }));
    const n = normGqlTrack({ ...t, artists: { items: [...(t.firstArtist?.items ?? []), ...(t.otherArtists?.items ?? [])] } });
    return n ? [n] : [];
  },

  // 앨범의 offset부터 limit 곡을 불러온다. 스포티파이에서 지역 때문에 못 트는 곡(playability)도 넣는다. 소리는 유튜브에서 찾는다(공식 API도 market 없이 다 준다)
  async album(id: string, { offset = 0, limit = PLAYLIST_ADD_DEFAULT }: Range = {}, over: Partial<Net> = {}): Promise<Part> {
    const { query } = net(over);
    const PAGE = 50;
    const out: SpotifyTrack[] = [];
    let cursor = offset;
    let total: number | null = null;
    while (out.length < limit) {
      const want = Math.min(PAGE, limit - out.length);
      const page = await albumPage(query, id, cursor, want);
      total ??= page.total;
      out.push(...page.tracks);
      cursor += page.count;
      if (page.count < want || (total !== null && cursor >= total)) break;
    }
    return { tracks: out, total, nextOffset: cursor };
  },

  async artist(id: string, over: Partial<Net> = {}) {
    const data = (await net(over).query("queryArtistOverview", "queryArtistOverview", { uri: `spotify:artist:${id}`, locale: "", includePrerelease: false })) as GqlArtist | null;
    const items = data?.artistUnion?.discography?.topTracks?.items || [];
    return items.map((it) => normGqlTrack(it.track)).filter(isTrack);
  },
};

// ── 라우팅 정책 (유일한 정책 지점) ──
// 각 타입 → 시도할 백엔드 순서. 앞이 실패/빈결과면 다음으로 폴백.
// 모든 경로는 { tracks, total(모르면 null), nextOffset(원본 목록 기준 다음 위치) }를 돌려준다.
// 인기곡처럼 통째로만 오는 목록은 불러온 뒤 구간을 자른다.
function sliceWhole(tracks: SpotifyTrack[], { offset = 0, limit = PLAYLIST_ADD_DEFAULT }: Range = {}): Part {
  const part = tracks.slice(offset, offset + limit);
  return { tracks: part, total: tracks.length, nextOffset: offset + part.length };
}

type Route = (id: string, o: Range, over: Partial<Net>) => Promise<Part>;
// 공식 API는 운영자가 키를 넣었을 때만 앞에 선다. 키가 없으면 호출하지 않는다(실패로 남기지 않는다)
const hasKeys = () => Boolean(config.spotify.clientId && config.spotify.clientSecret);
const OFFICIAL: Record<string, Route> = {
  track: async (id, _o, over) => ({ tracks: await official.track(id, over), total: null, nextOffset: null }),
  album: (id, o, over) => official.album(id, o, over),
  artist: async (id, o, over) => sliceWhole(await official.artist(id, over), o),
};
const ANONYMOUS: Record<string, Route> = {
  track: async (id, _o, over) => ({ tracks: await graphql.track(id, over), total: null, nextOffset: null }),
  album: (id, o, over) => graphql.album(id, o, over),
  artist: async (id, o, over) => sliceWhole(await graphql.artist(id, over), o),
  playlist: (id, o, over) => graphql.playlist(id, o, over),
};
const routesOf = (type: string): Route[] | undefined => (Object.hasOwn(ANONYMOUS, type) ? [...(hasKeys() && Object.hasOwn(OFFICIAL, type) ? [OFFICIAL[type]] : []), ANONYMOUS[type]] : undefined);

// 한 경로라도 응답했으면(빈 결과 포함) 그 결과다. 주 경로가 실패하고 폴백이 빈 결과면 없음이다(주 경로 실패는 경고로 남는다).
// 모든 경로가 실패하면 마지막 오류를 던진다. 없는 곡, 앨범(404)은 실패가 아니라 없음이다
async function resolveType(type: string, id: string, options: Range, over: Partial<Net>): Promise<Part> {
  const empty: Part = { tracks: [], total: null, nextOffset: null };
  const chain = routesOf(type);
  if (!chain) return empty;
  let answered = false;
  let failure: unknown = null;
  for (let i = 0; i < chain.length; i++) {
    const last = i === chain.length - 1;
    try {
      const result = await chain[i](id, options, over);
      if (result.tracks.length || last) return result;
      answered = true; // 빈 결과 + 폴백 남음 → 다음 시도
    } catch (e) {
      // 없는 곡, 앨범, 가수다. 다른 경로도 같은 응답이라 조회하지 않는다
      if (codeOf(e) === "not-found") return empty;
      log.warn({ sub: type }, L.spotify.routeFailed({ primary: i === 0, error: messageOf(e), last }));
      failure = e;
    }
  }
  if (answered) return empty;
  throw failure;
}

// ── 내보내는 것 ──

// 여러 곡 출처는 필요한 구간만 불러온다. over: 요청 함수 가짜(테스트), 생략하면 실제 요청
async function getCollection(url: string, { offset = 0, limit = PLAYLIST_ADD_DEFAULT }: Range = {}, over: Partial<Net> = {}): Promise<Part> {
  const link = parseSpotify(url);
  if (!link) return { tracks: [], total: null, nextOffset: null };
  const { type, id } = link;
  const result = await resolveType(type, id, { offset, limit }, over);
  const { tracks, total } = result;
  const head = tracks[0] ? L.spotify.collectionHead({ title: tracks[0].title, artist: tracks[0].artist ?? "?", more: tracks.length - 1 }) : L.spotify.collectionEmpty();
  const range = total != null && total > tracks.length ? L.spotify.collectionRange({ total, start: offset + 1 }) : "";
  log.info(L.spotify.collectionLoaded({ type, id, count: tracks.length, range, head }));
  return result;
}

// ── 곡 검색 ──
const newSearchMemo = () => queryMemo<SpotifyTrack[]>({ ttlMs: SEARCH_MEMO_MS, max: SEARCH_MEMO_MAX, now: () => Date.now() });
let searchMemo = newSearchMemo();
const searchFailures = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.spotify.trackSearch());
const searchKey = (query: string) => query.trim().toLowerCase();

/**
 * 검색을 바로 할 수 있으면 참: 익명 상태(검색 해시 포함)가 메모리에 있고 다시 추출할 때가 아니다.
 * 아니면 뒤에서 준비를 시작하고 거짓(추출은 번들 수 MB를 다운로드해 자동완성의 3초에 들지 않는다)
 */
function searchReady(): boolean {
  if (graphql._reusable(false, graphql._state)?.hashes.searchTracks) return true;
  graphql._ensureState(false).catch((e: unknown) => searchFailures.fail(L.spotify.searchPrepareFailed({ error: messageOf(e) })));
  return false;
}

/**
 * 기동 시 익명 상태와 토큰을 준비한다(첫 자동완성이 스포티파이를 쓰고 첫 링크가 받기를 기다리지 않게).
 * 저장해 둔 것이 쓸 만하면 요청하지 않는다. 실패는 남기기만 하고 쓸 때 다시 한다
 */
async function prepareAnonymous() {
  try {
    await graphql._ensureState(false);
    await graphql._token();
  } catch (e) {
    log.warn(L.spotify.anonPrepareFailed({ error: messageOf(e) }));
  }
}

/** 곡 검색. 같은 검색어는 잠시 기억하고 동시에 온 것은 한 번만 조회한다. 실패하면 예외를 던진다 */
function searchTracks(query: string): Promise<SpotifyTrack[]> {
  return searchMemo.run(searchKey(query), async () => {
    try {
      const variables = { searchTerm: query.trim(), offset: 0, limit: SEARCH_LIMIT, numberOfTopResults: 5, includeAudiobooks: false, includePreReleases: false, includeAuthors: false };
      const data = (await graphql._query("searchTracks", "searchTracks", variables)) as GqlSearch | null;
      const tracks = (data?.searchV2?.tracksV2?.items ?? []).map((one) => normGqlTrack(one.item?.data)).filter(isTrack);
      searchFailures.ok();
      return tracks;
    } catch (e) {
      searchFailures.fail(messageOf(e).split("\n")[0]);
      throw e;
    }
  });
}

/** 기억해 둔 검색 결과. 없으면 null */
const rememberedTracks = (query: string) => searchMemo.get(searchKey(query));
/** query가 그것으로 시작하는 검색어 중 가장 긴 것의 기억. 없으면 null */
const rememberedTracksPrefix = (query: string) => searchMemo.longestPrefix(searchKey(query));
/** 기억해 둔 검색 결과에 있는 곡. 없으면 null */
function rememberedTrack(id: string): SpotifyTrack | null {
  for (const tracks of searchMemo.recent()) {
    const track = tracks.find((one) => one.id === id);
    if (track) return track;
  }
  return null;
}

/** 익명 상태(secret 목록, 해시, clientVersion)를 버린다(오디오 캐시 초기화의 바깥 서비스 데이터). 다음 쿼리가 다시 추출한다. 받아 둔 토큰은 둔다 */
function forgetAnonState() {
  graphql._state = null;
}

// 테스트용. 받아 둔 토큰과 익명 상태를 버린다(프로세스를 새로 실행한 것처럼)
function _reset() {
  official._token = null;
  graphql._anonToken = null;
  graphql._state = null;
  graphql._failedAt = 0;
  graphql._ensuring = null;
  graphql._minting = null;
  graphql._tokenLoaded = false;
  graphql._sameAgain = null;
  searchMemo = newSearchMemo();
}

/** 저장된 키로 토큰을 받아 본다(운영자 패널의 연결 테스트). 쥐고 있는 토큰은 쓰지도 바꾸지도 않는다 */
async function checkCredentials(): Promise<KeyCheck> {
  const { clientId, clientSecret } = config.spotify;
  if (!clientId || !clientSecret) return { ok: false, reason: "missing" };
  try {
    const r = await send("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded", "User-Agent": ua() },
      body: "grant_type=client_credentials",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (r.ok) return { ok: true };
    if (r.status === 400 || r.status === 401) return { ok: false, reason: "rejected" };
    log.warn(L.spotify.apiKeyCheckHttp({ status: r.status }));
    return { ok: false, reason: "unreachable" };
  } catch (e) {
    log.warn(L.spotify.apiKeyCheckFailed({ error: messageOf(e) }));
    return { ok: false, reason: "unreachable" };
  }
}

// 테스트용 노출. 프로바이더는 요청 함수(get, query)를 인자로 받아 네트워크 없이 검증한다
const _internals = { deriveKey, totp, normApiTrack, normGqlTrack, pickImageUrl, parseSecrets, official, graphql };

/** 익명 토큰 만료 시각(봇 상태 탭). 받은 적이 없으면 null */
const anonTokenExpiresAt = () => graphql._anonToken?.expiresAt ?? null;

export { getCollection, prepareAnonymous, searchReady, searchTracks, rememberedTracks, rememberedTracksPrefix, rememberedTrack, anonTokenExpiresAt, checkCredentials, forgetAnonState, _reset, _internals, useFetch };
export type { SpotifyTrack, Part, Net };
