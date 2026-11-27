// /api/guilds/:guildId/listening 아래. 서버의 청취 기록. 그 서버의 멤버면 보되, 볼 수 없는 음성 채널의 재생은 빠진다(usecases/listening-history)

import express from "express";
import { requireAuth } from "../middleware/require-auth.ts";
import { openGuild } from "../guild-access.ts";
import { recentPlaysFor } from "../../usecases/listening-history.ts";
import { guildStats } from "../../usecases/listening-stats.ts";
import { guildRecap } from "../../usecases/listening-recap.ts";
import { recapKey } from "../../rules/local-clock.ts";
import { sendProblem } from "../problem.ts";
import { periodOf, recapPeriodOf } from "../stats-query.ts";
import type { RecentPlay } from "../../store/listening.ts";
import type { GuildRecap, GuildStats, RecentPlayRow, RecentPlays } from "../contract/guilds.ts";

// 더 보기의 기준 시각. 숫자가 아니면 null(처음부터 본다)
const beforeOf = (value: unknown) => (typeof value === "string" && /^\d{1,15}$/.test(value) ? Number(value) : null);

const rowOf = (p: RecentPlay): RecentPlayRow => ({
  id: p.id,
  title: p.title,
  uploader: p.uploader,
  thumbnail: p.thumbnail,
  platform: p.platform,
  kind: p.kind,
  startedAt: p.startedAt,
  playedMs: p.playedMs,
  heardMs: p.heardMs,
  // 들은 시간과 같은 음원의 길이. 표시 길이는 출처가 준 값이라 실제 음원과 최대 2초까지 다를 수 있다(rules/duration-shown)
  lengthMs: p.audioLengthMs ?? p.displayLengthMs,
  endReason: p.endReason,
  listenersMax: p.listeners.max,
  over30s: p.listeners.over30s,
});

function createListeningRouter() {
  const router = express.Router();

  // 최근 재생 기록. before: 이 시작 시각보다 앞의 것(더 보기)
  router.get("/:guildId/listening/recent", requireAuth, async (req, res) => {
    const ctx = await openGuild(req, res, req.params.guildId);
    if (!ctx) return;
    const { plays, more, next } = recentPlaysFor(ctx.guild, ctx.realMember, { before: beforeOf(req.query.before) });
    res.json({ plays: plays.map(rowOf), more, next } satisfies RecentPlays);
  });

  // 서버 통계. period: 기간(없으면 최근 4주)
  router.get("/:guildId/listening/stats", requireAuth, async (req, res) => {
    const period = periodOf(req.query.period);
    if (!period) return sendProblem(res, "bad-request");
    const ctx = await openGuild(req, res, req.params.guildId);
    if (!ctx) return;
    const r = await guildStats(ctx.guild, ctx.realMember, period);
    if (!r.ok) return sendProblem(res, r.code);
    res.json({ period: r.period, timeZone: r.timeZone, from: r.from, recording: r.recording, stats: r.stats } satisfies GuildStats);
  });

  // 서버 리캡. period: 리캡 기간(없으면 가장 최근에 끝난 월)
  router.get("/:guildId/listening/recap", requireAuth, async (req, res) => {
    const period = recapPeriodOf(req.query.period);
    if (!period) return sendProblem(res, "bad-request");
    const ctx = await openGuild(req, res, req.params.guildId);
    if (!ctx) return;
    const r = await guildRecap(ctx.guild, ctx.realMember, period === "latest" ? null : period);
    if (!r.ok) return sendProblem(res, r.code);
    res.json({ period: recapKey(r.period), timeZone: r.timeZone, from: r.from, to: r.to, ongoing: r.ongoing, recording: r.recording, recap: r.recap } satisfies GuildRecap);
  });

  return router;
}

export { createListeningRouter };
