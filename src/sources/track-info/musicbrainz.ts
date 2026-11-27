// MusicBrainz 웹 서비스(ws/2) 요청. 곡 정보 외부 조회가 쓴다(ISRC 조회, 가수와 녹음 검색, 녹음과 가수 조회).
// 요청 간격과 다시 묻기는 부르는 쪽(usecases/track-lookup)이 정한다. 여기서는 한 번 묻고 응답을 rules/lookup-data의 모양으로 바꾼다.
// 503은 요청이 한도를 넘었거나 서버가 바쁘다는 답이라(본문으로 둘을 가를 수 없다) 바쁨으로 돌려주고 연결 실패로 남기지 않는다.
// 데이터 조건: 핵심 데이터는 CC0, 나머지는 CC BY-NC-SA 3.0(비상업, 출처 표기). 앱마다 1초에 한 번, User-Agent에 앱 이름, 버전, 연락처

import config from "../../config/index.ts";
import { httpFor, reasonOf, type Judged } from "../../infra/http.ts";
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

/** 응답을 읽는다. 200이면 read로 바꾸고(바꿀 것이 없으면 없음), 404는 없음, 503은 바쁨, 그 밖은 실패 */
function judgeWith<T>(read: (body: unknown) => T | null) {
  return async (res: Response): Promise<Judged<Fetched<T>>> => {
    if (res.status === 503) return { value: { kind: "busy", retryAfterMs: retryAfter(res) }, error: null };
    if (res.status === 404) return { value: { kind: "none" }, error: null };
    if (res.status !== 200) return { value: { kind: "failed", reason: `HTTP ${res.status}` }, error: `HTTP ${res.status}` };
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return { value: { kind: "failed", reason: "bad json" }, error: "bad json" };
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

/** ISRC로 녹음들(가수 포함). 등록되지 않은 ISRC는 없음 */
const byIsrc = (isrc: string) => ask(`isrc/${encodeURIComponent(isrc)}?fmt=json&inc=artist-credits`, (body) => listOr(arr(obj(body).recordings).flatMap(recordingOf)));

/** 가수 검색(이름, 별칭, 정렬 이름). 점수 순으로 limit개 */
const findArtists = (name: string, limit = 5) => ask(`artist?fmt=json&limit=${limit}&query=${encodeURIComponent(`artist:${quoted(name)} OR alias:${quoted(name)} OR sortname:${quoted(name)}`)}`, (body) => listOr(arr(obj(body).artists).flatMap(artistOf)));

/** 녹음 검색. artistId가 있으면 그 가수의 녹음에서, 없으면 가수 표기(artist)로 */
const findRecordings = (q: { title: string; artistId?: string; artist?: string }, limit = 10) => {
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
