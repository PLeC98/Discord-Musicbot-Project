// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 테스트: 로그인 때 받은 디스코드 토큰과 그 사용자의 서버 목록(/users/@me/guilds).
// 토큰은 진짜 세션 저장소(임시 DB)의 세션 행에 두고, 디스코드는 가짜 HTTP로 응답한다. 사용자마다 세션 하나(sid-<사용자 ID>)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";
import type { SessionData } from "express-session";
import { fake } from "./fake.ts";
import { SqliteSessionStore } from "../../src/dashboard/session-store.ts";
import { _resetUserGuilds } from "../../src/dashboard/user-guilds.ts";
import * as sessionRequests from "../../src/dashboard/session-requests.ts";
import type { DiscordHttp } from "../../src/dashboard/discord-api.ts";
import * as secrets from "../../src/store/secrets.ts";
import { newSecretsKey } from "../../src/rules/secrets-key.ts";

/**
 * guilds: 사용자 ID → 그 사용자가 든 서버 ID(디스코드의 응답). failWith: 디스코드가 이 상태 코드로 거절한다(0이면 응답, 음수면 응답 없는 네트워크 실패).
 * 거절 오류에는 진짜 오류처럼 응답 본문과 요청 헤더(토큰)를 담는다(응답으로 새 나가지 않는지 본다)
 */
const LEAKED_BODY = "디스코드 응답 본문";

function userGuildsFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "musicbot-user-guilds-"));
  secrets._useKey(newSecretsKey());
  const store = new SqliteSessionStore({ dbPath: path.join(dir, "sessions.db") });
  const state = { guilds: new Map<string, string[]>(), failWith: 0, asked: [] as string[] };
  const http = fake<DiscordHttp>({
    get: async (_url: string, init: { headers: { Authorization: string } }) => {
      const token = init.headers.Authorization.replace(/^Bearer /, "");
      state.asked.push(token);
      const config = { headers: init.headers };
      if (state.failWith < 0) throw Object.assign(new Error("fetch failed"), { code: "ECONNRESET", config });
      if (state.failWith) throw Object.assign(new Error(`HTTP ${state.failWith}`), { response: { status: state.failWith, data: { message: LEAKED_BODY } }, config });
      const ids = state.guilds.get(token.replace(/^tok-/, "")) ?? [];
      return { data: ids.map((id) => ({ id, name: `서버 ${id}`, icon: null, owner: false, permissions: "0" })) };
    },
  });
  /** 그 사용자의 세션 행을 만들고 토큰(tok-<사용자 ID>)을 둔다. token false면 토큰 없는 세션 */
  const signIn = (userId: string, { token = true }: { token?: boolean } = {}) => {
    const sid = `sid-${userId}`;
    // 진짜 로그인 세션처럼 사용자와 로그인 시각을 둔다(스트림을 열 때 저장소에서 세션이 살아 있는지 본다)
    store.set(sid, fake<SessionData>({ cookie: { expires: new Date(Date.now() + 60_000).toISOString() }, user: { id: userId }, loginAt: Date.now() }));
    if (token) store.saveDiscordToken(sid, { access: `tok-${userId}`, refresh: null, expiresAt: null });
  };
  /** 요청에 그 사용자의 세션, 세션 저장소를 붙이고 그 세션에 묶는다(대시보드의 세션 미들웨어 뒤와 같다) */
  const middleware = (user: () => { id: string } | null) => (req: Request, res: Response, next: NextFunction) => {
    const u = user();
    // save: 실제 세션처럼 메서드를 둔다(스트림이 묶기 전에 호출한다). 이 가짜는 저장할 것이 없다
    Object.assign(req, { session: fake<Request["session"]>({ user: u, loginAt: Date.now(), save: (done?: () => void) => done?.() }), sessionID: `sid-${u?.id ?? "none"}`, sessionStore: store });
    sessionRequests.bind(req, res, next);
  };
  const reset = () => {
    _resetUserGuilds();
    state.failWith = 0;
    state.asked.length = 0;
  };
  const close = () => {
    store.close();
    _resetUserGuilds();
    secrets._useKey();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  };
  return { http, store, state, signIn, middleware, reset, close };
}

export { userGuildsFixture, LEAKED_BODY };
