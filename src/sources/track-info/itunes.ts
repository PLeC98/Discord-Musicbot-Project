// iTunes Search API 요청. 곡 정보 외부 조회가 가수와 곡 제목으로 장르와 발매일을 찾을 때 쓴다(키 없음, 분당 약 20번).
// 글자 정보(가수, 곡, 장르, 날짜, 길이)만 쓰고 미리듣기와 앨범아트는 쓰지 않는다(애플은 그것을 스토어 홍보에만 쓰게 한다).
// lang=en_us로 물으면 장르가 스토어 언어가 아니라 영어로 온다(가수와 곡 이름은 그 스토어의 표기 그대로). 한국 스토어(kr)는 음악 검색에 결과를 주지 않는다.
// 403과 429는 너무 많이 물었다는 답이라 바쁨으로 돌려준다

import config from "../../config/index.ts";
import { httpFor, reasonOf, type Judged } from "../../infra/http.ts";
import type { Fetched, ItunesSong } from "../../rules/lookup-data.ts";

const TIMEOUT_MS = 15_000;
const http = httpFor("itunes");

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function songOf(v: unknown): ItunesSong[] {
  const r = obj(v);
  const trackId = num(r.trackId);
  const artistName = str(r.artistName);
  const trackName = str(r.trackName);
  if (r.kind !== "song" || trackId === null || !artistName || !trackName) return [];
  return [{ trackId, artistId: num(r.artistId), artistName, trackName, collectionName: str(r.collectionName), genre: str(r.primaryGenreName), releaseDate: str(r.releaseDate), lengthMs: num(r.trackTimeMillis), country: str(r.country) }];
}

async function judge(res: Response): Promise<Judged<Fetched<ItunesSong[]>>> {
  if (res.status === 403 || res.status === 429) return { value: { kind: "busy", retryAfterMs: null }, error: null };
  if (res.status !== 200) return { value: { kind: "failed", reason: `HTTP ${res.status}` }, error: `HTTP ${res.status}` };
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { value: { kind: "failed", reason: "bad json" }, error: "bad json" };
  }
  const songs = (Array.isArray(obj(body).results) ? (obj(body).results as unknown[]) : []).flatMap(songOf);
  return { value: songs.length ? { kind: "found", value: songs } : { kind: "none" }, error: null };
}

/** 스토어 하나에서 곡 검색(term: 가수와 곡 제목). 결과가 없으면 없음 */
async function searchSongs(term: string, country: string, limit = 10): Promise<Fetched<ItunesSong[]>> {
  const url = `https://itunes.apple.com/search?${new URLSearchParams({ term, country, media: "music", entity: "song", limit: String(limit), lang: "en_us" }).toString()}`;
  try {
    return await http.read(url, { headers: { Accept: "application/json", "User-Agent": config.userAgents.bot }, signal: AbortSignal.timeout(TIMEOUT_MS) }, judge);
  } catch (error) {
    return { kind: "failed", reason: reasonOf(error) };
  }
}

/** 테스트는 가짜 전송을 넣는다(null이면 진짜 fetch) */
const useFetch = (fake: typeof fetch | null) => http.useFetch(fake);

export { searchSongs, useFetch };
