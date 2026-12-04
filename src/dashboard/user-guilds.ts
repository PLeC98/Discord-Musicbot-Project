// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 사용자가 든 서버(로그인 때 받은 토큰으로 디스코드의 /users/@me/guilds). 초대 화면(관리하는 서버)과,
// 서버 목록, SSE 연결, 봇 상태 탭이 쓴다. 이 목록은 낡을 수 있어 보고 조작하는 권한 판정에는 쓰지 않는다

import type { Request } from "express";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "dashboard" });
import { repeatingFailure, type FailureLog } from "../infra/repeating-failure.ts";
import { codeOf, messageOf } from "../rules/error-kind.ts";
import { DISCORD_API, discordHttp, type DiscordHttp } from "./discord-api.ts";
import { tokenStoreOf } from "./session-store.ts";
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

// 캐시 항목. guilds가 null이면 토큰이 거절됐다(401): 다시 로그인할 때까지 조회하지 않는다(401은 디스코드의 IP 차단 한도에 든다)
type Kept = { at: number; usedAt: number; guilds: UserGuild[] | null };
const kept = new Map<string, Kept>();
// 받는 중. 같은 세션이 한꺼번에 요청하면(서버 목록과 SSE 연결) 진행 중인 요청 하나를 공유한다
const loading = new Map<string, Promise<UserGuild[]>>();

const statusOf = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status;
const failureOf = (error: unknown) => {
  const status = statusOf(error);
  return status ? `HTTP ${status}` : String(codeOf(error) ?? messageOf(error));
};
// 로그인 세션(key)마다 따로 센다(한 사용자만 계속 실패하면 다른 사용자의 성공이 복구로 잘못 찍힌다). 해소되면 삭제한다
const failures = new Map<string, { refresh: ReturnType<typeof repeatingFailure>; list: ReturnType<typeof repeatingFailure> }>();
const failuresOf = (key: string) => {
  let one = failures.get(key);
  if (!one) {
    const to: FailureLog = { error: (line) => log.warn(line), info: (line) => log.info(line) };
    failures.set(key, (one = { refresh: repeatingFailure(to, L.dashboard.userGuildsRefresh()), list: repeatingFailure(to, L.dashboard.userGuildsList()) }));
  }
  return one;
};

// 토큰을 풀지 못했다고 알린 세션과 그때(세션마다 한 번. IDLE_MS 넘게 쓰지 않거나 세션이 끝나면 잊는다)
const unreadableTold = new Map<string, number>();

function sweep(now: number) {
  for (const [key, entry] of kept) if (now - entry.usedAt >= IDLE_MS) kept.delete(key);
  for (const [key, at] of unreadableTold) if (now - at >= IDLE_MS) unreadableTold.delete(key);
}

function load(key: string, token: string, http: DiscordHttp, now: number) {
  const running = loading.get(key);
  if (running) return running;
  const started = http
    .get<UserGuild[]>(`${DISCORD_API}/users/@me/guilds`, { headers: { Authorization: `Bearer ${token}` } })
    .then((res) => {
      kept.set(key, { at: now, usedAt: now, guilds: res.data });
      const one = failures.get(key);
      one?.refresh.ok();
      one?.list.ok();
      failures.delete(key);
      return res.data;
    })
    .catch((error: unknown) => {
      // 거절된 토큰은 다시 로그인할 때까지 그대로다(디스코드 토큰은 7일이라 오래 쓰는 세션에서는 만료로도 거절된다). 세션마다 처음 한 번만 로그를 남기고 그 뒤로는 디스코드에 묻지 않는다
      if (statusOf(error) === 401) {
        kept.set(key, { at: now, usedAt: now, guilds: null });
        log.info(L.dashboard.userGuildsRejected());
      }
      throw error;
    })
    .finally(() => loading.delete(key));
  loading.set(key, started);
  return started;
}

type ListOptions = { fresh?: boolean; stale?: boolean; http?: DiscordHttp; now?: number };

/** 캐시 항목을 그대로 쓸 수 있나. 401을 받은 항목이면 예외를 던진다 */
function keptList(hit: Kept | undefined, now: number, fresh: boolean) {
  if (!hit) return null;
  hit.usedAt = now;
  if (!hit.guilds) throw Object.assign(logTextError(L.net.httpStatus({ status: 401 })), { response: { status: 401 } });
  return now - hit.at < (fresh ? FRESH_GAP_MS : KEEP_MS) ? hit.guilds : null;
}

/**
 * 사용자의 서버 전부. key는 세션 ID(캐시 항목의 키), fresh면 KEEP_MS 안이어도 다시 받는다(FRESH_GAP_MS 안이면 캐시된 것).
 * stale이면 KEEP_MS를 넘은 목록도 바로 주고 새로 받기는 뒤에서 한다(자주 갱신하는 표시가 디스코드를 기다리지 않게).
 * 디스코드가 거절하면 상태와 본문을 담은 오류를 던진다(discord-api). 401을 받은 세션은 다시 로그인할 때까지 조회하지 않고 401 예외를 던진다
 */
async function userGuilds(key: string, token: string, options: ListOptions = {}): Promise<UserGuild[]> {
  const { fresh = false, stale = false, http = discordHttp, now = Date.now() } = options;
  sweep(now);
  const hit = kept.get(key);
  const usable = keptList(hit, now, fresh);
  if (usable) return usable;
  const next = load(key, token, http, now);
  if (!hit?.guilds || !stale || fresh) return next;
  next.catch((error: unknown) => {
    // 뒤에서 받다 실패하면 다음 요청이 다시 받는다
    if (statusOf(error) !== 401) failuresOf(key).refresh.fail(L.dashboard.userGuildsRefreshFailure({ error: failureOf(error) }));
  });
  return hit.guilds;
}

/** 이 요청 세션의 디스코드 토큰. 칸은 있는데 풀지 못하면(SECRETS_KEY 가 바뀐 경우) 세션마다 한 번 warn 을 남기고 null 을 돌려준다 */
function discordTokenOf(req: Pick<Request, "sessionID" | "sessionStore">, now = Date.now()): string | null {
  const store = tokenStoreOf(req);
  const token = store?.readDiscordToken(req.sessionID) ?? null;
  if (!token && !unreadableTold.has(req.sessionID) && store?.hasDiscordToken(req.sessionID)) {
    unreadableTold.set(req.sessionID, now);
    log.warn(L.dashboard.discordTokenUnreadable());
  }
  return token;
}

/** 서버 목록을 받지 못한 까닭(브라우저에 보낸다). 오류에서 HTTP 상태만 읽는다 */
function unavailableOf(error: unknown): GuildsUnavailable {
  const status = statusOf(error) ?? null;
  return { reason: status === 401 ? "rejected" : status === 429 ? "limited" : "failed", status };
}

/**
 * 이 요청의 사용자가 든 서버 ID. 받지 못하면 ids가 null이고 호출부는 멤버 캐시만 본다(서버마다 REST로 돌아가지 않는다).
 * unavailable: 받지 못한 까닭. 토큰이 없거나(토큰을 두기 전의 세션, SECRETS_KEY를 바꿈) 거절됐으면(만료, 다른 기기의 폐기) 다시 로그인하면 받는다
 */
async function memberGuildIds(req: Pick<Request, "sessionID" | "sessionStore">, { stale = false, http = discordHttp }: { stale?: boolean; http?: DiscordHttp } = {}): Promise<{ ids: Set<string> | null; unavailable: GuildsUnavailable | null }> {
  const token = discordTokenOf(req);
  if (!token) return { ids: null, unavailable: { reason: "no-token", status: null } };
  try {
    const guilds = await userGuilds(req.sessionID, token, { stale, http });
    return { ids: new Set(guilds.map((g) => g.id)), unavailable: null };
  } catch (error) {
    if (statusOf(error) !== 401) failuresOf(req.sessionID).list.fail(L.dashboard.userGuildsListFailure({ error: failureOf(error) }));
    return { ids: null, unavailable: unavailableOf(error) };
  }
}

/** 세션이 끝났다(로그아웃, 기기 해제). 캐시된 목록을 버린다 */
const forgetGuilds = (key: string) => {
  kept.delete(key);
  unreadableTold.delete(key);
};

/** 테스트: 캐시를 비운다 */
function _resetUserGuilds() {
  kept.clear();
  loading.clear();
  unreadableTold.clear();
}

export { userGuilds, memberGuildIds, discordTokenOf, unavailableOf, forgetGuilds, _resetUserGuilds, KEEP_MS, FRESH_GAP_MS, IDLE_MS };
export type { UserGuild };
