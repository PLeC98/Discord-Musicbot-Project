// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /api/guilds 아래. 호출하는 유스케이스마다 라우터를 나눈다

import express from "express";
import { inGuild } from "../../infra/guild-context.ts";
import type { PlayerStream } from "../player-stream.ts";
import { createGuildListRouter } from "./guild-list.ts";
import { createPlayerEventsRouter, nudgeAfterChange } from "./player-events.ts";
import { createGuildSettingsRouter } from "./guild-settings.ts";
import { createPlayerRouter } from "./player.ts";
import { createListeningRouter } from "./listening.ts";

function createGuildsRouter({ stream }: { stream: PlayerStream }) {
  const router = express.Router();
  // 서버 하나의 경로는 그 서버의 문맥에서 돈다(실행한 프로세스, 새어 나온 오류가 그 서버로 간다)
  router.use("/:guildId", (req, _res, next) => inGuild(req.params.guildId, next));
  router.use(nudgeAfterChange(stream), createGuildListRouter(), createPlayerEventsRouter({ stream }), createGuildSettingsRouter(), createPlayerRouter(), createListeningRouter());
  return router;
}

export { createGuildsRouter };
