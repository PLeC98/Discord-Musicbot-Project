// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// AcoustID 웹 서비스(v2) 요청. 앱 키는 이 봇의 것이라 코드에 두고(AcoustID가 앱과 함께 배포하라고 한다), user key는 운영자의 것이라 비밀 표에 둔다.
// 데이터 조건: 비상업 용도만 무료, CC BY-SA 3.0. 초당 3번을 넘지 않는다

import config from "../../config/index.ts";
import { httpFor, httpProblem, reasonOf, type Judged } from "../../infra/http.ts";
import { rule } from "../../rules/rule-problem.ts";
import type { AcoustidResult, Fetched } from "../../rules/lookup-data.ts";
import type { KeyCheck } from "../../rules/service-keys.ts";
import { messageOf } from "../../rules/error-kind.ts";
import { repeatingFailure } from "../../infra/repeating-failure.ts";
import logger from "../../infra/log/logger.ts";
import { L } from "../../infra/log/text.ts";
const log = logger.child({ category: "player" });

const LOOKUP_URL = "https://api.acoustid.org/v2/lookup";
/** AcoustID 앱 키(acoustid.org/new-application). 비어 있으면 AcoustID 조회를 끔 */
const APP_KEY = "n17NlzgNrg";
// 보내는 앱 키(테스트가 교체한다)
let appKey = APP_KEY;
const TIMEOUT_MS = 15_000;
/** 키만 확인할 때 보내는 지문. 키 검사가 지문 검사보다 먼저라 키가 맞으면 오류 3이 온다 */
const DUMMY_FINGERPRINT = "AQAA";
const http = httpFor("acoustid");

/** user: 운영자의 user key가 거절됐다, app: 이 봇의 앱 키가 거절됐다 */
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

// 본문이 JSON이 아니다. 200이면 응답을 읽지 못한 것, 그 밖은 상태가 원인
const unreadable = (status: number): Judged<AcoustidFetched> => ({ value: { kind: "failed", reason: `HTTP ${status}` }, error: status === 200 ? rule("link-bad-body") : httpProblem(status) });

/** 오류는 HTTP 400에 본문의 번호로 온다: 3 지문, 4 앱 키, 6 user key가 잘못됨, 21 user key가 필요함(2027-01-01부터) */
async function judge(res: Response): Promise<Judged<AcoustidFetched>> {
  if (res.status === 429 || res.status === 503) return { value: { kind: "busy", retryAfterMs: null }, error: null };
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return unreadable(res.status);
  }
  const code = num(obj(obj(body).error).code);
  if (res.status === 400 && (code === 6 || code === 21)) return { value: { kind: "rejected", by: "user" }, error: rule("link-key-rejected") };
  if (res.status === 400 && code === 4) return { value: { kind: "rejected", by: "app" }, error: rule("link-app-key-rejected") };
  // 그 소리의 문제라 결과 없음으로 본다
  if (res.status === 400 && code === 3) return { value: { kind: "none" }, error: null };
  if (res.status !== 200 || obj(body).status !== "ok") return { value: { kind: "failed", reason: code === null ? `HTTP ${res.status}` : `error ${code}` }, error: httpProblem(res.status) };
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

/** fingerprint: base64, durationSec: 소리 전체의 길이(초) */
const lookup = (fingerprint: string, durationSec: number, userKey: string) => post(fingerprint, durationSec, userKey);

/** 가짜 지문으로 조회한다 */
async function checkAcoustidKey(): Promise<KeyCheck> {
  const key = config.listening.acoustidUserKey;
  if (!key) return { ok: false, reason: "missing" };
  if (!hasAppKey()) return { ok: false, reason: "rejected" };
  const result = await post(DUMMY_FINGERPRINT, 1, key);
  if (result.kind === "rejected") return { ok: false, reason: "rejected" };
  return result.kind === "none" ? { ok: true } : { ok: false, reason: "unreachable" };
}

const LINK_URL = "https://api.acoustid.org/v2/user/request_link";
const LINK_STATUS_URL = "https://api.acoustid.org/v2/user/link_status";
/** AcoustID의 My Keys 화면에 보이는 연결 이름(운영자의 PC 이름을 보내지 않는다) */
const DEVICE = "Discord music bot";

/** 연결 요청. userKey는 운영자가 승인해야 쓸 수 있다. expiresAt: 승인 기한(ms) */
type LinkRequest = { userKey: string; url: string; code: string; expiresAt: number };
/** 연결 상태. unknown: AcoustID가 모르는 키 */
type LinkState = "pending" | "approved" | "declined" | "expired" | "revoked" | "unknown";
const LINK_STATES: readonly string[] = ["pending", "approved", "declined", "expired", "revoked", "unknown"];

// 연결 상태는 기다리는 동안 되풀이해 조회한다. 같은 원인은 처음 한 번만 남긴다
const linkFailure = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.player.acoustidLink());

async function form(url: string, fields: Record<string, string>): Promise<unknown> {
  try {
    const res = await http.fetch(url, { method: "POST", body: new URLSearchParams({ format: "json", client: appKey, ...fields }), headers: { "User-Agent": config.userAgents.bot }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) {
      linkFailure.fail(L.net.httpStatus({ status: res.status }));
      return null;
    }
    const body: unknown = await res.json();
    linkFailure.ok();
    return body;
  } catch (error) {
    linkFailure.fail(messageOf(error));
    return null;
  }
}

/** 연결 요청을 만든다. 실패하면 null. 링크는 화면에 그대로 보이므로 acoustid.org의 https 주소만 받는다 */
async function requestLink(): Promise<LinkRequest | null> {
  const user = obj(obj(await form(LINK_URL, { device: DEVICE })).user);
  const link = obj(user.link);
  const [userKey, url, code, expires] = [str(user.apikey), str(link.url), str(link.code), Date.parse(String(link.expires))];
  if (!userKey || !url?.startsWith("https://acoustid.org/") || !code || !Number.isFinite(expires)) return null;
  return { userKey, url, code, expiresAt: expires };
}

/** 그 키의 연결 상태. 조회하지 못하면 null */
async function linkState(userKey: string): Promise<LinkState | null> {
  const state = str(obj(obj(await form(LINK_STATUS_URL, { user: userKey })).key).state);
  return state && LINK_STATES.includes(state) ? (state as LinkState) : null;
}

const hasAppKey = () => appKey !== "";

/** 테스트: 앱 키를 바꾼다(null이면 코드의 것으로) */
const _useAppKey = (key: string | null) => (appKey = key ?? APP_KEY);

/** 테스트는 가짜 전송을 넣는다(null이면 진짜 fetch) */
const useFetch = (fake: typeof fetch | null) => http.useFetch(fake);

export { lookup, checkAcoustidKey, requestLink, linkState, hasAppKey, useFetch, _useAppKey };
export type { AcoustidFetched, Rejected, LinkRequest, LinkState };
