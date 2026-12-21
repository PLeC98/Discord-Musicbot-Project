// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버 배치 저장(PUT /api/me/guild-layout). 자기 배치만 다루고(경로에 사용자 id 를 받지 않는다), 저장되면 그 사용자의 모든 연결에 알린다.
// 읽기는 서버 목록(GET /api/guilds)이 함께 싣는다

import express from "express";
import logger from "../../infra/log/logger.ts";
const log = logger.child({ category: "user" });
import { requireAuth, signedIn } from "../middleware/require-auth.ts";
import { memberGuildIds } from "../user-guilds.ts";
import { assertSignedIn, sessionEnded } from "../session-requests.ts";
import { GuildLayoutBody, parse } from "../request-schemas.ts";
import { sendProblem } from "../problem.ts";
import { idsOf, isFolder, normalize, type LayoutItem } from "../../rules/guild-layout.ts";
import { guildLayoutOf, setGuildLayout } from "../../store/user-settings.ts";
import type { DiscordHttp } from "../discord-api.ts";
import type { PlayerStream } from "../player-stream.ts";
import type { GuildLayoutConflict, GuildLayoutSaved } from "../contract/guilds.ts";
import { L } from "../../infra/log/text.ts";

const drop = (items: LayoutItem[], gone: Set<string>): LayoutItem[] => items.flatMap((one): LayoutItem[] => (isFolder(one) ? [{ ...one, guilds: one.guilds.filter((id) => !gone.has(id)) }] : gone.has(one) ? [] : [one]));

/** http: 디스코드를 호출하는 HTTP 클라이언트(사용자의 서버 목록). 생략하면 진짜 */
function createGuildLayoutRouter({ stream, http }: { stream: PlayerStream; http?: DiscordHttp }) {
  const router = express.Router();

  router.put("/me/guild-layout", requireAuth, async (req, res) => {
    const body = parse(GuildLayoutBody, req.body);
    if (!body.ok) return sendProblem(res, body.code, {}, { errors: body.errors });
    const userId = signedIn(req).id;
    const { rev } = body.value;
    let items = body.value.items;
    try {
      // 나간 서버 정리. 이미 저장돼 있던 ID 만 본다: 이번에 새로 넣은 ID 는 화면이 서버 목록에서 본 것이고, 새 목록도 10초까지 묵어 그 사이 든 서버가 없을 수 있다.
      // 묵은 목록(다른 세션이 받은 것일 수 있다)에 없으면 새 목록으로 다시 보고 거기에도 없을 때만 뺀다. 목록을 받지 못하면 정리하지 않는다.
      // 사용자는 있고 봇만 없는 서버는 사용자 목록에 있어 남는다(봇이 돌아오면 그 자리)
      const stored = new Set(idsOf(guildLayoutOf(userId)?.items ?? []));
      const ids = idsOf(items).filter((id) => stored.has(id));
      let gone = new Set<string>();
      const known = ids.length ? (await memberGuildIds(req, userId, { stale: true, http })).ids : null;
      if (known && ids.some((id) => !known.has(id))) {
        const fresh = (await memberGuildIds(req, userId, { fresh: true, http })).ids;
        if (fresh) gone = new Set(ids.filter((id) => !fresh.has(id)));
      }
      // 목록을 기다리는 사이 세션이 끝났으면 저장하지 않는다
      assertSignedIn(req);
      items = normalize(gone.size ? drop(items, gone) : items);
      const saved = setGuildLayout(userId, rev, items);
      if (!saved.ok) {
        log.debug(L.user.guildLayoutConflict({ userId, sent: rev, stored: saved.layout.rev }));
        return sendProblem(res, "guild-layout-conflict", {}, { layout: saved.layout } satisfies GuildLayoutConflict);
      }
      log.debug(L.user.guildLayoutSaved({ userId, rev: saved.layout.rev, guilds: idsOf(items).length, folders: items.filter(isFolder).length, pruned: gone.size }));
      stream.notifyUser(userId);
      res.json({ layout: saved.layout } satisfies GuildLayoutSaved);
    } catch (error) {
      if (sessionEnded(res, error)) return;
      log.error(L.user.guildLayoutSaveFailed({ userId }), error);
      sendProblem(res, "settings-save-failed");
    }
  });

  return router;
}

export { createGuildLayoutRouter };
