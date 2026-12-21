// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그인 세션의 디스코드 토큰(접근, 갱신). 접근 토큰(7일)이 만료되기 전에 갱신해 세션(최대 30일)이 끝날 때까지 쓴다.
// 토큰은 세션 행에 암호문으로만 두고 브라우저, 로그로 보내지 않는다. 갱신하지 못하면 다시 로그인을 안내한다

import type { Request } from "express";
import logger from "../infra/log/logger.ts";
import { tokenStoreOf, type DiscordTokens, type SqliteSessionStore } from "./session-store.ts";
import { discordHttp, statusOf, type DiscordHttp } from "./discord-api.ts";
import { exchangeRefresh, isBadClient } from "./oauth-client.ts";
import { logTextError } from "../infra/log/log-text.ts";
import { messageOf } from "../rules/error-kind.ts";
import { repeatingFailure } from "../infra/repeating-failure.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "dashboard" });

type TokenRequest = Pick<Request, "sessionID" | "sessionStore">;

/** 만료가 이만큼 남으면 미리 갱신한다(ms) */
const REFRESH_BEFORE_MS = 60 * 60_000;
/** 거절(401)당해 앞당긴 갱신은 세션마다 이만큼에 한 번만 한다(ms). 한 기기의 갱신이 다른 기기의 토큰을 끊더라도 서로 되풀이하지 않게 */
const FORCE_GAP_MS = 60 * 60_000;
/** 일시적으로 갱신하지 못했을 때 다시 시도하기까지(ms) */
const RETRY_MS = 60_000;
/** 세션마다 기억하는 것의 상한(로그아웃 없이 만료된 세션이 쌓이지 않게) */
const REMEMBER_MAX = 1000;

// 갱신 중. 디스코드의 갱신 토큰은 한 번만 쓸 수 있어 같은 세션의 요청은 진행 중인 갱신 하나를 공유한다
const refreshing = new Map<string, Promise<string | null>>();
// 일시적으로 갱신하지 못한 세션과 다시 시도할 때(요청마다 디스코드에 묻지 않는다. 401 은 IP 차단 한도에 든다)
const paused = new Map<string, { until: number; error: unknown }>();
// 거절당해 앞당겨 갱신한 세션과 그 시각
const forcedAt = new Map<string, number>();
// 디스코드가 앱 자격을 거절해 모든 세션의 갱신을 쉰다
let allPaused: { until: number; error: unknown } | null = null;
// 쓸 수 있는 토큰이 없다고 로그에 남긴 세션(세션마다 한 번)
const told = new Set<string>();
const failure = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.dashboard.discordTokenRefresh());

const trim = (kept: Map<string, unknown> | Set<string>) => {
  while (kept.size > REMEMBER_MAX) kept.delete(kept.keys().next().value as string);
};

function tellOnce(sid: string, tell: () => void) {
  if (told.has(sid)) return;
  told.add(sid);
  trim(told);
  tell();
}

/** 디스코드가 준 토큰 응답을 저장할 형식으로 바꾼다 */
function tokensOf(reply: { access_token: string; refresh_token?: unknown; expires_in?: unknown }, now = Date.now()): DiscordTokens {
  const { access_token: access, refresh_token: refresh, expires_in: seconds } = reply;
  return { access, refresh: typeof refresh === "string" && refresh ? refresh : null, expiresAt: typeof seconds === "number" && seconds > 0 ? now + seconds * 1000 : null };
}

const due = (tokens: DiscordTokens, now: number) => tokens.expiresAt !== null && tokens.expiresAt - now < REFRESH_BEFORE_MS;
const alive = (tokens: DiscordTokens, now: number) => tokens.expiresAt === null || tokens.expiresAt > now;

type Holder = { store: SqliteSessionStore; sid: string; tokens: DiscordTokens; http: DiscordHttp; now: number };

// 만료되지 않았으면 지금 접근 토큰, 만료됐으면 null(디스코드에 물어도 401 이다)
function current({ sid, tokens, now }: Holder): string | null {
  if (alive(tokens, now)) return tokens.access;
  tellOnce(sid, () => log.info(L.dashboard.discordTokenExpired()));
  return null;
}

// 새 토큰을 적는다. 저장에 실패해도 이 요청은 새 접근 토큰으로 마친다(옛 갱신 토큰은 이미 쓰여 다음 갱신이 거절된다)
function save(store: SqliteSessionStore, sid: string, tokens: DiscordTokens): boolean {
  try {
    return store.saveDiscordToken(sid, tokens);
  } catch (error) {
    log.error(L.dashboard.discordTokenSaveFailed({ error: messageOf(error) }));
    return true;
  }
}

// 갱신해 세션 행에 적는다. 디스코드가 갱신 토큰을 거절하면(이미 썼거나 폐기됨) 갱신 토큰을 버린다.
// 일시적인 실패(요청 한도, 장애, 앱 자격)는 접근 토큰이 남아 있으면 그것을 쓰고, 만료됐으면 예외를 던진다
async function refresh(holder: Holder): Promise<string | null> {
  const { store, sid, tokens, http, now } = holder;
  try {
    const got = tokensOf((await exchangeRefresh(http, tokens.refresh!)).data, now);
    const next = { ...got, refresh: got.refresh ?? tokens.refresh };
    failure.ok();
    paused.delete(sid);
    // 갱신하는 사이 세션이 끝났으면 행이 없어 적히지 않는다. 새 토큰은 여기서 버려진다(폐기를 요청하지 않는다. 폐기는 해당 사용자의 승인 전체를 끊어, 막 다시 로그인한 세션까지 끊는다)
    log.info(L.dashboard.discordTokenRefreshed());
    return save(store, sid, next) ? next.access : null;
  } catch (error) {
    const response = (error as { response?: { status?: number; data?: unknown } } | null)?.response;
    if ((response?.data as { error?: unknown } | undefined)?.error === "invalid_grant") {
      store.saveDiscordToken(sid, { ...tokens, refresh: null });
      log.info(L.dashboard.discordTokenRefreshRefused());
      return current(holder);
    }
    const badClient = isBadClient(response);
    failure.fail(L.dashboard.discordTokenRefreshFailed({ status: statusOf(error) ?? null, badClient }));
    const failed = Object.assign(error instanceof Error ? error : new Error(String(error)), { refresh: true });
    const pause = { until: now + RETRY_MS, error: failed };
    paused.set(sid, pause);
    // 앱 자격이 틀리면 어느 세션이든 같다
    if (badClient) allPaused = pause;
    trim(paused);
    if (alive(tokens, now)) return tokens.access;
    throw failed;
  }
}

/**
 * 이 요청 세션의 디스코드 접근 토큰. 만료가 가까우면 갱신한다. 쓸 수 있는 토큰이 없으면(토큰 없음, 만료, 복호화 실패) null 이고 세션마다 한 번 로그를 남긴다.
 * 만료됐는데 일시적으로 갱신하지 못하면 예외를 던진다
 */
async function discordTokenOf(req: TokenRequest, { http = discordHttp, now = Date.now() }: { http?: DiscordHttp; now?: number } = {}): Promise<string | null> {
  const store = tokenStoreOf(req);
  const sid = req.sessionID;
  if (!store) return null;
  const tokens = store.readDiscordTokens(sid);
  if (!tokens) {
    if (store.hasDiscordToken(sid)) tellOnce(sid, () => log.warn(L.dashboard.discordTokenUnreadable()));
    return null;
  }
  if (tokens.rejected) throw rejection();
  const holder = { store, sid, tokens, http, now };
  if (!tokens.refresh || !due(tokens, now)) return current(holder);
  return refreshed(holder);
}

// 거절된 토큰으로 디스코드에 다시 묻지 않는다. 화면에는 거절당한 상태(401)가 그대로 보인다
const rejection = () => Object.assign(logTextError(L.net.httpStatus({ status: 401 })), { response: { status: 401 } });

// 갱신한 접근 토큰. 재시도를 기다리는 중이면 아직 유효한 접근 토큰을 쓰고, 만료됐으면 기다리게 된 까닭을 던진다
async function refreshed(holder: Holder): Promise<string | null> {
  const { sid, tokens, now } = holder;
  const pause = allPaused && now < allPaused.until ? allPaused : paused.get(sid);
  if (pause && now < pause.until) {
    if (alive(tokens, now)) return tokens.access;
    throw pause.error;
  }
  let running = refreshing.get(sid);
  if (!running) {
    running = refresh(holder).finally(() => refreshing.delete(sid));
    refreshing.set(sid, running);
  }
  return running;
}

// 접근 토큰이 거절됐다고 세션 행에 적는다. 그 토큰으로는 다시 묻지 않는다(갱신하면 풀린다)
function markRejected(store: SqliteSessionStore, sid: string, refused: string) {
  const tokens = store.readDiscordTokens(sid);
  if (!tokens || tokens.rejected || tokens.access !== refused) return;
  save(store, sid, { ...tokens, rejected: true });
  log.info(L.dashboard.discordTokenRejected());
}

// 같은 사람의 다른 세션에 살아 있는 접근 토큰
function* borrowed(store: SqliteSessionStore, sid: string, userId: string, now: number) {
  for (const other of store.sessionsOf(userId)) {
    const tokens = other.sid === sid ? null : store.readDiscordTokens(other.sid);
    if (tokens && !tokens.rejected && alive(tokens, now)) yield { sid: other.sid, access: tokens.access };
  }
}

// 거절당해 앞당긴 갱신. 할 수 없거나 갱신하지 못하면 null
async function forced(holder: Omit<Holder, "tokens">): Promise<string | null> {
  const { store, sid, now } = holder;
  const tokens = store.readDiscordTokens(sid);
  if (!tokens?.refresh || now - (forcedAt.get(sid) ?? -Infinity) < FORCE_GAP_MS) return null;
  forcedAt.set(sid, now);
  trim(forcedAt);
  const next = await refreshed({ ...holder, tokens });
  return next === tokens.access ? null : next;
}

type Work = { userId: string; http?: DiscordHttp; now?: number };

/**
 * 이 요청 세션의 접근 토큰으로 use를 실행한다. 토큰이 없으면 null.
 * 디스코드가 토큰을 거절하면(401) 세션 행에 적고, 같은 사람의 다른 세션 토큰, 갱신한 토큰 순서로 다시 실행한다. 모두 안 되면 그 예외를 던진다
 */
async function withDiscordToken<T>(req: TokenRequest, { userId, http = discordHttp, now = Date.now() }: Work, use: (token: string) => Promise<T>): Promise<{ value: T } | null> {
  const store = tokenStoreOf(req);
  if (!store) return null;
  const sid = req.sessionID;
  // 거절이면 그 예외, 아니면 결과
  const attempt = async (owner: string, token: string): Promise<{ value: T } | { refused: unknown }> => {
    try {
      return { value: await use(token) };
    } catch (error) {
      if (!tokenRejected(error)) throw error;
      markRejected(store, owner, token);
      return { refused: error };
    }
  };
  let refused: unknown;
  const own = await discordTokenOf(req, { http, now }).catch((error: unknown) => {
    if (!tokenRejected(error)) throw error;
    refused = error;
    return null;
  });
  if (own) {
    const result = await attempt(sid, own);
    if ("value" in result) return result;
    refused = result.refused;
  } else if (refused === undefined) return null;
  for (const other of borrowed(store, sid, userId, now)) {
    const result = await attempt(other.sid, other.access);
    if ("value" in result) return result;
  }
  const next = await forced({ store, sid, http, now });
  const result = next ? await attempt(sid, next) : null;
  if (result && "value" in result) return result;
  throw refused;
}

/** 이 세션의 진행 중인 갱신이 끝나기를 기다린다(토큰을 다른 세션 행으로 옮기기 전에) */
async function settleRefresh(sid: string): Promise<void> {
  // 실패는 갱신을 시작한 쪽이 남긴다
  await refreshing.get(sid)?.catch(() => null);
}

/** 디스코드가 이 세션의 접근 토큰을 거절했나(401). 갱신 요청에서 앱 자격을 거절한 401 은 아니다 */
const tokenRejected = (error: unknown) => statusOf(error) === 401 && (error as { refresh?: boolean } | null)?.refresh !== true;

/** 테스트: 기억한 것을 비운다 */
function _resetTokens() {
  paused.clear();
  told.clear();
  forcedAt.clear();
  allPaused = null;
}

/** 세션이 끝났다. 기억한 것을 지운다 */
function forgetToken(sid: string) {
  told.delete(sid);
  forcedAt.delete(sid);
  paused.delete(sid);
}

export { withDiscordToken, discordTokenOf, tokensOf, settleRefresh, forgetToken, tokenRejected, _resetTokens, REFRESH_BEFORE_MS };
