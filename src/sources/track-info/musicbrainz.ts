// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// MusicBrainz 웹 서비스(ws/2) 요청. 한 번 조회하고 응답을 저장할 형식으로 바꾼다.
// 503은 한도 초과와 서버 과부하를 구분할 수 없어 busy로 반환한다.
// 데이터 조건: 핵심 데이터는 CC0, 나머지는 CC BY-NC-SA 3.0. User-Agent에 앱 이름, 버전, 연락처

import config from "../../config/index.ts";
import { httpFor, httpProblem, reasonOf, type Judged } from "../../infra/http.ts";
import { rule } from "../../rules/rule-problem.ts";
import type { Fetched, GenreVote, MbAlias, MbArtist, MbCredit, MbRecording } from "../../rules/lookup-data.ts";

const BASE = "https://musicbrainz.org/ws/2/";
const TIMEOUT_MS = 15_000;
const http = httpFor("musicbrainz");

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const genresOf = (v: unknown): GenreVote[] => arr(v).flatMap((g) => (str(obj(g).name) ? [{ name: String(obj(g).name), count: num(obj(g).count) }] : []));

const aliasOf = (v: unknown): MbAlias[] => {
  const a = obj(v);
  const name = str(a.name);
  return name ? [{ name, sortName: str(a["sort-name"]), locale: str(a.locale), primary: a.primary === true, type: str(a.type) }] : [];
};

const creditOf = (v: unknown): MbCredit[] => {
  const c = obj(v);
  const artist = obj(c.artist);
  const id = str(artist.id);
  return id ? [{ name: str(c.name) ?? str(artist.name) ?? "", joinphrase: typeof c.joinphrase === "string" ? c.joinphrase : "", artistId: id, artistName: str(artist.name) ?? "", artistSortName: str(artist["sort-name"]) }] : [];
};

function recordingOf(v: unknown): MbRecording[] {
  const r = obj(v);
  const id = str(r.id);
  const title = str(r.title);
  if (!id || !title) return [];
  const works = arr(r.relations).flatMap((rel) => {
    const work = obj(obj(rel).work);
    const workId = str(work.id);
    return obj(rel)["target-type"] === "work" && workId ? [{ id: workId, title: str(work.title) ?? "", type: str(work.type) }] : [];
  });
  return [
    {
      id,
      title,
      lengthMs: num(r.length),
      disambiguation: typeof r.disambiguation === "string" ? r.disambiguation : "",
      video: r.video === true,
      firstRelease: str(r["first-release-date"]),
      credits: arr(r["artist-credit"]).flatMap(creditOf),
      score: num(r.score),
      genres: genresOf(r.genres),
      isrcs: arr(r.isrcs).flatMap((i) => (str(i) ? [String(i)] : [])),
      works,
    },
  ];
}

function artistOf(v: unknown): MbArtist[] {
  const a = obj(v);
  const id = str(a.id);
  const name = str(a.name);
  if (!id || !name) return [];
  return [{ id, name, sortName: str(a["sort-name"]), type: str(a.type), country: str(a.country), disambiguation: typeof a.disambiguation === "string" ? a.disambiguation : "", score: num(a.score), aliases: arr(a.aliases).flatMap(aliasOf), genres: genresOf(a.genres) }];
}

const retryAfter = (res: Response) => {
  const sec = Number(res.headers.get("retry-after"));
  return Number.isFinite(sec) && sec > 0 ? sec * 1000 : null;
};

/** read가 null을 반환하면 없음 */
function judgeWith<T>(read: (body: unknown) => T | null) {
  return async (res: Response): Promise<Judged<Fetched<T>>> => {
    if (res.status === 503) return { value: { kind: "busy", retryAfterMs: retryAfter(res) }, error: null };
    if (res.status === 404) return { value: { kind: "none" }, error: null };
    if (res.status !== 200) return { value: { kind: "failed", reason: `HTTP ${res.status}` }, error: httpProblem(res.status) };
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return { value: { kind: "failed", reason: "bad json" }, error: rule("link-bad-body") };
    }
    const value = read(body);
    return { value: value === null ? { kind: "none" } : { kind: "found", value }, error: null };
  };
}

async function ask<T>(path: string, read: (body: unknown) => T | null): Promise<Fetched<T>> {
  try {
    return await http.read(BASE + path, { headers: { Accept: "application/json", "User-Agent": config.userAgents.bot }, signal: AbortSignal.timeout(TIMEOUT_MS) }, judgeWith(read));
  } catch (error) {
    return { kind: "failed", reason: reasonOf(error) };
  }
}

/** Lucene 질의의 특수 문자를 이스케이프한다 */
const quoted = (text: string) => `"${text.replace(/([+\-&|!(){}[\]^"~*?:\\/])/g, "\\$1")}"`;

const listOr = <T>(items: T[]) => (items.length ? items : null);

/** 등록되지 않은 ISRC는 없음 */
const byIsrc = (isrc: string) => ask(`isrc/${encodeURIComponent(isrc)}?fmt=json&inc=artist-credits`, (body) => listOr(arr(obj(body).recordings).flatMap(recordingOf)));

/** 이름, 별칭, 정렬 이름으로 찾는다. 점수순. 25개까지 받는다(이름이 그대로 같은 가수가 그 이름을 포함한 다른 가수들보다 뒤에 나오는 일이 있다) */
const findArtists = (name: string, limit = 25) => ask(`artist?fmt=json&limit=${limit}&query=${encodeURIComponent(`artist:${quoted(name)} OR alias:${quoted(name)} OR sortname:${quoted(name)}`)}`, (body) => listOr(arr(obj(body).artists).flatMap(artistOf)));

/** artistId가 있으면 그 가수의 녹음에서, 없으면 가수 표기로 찾는다. 100개까지 받는다(잘 알려진 곡은 날짜 없는 공연 녹음이 앞을 채워 첫 발매가 뒤에 나온다) */
const findRecordings = (q: { title: string; artistId?: string; artist?: string }, limit = 100) => {
  const who = q.artistId ? `arid:${q.artistId}` : `artist:${quoted(q.artist ?? "")}`;
  return ask(`recording?fmt=json&limit=${limit}&query=${encodeURIComponent(`${who} AND recording:${quoted(q.title)}`)}`, (body) => listOr(arr(obj(body).recordings).flatMap(recordingOf)));
};

/** 녹음 하나(가수, 장르, ISRC, 작품 관계) */
const recording = (id: string) => ask(`recording/${encodeURIComponent(id)}?fmt=json&inc=artist-credits+genres+isrcs+work-rels`, (body) => recordingOf(body)[0] ?? null);

/** 가수 하나(별칭, 장르) */
const artist = (id: string) => ask(`artist/${encodeURIComponent(id)}?fmt=json&inc=aliases+genres`, (body) => artistOf(body)[0] ?? null);

/** 테스트는 가짜 전송을 넣는다(null이면 진짜 fetch) */
const useFetch = (fake: typeof fetch | null) => http.useFetch(fake);

export { byIsrc, findArtists, findRecordings, recording, artist, useFetch };
