// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그인한 기기(설정 페이지). 지금 사용자의 세션만 보여 주고 끊는다(세션 표에는 모든 사용자의 세션이 함께 있다).
// 최근 로그인한 상태에서만 끊을 수 있고, 서버 목록 캐시와 세션 행을 삭제한다. 디스코드 토큰 폐기는 해당 사용자의 세션이 하나도 남지 않을 때만 한다
// (폐기는 기기별이 아니라 사람과 앱 사이의 승인 단위라, 남은 기기의 토큰까지 함께 죽는다).
// "다른 기기 모두"는 이 기기도 새 세션 id로 옮긴다: 이 기기의 쿠키를 복사해 간 쪽은 이 기기와 같은 세션 id라 목록에 따로 보이지 않는다

import express from "express";
import logger from "../../infra/log/logger.ts";
const log = logger.child({ category: "dashboard" });
import { requireAuth, signedIn } from "../middleware/require-auth.ts";
import { recentLogin } from "../middleware/recent-login.ts";
import { SIGN_OUT_LOGIN_MS } from "../contract/identity.ts";
import { tokenStoreOf, type DiscordTokens, type SqliteSessionStore } from "../session-store.ts";
import { describe, handleOf, type Locate } from "../login-devices.ts";
import { startSession } from "./auth.ts";
import { revokeTokens } from "../oauth-client.ts";
import { forgetGuilds } from "../user-guilds.ts";
import { settleRefresh } from "../discord-tokens.ts";
import { assertSignedIn } from "../session-requests.ts";
import { discordHttp, type DiscordHttp } from "../discord-api.ts";
import { bestEffort } from "../../infra/best-effort.ts";
import { sendProblem } from "../problem.ts";
import { messageOf } from "../../rules/error-kind.ts";
import type { DevicePlace, LoginDevices, SignedOut } from "../contract/identity.ts";
import type { Language } from "../../rules/languages.ts";
import { viewerLanguage } from "../../ui/language.ts";
import { L } from "../../infra/log/text.ts";

/** IP 위치(dashboard/geoip). load: 목록을 그리기 전에 올린다(쓸 수 있으면 true, 화면이 출처 링크를 단다). locate: 공인 주소만 조회한다(이름은 해당 언어로) */
type Places = { load(): Promise<boolean>; locate: (ip: string, language: Language) => DevicePlace };

// 세션들을 끊는다. 일부가 실패해도 끝까지 진행한다(토큰 폐기는 기다리지 않는다. 토큰을 읽지 못해도 세션은 끊는다). 각 세션의 행을 삭제했으면 true.
// 해당 사용자의 세션이 남지 않았을 때만 디스코드 토큰을 폐기한다(승인 단위라 토큰 하나만 폐기해도 모두 폐기된다)
function signOut(store: SqliteSessionStore, http: DiscordHttp, sids: string[], userId: string) {
  let tokens: DiscordTokens | null = null;
  for (const sid of sids) {
    try {
      const found = store.readDiscordTokens(sid);
      // 접근 토큰은 만료됐을 수 있어 갱신 토큰이 있는 것을 먼저 고른다
      if (found && !tokens?.refresh) tokens = found.refresh || !tokens ? found : tokens;
    } catch (error) {
      log.warn(L.dashboard.otherDeviceTokenReadFailed({ error: messageOf(error) }));
    }
    forgetGuilds(sid);
  }
  const results = store.endAll(sids, userId);
  if (tokens && store.sessionsOf(userId).length === 0) bestEffort(log, revokeTokens(http, tokens), L.dashboard.otherDeviceTokenRevoke(), "warn");
  return results;
}

/** 해당 사용자의 모든 세션(요청한 탭 포함, 지난번에 삭제하지 못한 것까지)을 끊는다. 계정 삭제가 쓴다. 이번에 끊은 세션 수 */
function endAllSessions(store: SqliteSessionStore, userId: string, http: DiscordHttp = discordHttp): number {
  const retried = store.unsavedOf(userId);
  const results = signOut(
    store,
    http,
    store.sessionsOf(userId).map(({ sid }) => sid),
    userId,
  );
  store.endAll(retried, userId);
  return results.filter(Boolean).length;
}

/** http: 디스코드(토큰 폐기) */
function createLoginDevicesRouter({ places, http = discordHttp }: { places: Places; http?: DiscordHttp }) {
  const router = express.Router();

  // 끊은 결과로 응답한다(count는 이번에 끊은 기기). 하나라도 삭제하지 못했으면(지난번 것을 다시 삭제하기 포함) 성공으로 응답하지 않는다
  function answer(res: express.Response, results: boolean[], retried: boolean[] = []) {
    const unsaved = [...results, ...retried].filter((ok) => !ok).length;
    if (unsaved) return sendProblem(res, "sign-out-unsaved", {}, { signedOutCount: results.filter(Boolean).length, unsavedCount: unsaved });
    res.json({ count: results.length } satisfies SignedOut);
  }

  // 최근 활동순, 현재 기기가 맨 앞. 현재 기기의 기록은 이 요청에서 noteDevice가 이미 갱신했다
  router.get("/", requireAuth, async (req, res) => {
    const store = tokenStoreOf(req);
    if (!store) return sendProblem(res, "unknown-error");
    const geoip = await places.load();
    const language = viewerLanguage({ userId: signedIn(req).id, acceptLanguage: req.get("accept-language") });
    const locate: Locate = geoip ? (ip) => places.locate(ip, language) : () => null;
    const rows = store.sessionsOf(signedIn(req).id).map(({ sid, session, device }) => describe(sid, session, device, req.sessionID, locate));
    rows.sort((a, b) => Number(b.current) - Number(a.current) || (b.seenAt ?? 0) - (a.seenAt ?? 0));
    res.json({ devices: rows, geoip } satisfies LoginDevices);
  });

  // 기기 하나. 지금 기기는 여기서 끊지 않는다(로그아웃으로)
  // 끊기는 로그인한 지 2분 안에만 된다(거의 언제나 로그인 창을 거쳐 이 기기의 세션 id도 바뀐다. 이 기기의 쿠키를 복제한 쪽도 끊긴다)
  const signOutLogin = recentLogin(SIGN_OUT_LOGIN_MS);

  router.delete("/:id", requireAuth, signOutLogin, (req, res) => {
    const store = tokenStoreOf(req);
    if (!store) return sendProblem(res, "unknown-error");
    const user = signedIn(req);
    const target = store.sessionsOf(user.id).find(({ sid }) => sid !== req.sessionID && handleOf(sid) === req.params.id);
    if (!target) return sendProblem(res, "device-not-found");
    const results = signOut(store, http, [target.sid], user.id);
    log.info(L.dashboard.otherDeviceSignedOut({ by: user.username || user.id }));
    answer(res, results);
  });

  // 이 기기의 디스코드 토큰. 이전 세션 행이 지워지기 전에 읽어 새 세션 id로 옮긴다. 읽지 못하면 옮기지 않는다(서버 목록이 다시 로그인을 안내한다)
  function tokensIn(store: SqliteSessionStore, sid: string) {
    try {
      return store.readDiscordTokens(sid);
    } catch (error) {
      log.warn(L.dashboard.requestingDeviceTokenReadFailed({ error: messageOf(error) }));
      return null;
    }
  }

  // 지금 기기 말고 모두. 이 기기도 새 세션 id로 옮긴다(로그인 시각, view-as, 디스코드 토큰, 기기 기록은 그대로, CSRF 토큰은 새로)
  router.post("/sign-out-others", requireAuth, signOutLogin, async (req, res) => {
    const store = tokenStoreOf(req);
    if (!store) return sendProblem(res, "unknown-error");
    const user = signedIn(req);
    // 갱신 중인 토큰은 새 세션 행으로 옮길 수 없다(갱신이 끝나면 옮기려던 갱신 토큰은 이미 쓰였다)
    await settleRefresh(req.sessionID);
    assertSignedIn(req);
    // 지난번에 삭제하지 못한 것(이 실행에서는 이미 끊겨 목록에 없고 토큰 폐기도 했다). 이번에 끊는 것보다 먼저 구해 둔다(이번 실패를 두 번 세지 않게)
    const retried = store.unsavedOf(user.id).filter((sid) => sid !== req.sessionID);
    const others = store.sessionsOf(user.id).filter(({ sid }) => sid !== req.sessionID);
    const results = signOut(
      store,
      http,
      others.map(({ sid }) => sid),
      user.id,
    );
    if (others.length) log.info(L.dashboard.otherDevicesSignedOut({ count: others.length, by: user.username || user.id }));
    const retriedResults = store.endAll(retried, user.id);
    const oldSid = req.sessionID;
    // 최근 로그인 확인을 지났으니 있다. 없으면 0(새 세션은 절대 기한이 지나 곧바로 끝난다). 기기 기록의 로그인 시각도 이것이다
    const loginAt = req.session.loginAt ?? 0;
    const moved = await startSession(req, { user, loginAt, viewAs: req.session.viewAs, tokens: tokensIn(store, oldSid), signedInAt: loginAt, failure: L.dashboard.requestingDeviceSessionSaveFailed() });
    // 이전 세션 행을 삭제하지 못했으면 다른 기기와 같게 성공으로 응답하지 않는다. 새 세션을 저장하지 못했으면 이 기기도 로그아웃이다
    if (!moved) return store.isUnsaved(oldSid) ? answer(res, results, [...retriedResults, false]) : sendProblem(res, "login-required");
    answer(res, results, retriedResults);
  });

  return router;
}

export { createLoginDevicesRouter, endAllSessions };
