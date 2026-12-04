// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 봇 초대(/api/invite). 로그인 때 받은 토큰으로 디스코드에서 서버 목록을 받아, 서버 관리 권한이 있고 지금 봇이 없는 서버를 준다

import express from "express";
import logger from "../../infra/log/logger.ts";
const log = logger.child({ category: "dashboard" });
import { requireAuth, signedIn } from "../middleware/require-auth.ts";
import { sendProblem } from "../problem.ts";
import { unavailableOf } from "../user-guilds.ts";
import { tokenRejected, withDiscordToken } from "../discord-tokens.ts";
import { canInvite, managedGuilds } from "../invite.ts";
import { guildIconUrl } from "../images.ts";
import { inviteUrl } from "../../rules/invite-url.ts";
import { messageOf } from "../../rules/error-kind.ts";
import { appIdOf } from "../../infra/app-id.ts";
import { discordHttp, type DiscordHttp } from "../discord-api.ts";
import type { InviteList } from "../contract/invite.ts";
import { L } from "../../infra/log/text.ts";

const statusOf = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status;

/** http: 디스코드를 호출하는 HTTP 클라이언트. 생략하면 진짜(fetch) */
function createInviteRouter({ http = discordHttp }: { http?: DiscordHttp } = {}) {
  const router = express.Router();

  // fresh=1: 갱신 버튼. 잠깐 캐시된 목록을 건너뛰고 디스코드에 다시 조회한다
  router.get("/", requireAuth, async (req, res) => {
    const { client } = req.app.locals.bot;
    if (!client.isReady()) return sendProblem(res, "bot-not-ready");
    const user = signedIn(req);
    if (!canInvite(user.id)) return sendProblem(res, "invite-unavailable");

    try {
      // 토큰이 없다: 토큰을 두기 전의 세션이거나 SECRETS_KEY를 바꿨다
      const got = await withDiscordToken(req, { userId: user.id, http }, (token) => managedGuilds({ key: req.sessionID, userId: user.id, token }, { fresh: req.query.fresh === "1", http }));
      if (!got) return res.json({ state: "relogin", unavailable: { reason: "no-token", status: null } } satisfies InviteList);
      const managed = got.value;
      // 봇이 든 서버는 현재 값으로 뺀다(초대해 봇이 들면 바로 빠진다)
      const guilds = managed.filter((g) => !client.guilds.cache.has(g.id)).map((g) => ({ id: g.id, name: g.name, icon: guildIconUrl(g.id, g.icon), inviteUrl: inviteUrl(appIdOf(), g.id) }));
      res.json({ state: "ready", guilds } satisfies InviteList);
    } catch (error) {
      const status = statusOf(error);
      // 토큰이 만료됐거나 사용자가 디스코드에서 승인을 취소했다
      if (tokenRejected(error)) return res.json({ state: "relogin", unavailable: unavailableOf(error) } satisfies InviteList);
      if (status === 429) return sendProblem(res, "rate-limited");
      log.warn(L.dashboard.inviteGuildsFailed({ status: status ?? null, error: messageOf(error) }));
      sendProblem(res, "unknown-error");
    }
  });

  return router;
}

export { createInviteRouter };
