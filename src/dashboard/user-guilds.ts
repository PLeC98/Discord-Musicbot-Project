// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 사용자가 든 서버(로그인 때 받은 토큰으로 디스코드의 /users/@me/guilds). 초대 화면(관리하는 서버)과,
// 서버 목록, SSE 연결, 봇 상태 탭이 쓴다. 이 목록은 낡을 수 있어 보고 조작하는 권한 판정에는 쓰지 않는다

import crypto from "node:crypto";
import type { Request } from "express";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "dashboard" });
import { repeatingFailure, type FailureLog } from "../infra/repeating-failure.ts";
import { codeOf, messageOf } from "../rules/error-kind.ts";
import { DISCORD_API, discordHttp, retryAfterMs, statusOf, type DiscordHttp } from "./discord-api.ts";
import { _resetTokens, forgetToken, tokenRejected, withDiscordToken } from "./discord-tokens.ts";
import { L } from "../infra/log/text.ts";
import { logTextError } from "../infra/log/log-text.ts";
import type { GuildsUnavailable } from "./contract/guilds.ts";

/** 디스코드가 주는 서버 목록에서 읽는 필드. permissions는 서버 단위 권한 비트 */
type UserGuild = { id: string; name: string; icon: string | null; owner: boolean; permissions: string };

/** 받은 목록을 세션마다 캐시한다. 이만큼 안이면 다시 조회하지 않는다 */
const KEEP_MS = 30_000;
/** 갱신 버튼(fresh)도 이보다 자주는 조회하지 않는다 */
const FRESH_GAP_MS = 10_000;
/** 이만큼 쓰지 않은 캐시 항목은 삭제한다(로그아웃 없이 사라진 세션) */
const IDLE_MS = 10 * 60_000;
/** 429를 받았을 때 요청 안에서 기다렸다 한 번 다시 조회하는 상한(ms). 더 오래 걸리면 기다리지 않고, 그때까지 그 사용자는 조회하지 않는다 */
const WAIT_MAX_MS = 3000;

/** 429인데 기다릴 시간이 적혀 있지 않을 때(ms) */
const LIMIT_DEFAULT_MS = 10_000;

// 캐시 항목. guilds가 null이면 토큰이 거절됐다(401): 다시 로그인할 때까지 조회하지 않는다(401은 디스코드의 IP 차단 한도에 든다)
// print: 그 목록을 받은(거절된) 토큰의 지문. 갱신한 토큰이면 거절을 기억하지 않는다
type Kept = { at: number; usedAt: number; userId: string; guilds: UserGuild[] | null; print: string };
const printOf = (token: string) => crypto.createHash("sha256").update(token).digest("base64url").slice(0, 16);
const kept = new Map<string, Kept>();
// 받는 중(사용자 ID마다). 디스코드의 요청 한도는 사용자마다라, 같은 사람의 다른 세션(PC와 휴대폰)도 진행 중인 요청 하나를 공유한다
const loading = new Map<string, { key: string; list: Promise<UserGuild[]> }>();
// 요청 한도에 걸린 사용자와 풀리는 때
const limitedUntil = new Map<string, { until: number; error: unknown }>();

const failureOf = (error: unknown) => {
  const { status, scope } = (error as { response?: { status?: number; scope?: unknown } } | null)?.response ?? {};
  if (!status) return String(codeOf(error) ?? messageOf(error));
  return typeof scope === "string" ? `HTTP ${status}(${scope})` : `HTTP ${status}`;
};
// 로그인 세션(key)마다 따로 센다(한 사용자만 계속 실패하면 다른 사용자의 성공이 복구로 잘못 찍힌다). 해소되면 삭제한다
const failures = new Map<string, { refresh: ReturnType<typeof repeatingFailure>; list: ReturnType<typeof repeatingFailure> }>();
/** 실패를 세는 세션 수의 상한 */
const FAILURES_MAX = 1000;
const failuresOf = (key: string) => {
  let one = failures.get(key);
  if (!one) {
    const to: FailureLog = { error: (line) => log.warn(line), info: (line) => log.info(line) };
    if (failures.size >= FAILURES_MAX) failures.delete(failures.keys().next().value as string);
    failures.set(key, (one = { refresh: repeatingFailure(to, L.dashboard.userGuildsRefresh()), list: repeatingFailure(to, L.dashboard.userGuildsList()) }));
  }
  return one;
};

// 목록을 받았다(다른 세션의 것을 공유한 것도). 실패 중이었으면 풀렸다고 남긴다
function succeeded(key: string) {
  const one = failures.get(key);
  one?.refresh.ok();
  one?.list.ok();
  failures.delete(key);
}

function sweep(now: number) {
  for (const [key, entry] of kept) if (now - entry.usedAt >= IDLE_MS) kept.delete(key);
  for (const [userId, one] of limitedUntil) if (one.until <= now) limitedUntil.delete(userId);
}

// 디스코드에 묻는다. 요청 한도(429)가 곧 풀리면 기다렸다 한 번 다시 묻고, 오래 걸리면 그때까지 묻지 않게 적는다
async function ask(userId: string, token: string, { http, wait, now }: { http: DiscordHttp; wait: Wait; now: number }): Promise<UserGuild[]> {
  const started = Date.now();
  // 요청 한도가 풀릴 때까지 그 사용자는 묻지 않게 적는다
  const hold = (error: unknown, ms: number) => limitedUntil.set(userId, { until: now + (Date.now() - started) + ms, error });
  const get = async () => (await http.get<UserGuild[]>(`${DISCORD_API}/users/@me/guilds`, { headers: { Authorization: `Bearer ${token}` } })).data;
  try {
    return await get();
  } catch (error) {
    if (statusOf(error) !== 429) throw error;
    const ms = limitOf(error);
    log.debug(L.dashboard.userGuildsLimited({ scope: failureOf(error), ms }));
    if (ms > WAIT_MAX_MS) {
      hold(error, ms);
      throw error;
    }
    await wait(ms);
    return get().catch((again: unknown) => {
      if (statusOf(again) === 429) hold(again, limitOf(again));
      throw again;
    });
  }
}

// 429에서 디스코드가 기다리라고 한 시간(ms). 적혀 있지 않으면 기본값
function limitOf(error: unknown): number {
  const { data, retryAfter } = (error as { response?: { data?: unknown; retryAfter?: string | null } }).response ?? {};
  return retryAfterMs(data) ?? (Number(retryAfter) > 0 ? Math.ceil(Number(retryAfter) * 1000) : LIMIT_DEFAULT_MS);
}

type Wait = (ms: number) => Promise<unknown>;
type Load = { userId: string; token: string; http: DiscordHttp; wait: Wait; now: number };

async function load(key: string, { userId, token, http, wait, now }: Load): Promise<UserGuild[]> {
  const running = loading.get(userId);
  if (running) {
    try {
      const guilds = await running.list;
      if (running.key !== key) kept.set(key, { at: now, usedAt: now, userId, guilds, print: printOf(token) });
      succeeded(key);
      return guilds;
    } catch (error) {
      // 다른 세션의 토큰만 거절됐다. 이 세션의 토큰으로 다시 묻는다
      if (running.key === key || statusOf(error) !== 401) throw error;
      return load(key, { userId, token, http, wait, now });
    }
  }
  const limited = limitedUntil.get(userId);
  if (limited && now < limited.until) throw limited.error;
  const list = ask(userId, token, { http, wait, now }).finally(() => loading.delete(userId));
  loading.set(userId, { key, list });
  try {
    const guilds = await list;
    kept.set(key, { at: now, usedAt: now, userId, guilds, print: printOf(token) });
    succeeded(key);
    return guilds;
  } catch (error) {
    // 거절된 토큰은 그 토큰으로 다시 묻지 않는다. 갱신과 거절의 기록은 discord-tokens가 한다
    if (statusOf(error) === 401) {
      kept.set(key, { at: now, usedAt: now, userId, guilds: null, print: printOf(token) });
    }
    throw error;
  }
}

type ListOptions = { fresh?: boolean; stale?: boolean; http?: DiscordHttp; now?: number; wait?: Wait };
const sleep: Wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** 목록을 받을 세션: 세션 ID(캐시 항목의 키), 사용자 ID, 접근 토큰 */
type Holder = { key: string; userId: string; token: string };

// 캐시 항목을 그대로 쓸 수 있나. 401을 받은 항목이면 예외를 던진다. 같은 사람의 다른 세션이 방금 받은 목록도 쓴다
function keptList({ key, userId, token }: Holder, now: number, fresh: boolean): UserGuild[] | null {
  const age = fresh ? FRESH_GAP_MS : KEEP_MS;
  const hit = kept.get(key);
  if (hit && (hit.guilds || hit.print === printOf(token))) {
    hit.usedAt = now;
    if (!hit.guilds) throw Object.assign(logTextError(L.net.httpStatus({ status: 401 })), { response: { status: 401 } });
    if (now - hit.at < age) return hit.guilds;
  }
  for (const other of kept.values()) {
    if (other.userId !== userId || !other.guilds || now - other.at >= age) continue;
    kept.set(key, { at: other.at, usedAt: now, userId, guilds: other.guilds, print: printOf(token) });
    succeeded(key);
    return other.guilds;
  }
  return null;
}

/**
 * 사용자의 서버 전부. fresh면 KEEP_MS 안이어도 다시 받는다(FRESH_GAP_MS 안이면 캐시된 것).
 * stale이면 KEEP_MS를 넘은 목록도 바로 주고 새로 받기는 뒤에서 한다(자주 갱신하는 표시가 디스코드를 기다리지 않게).
 * 디스코드가 거절하면 상태와 본문을 담은 오류를 던진다(discord-api). 401을 받은 세션은 다시 로그인할 때까지 조회하지 않고 401 예외를 던진다
 */
async function userGuilds(holder: Holder, options: ListOptions = {}): Promise<UserGuild[]> {
  const { fresh = false, stale = false, http = discordHttp, now = Date.now(), wait = sleep } = options;
  sweep(now);
  const { key, userId, token } = holder;
  const usable = keptList(holder, now, fresh);
  if (usable) return usable;
  const hit = kept.get(key);
  const next = load(key, { userId, token, http, wait, now });
  if (!hit?.guilds || !stale || fresh) return next;
  next.catch((error: unknown) => {
    // 뒤에서 받다 실패하면 다음 요청이 다시 받는다
    if (statusOf(error) !== 401) failuresOf(key).refresh.fail(L.dashboard.userGuildsRefreshFailure({ error: failureOf(error) }));
  });
  return hit.guilds;
}

/** 서버 목록을 받지 못한 까닭(브라우저에 보낸다). 오류에서 HTTP 상태만 읽는다 */
function unavailableOf(error: unknown): GuildsUnavailable {
  const status = statusOf(error) ?? null;
  return { reason: tokenRejected(error) ? "rejected" : status === 429 ? "limited" : "failed", status };
}

/**
 * 이 요청의 사용자가 든 서버 ID. 받지 못하면 ids가 null이고 호출부는 멤버 캐시만 본다(서버마다 REST로 돌아가지 않는다).
 * unavailable: 받지 못한 까닭. 토큰이 없거나(토큰을 두기 전의 세션, SECRETS_KEY를 바꿈) 거절됐으면(만료, 다른 기기의 폐기) 다시 로그인하면 받는다
 */
async function memberGuildIds(req: Pick<Request, "sessionID" | "sessionStore">, userId: string, { stale = false, http = discordHttp, now = Date.now(), wait = sleep }: { stale?: boolean; http?: DiscordHttp; now?: number; wait?: Wait } = {}): Promise<{ ids: Set<string> | null; unavailable: GuildsUnavailable | null }> {
  try {
    const got = await withDiscordToken(req, { userId, http, now }, (token) => userGuilds({ key: req.sessionID, userId, token }, { stale, http, now, wait }));
    if (!got) return { ids: null, unavailable: { reason: "no-token", status: null } };
    return { ids: new Set(got.value.map((g) => g.id)), unavailable: null };
  } catch (error) {
    if (!tokenRejected(error)) failuresOf(req.sessionID).list.fail(L.dashboard.userGuildsListFailure({ error: failureOf(error) }));
    return { ids: null, unavailable: unavailableOf(error) };
  }
}

/** 세션이 끝났다(로그아웃, 기기 해제). 캐시된 목록과 토큰의 기억을 버린다 */
const forgetGuilds = (key: string) => {
  kept.delete(key);
  failures.delete(key);
  forgetToken(key);
};

/** 테스트: 캐시를 비운다 */
function _resetUserGuilds() {
  kept.clear();
  loading.clear();
  limitedUntil.clear();
  _resetTokens();
}

export { userGuilds, memberGuildIds, unavailableOf, forgetGuilds, _resetUserGuilds, KEEP_MS, FRESH_GAP_MS, IDLE_MS };
export type { UserGuild, Holder };
