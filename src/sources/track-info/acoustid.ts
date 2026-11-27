// AcoustID 웹 서비스(v2) 요청. 곡 정보 외부 조회가 소리 지문으로 녹음을 묻는다(운영자가 계정을 연결한 설치에서만).
// 앱 키는 이 봇의 것이라 코드에 둔다(AcoustID가 앱과 함께 배포하라고 한다). 포크해 배포하면 자기 앱 키로 바꾼다. user key는 운영자의 것이라 비밀 표에 둔다.
// 오류는 HTTP 400에 본문의 오류 번호로 온다: 3 지문이 잘못됨, 4 앱 키가 잘못됨, 6 user key가 잘못됨, 21 user key가 필요함(2027-01-01부터).
// 데이터 조건: 비상업 용도만 무료, 데이터는 CC BY-SA 3.0(MusicBrainz와의 연결은 CC0). 초당 3번을 넘지 않는다

import config from "../../config/index.ts";
import { httpFor, reasonOf, type Judged } from "../../infra/http.ts";
import type { AcoustidResult, Fetched } from "../../rules/lookup-data.ts";
import type { KeyCheck } from "../../rules/service-keys.ts";

const LOOKUP_URL = "https://api.acoustid.org/v2/lookup";
/** 이 봇의 AcoustID 앱 키(acoustid.org/new-application). 비어 있으면 AcoustID 조회를 켜지 않는다 */
const APP_KEY = "";
// 보내는 앱 키(테스트가 바꿔 끼운다)
let appKey = APP_KEY;
const TIMEOUT_MS = 15_000;
/** 키만 확인할 때 보내는 지문. 키 검사가 지문 검사보다 먼저라 키가 맞으면 오류 3이 온다 */
const DUMMY_FINGERPRINT = "AQAA";
const http = httpFor("acoustid");

/** 거절의 까닭. user: 운영자의 user key(오류 6, 21), app: 이 봇의 앱 키(오류 4) */
type Rejected = { kind: "rejected"; by: "user" | "app" };
type AcoustidFetched = Fetched<AcoustidResult[]> | Rejected;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function resultsOf(body: unknown): AcoustidResult[] {
  return arr(obj(body).results).map((r) => ({
    score: num(obj(r).score) ?? 0,
    recordings: arr(obj(r).recordings).flatMap((v) => {
      const rec = obj(v);
      const id = str(rec.id);
      if (!id) return [];
      const seconds = num(rec.duration);
      const artists = arr(rec.artists).flatMap((a) => (str(obj(a).id) && str(obj(a).name) ? [{ id: String(obj(a).id), name: String(obj(a).name) }] : []));
      return [{ id, title: str(rec.title), lengthMs: seconds === null ? null : Math.round(seconds * 1000), artists, sources: num(rec.sources) ?? 0 }];
    }),
  }));
}

/** 응답을 읽는다. 200이면 결과(녹음이 하나도 없으면 없음), 400은 오류 번호로, 429와 503은 바쁨, 그 밖은 실패 */
async function judge(res: Response): Promise<Judged<AcoustidFetched>> {
  if (res.status === 429 || res.status === 503) return { value: { kind: "busy", retryAfterMs: null }, error: null };
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { value: { kind: "failed", reason: `HTTP ${res.status}` }, error: `HTTP ${res.status}` };
  }
  const code = num(obj(obj(body).error).code);
  if (res.status === 400 && (code === 6 || code === 21)) return { value: { kind: "rejected", by: "user" }, error: "user key rejected" };
  if (res.status === 400 && code === 4) return { value: { kind: "rejected", by: "app" }, error: "app key rejected" };
  // 지문이 잘못됨: 그 소리의 문제라 없다는 답으로(서비스는 멀쩡하다)
  if (res.status === 400 && code === 3) return { value: { kind: "none" }, error: null };
  if (res.status !== 200 || obj(body).status !== "ok") return { value: { kind: "failed", reason: code === null ? `HTTP ${res.status}` : `error ${code}` }, error: `HTTP ${res.status}` };
  const results = resultsOf(body);
  return { value: results.some((r) => r.recordings.length) ? { kind: "found", value: results } : { kind: "none" }, error: null };
}

async function post(fingerprint: string, durationSec: number, userKey: string): Promise<AcoustidFetched> {
  const body = new URLSearchParams({ format: "json", meta: "recordings sources compress", duration: String(Math.max(1, Math.round(durationSec))), fingerprint });
  try {
    return await http.read(LOOKUP_URL, { method: "POST", body, headers: { "Acoustid-App-Key": appKey, "Acoustid-User-Key": userKey, "User-Agent": config.userAgents.bot }, signal: AbortSignal.timeout(TIMEOUT_MS) }, judge);
  } catch (error) {
    return { kind: "failed", reason: reasonOf(error) };
  }
}

/** 지문(base64, ffmpeg chromaprint)과 소리 전체 길이(초)로 녹음을 묻는다 */
const lookup = (fingerprint: string, durationSec: number, userKey: string) => post(fingerprint, durationSec, userKey);

/** 저장된 user key를 확인한다(가짜 지문으로 묻는다) */
async function checkAcoustidKey(): Promise<KeyCheck> {
  const key = config.listening.acoustidUserKey;
  if (!key) return { ok: false, reason: "missing" };
  if (!hasAppKey()) return { ok: false, reason: "rejected" };
  const result = await post(DUMMY_FINGERPRINT, 1, key);
  if (result.kind === "rejected") return { ok: false, reason: "rejected" };
  return result.kind === "none" ? { ok: true } : { ok: false, reason: "unreachable" };
}

/** 앱 키가 있는지(없으면 연결해도 묻지 않는다) */
const hasAppKey = () => appKey !== "";

/** 테스트: 앱 키를 바꾼다(null이면 코드의 것으로) */
const _useAppKey = (key: string | null) => (appKey = key ?? APP_KEY);

/** 테스트는 가짜 전송을 넣는다(null이면 진짜 fetch) */
const useFetch = (fake: typeof fetch | null) => http.useFetch(fake);

export { lookup, checkAcoustidKey, hasAppKey, useFetch, _useAppKey };
export type { AcoustidFetched, Rejected };
