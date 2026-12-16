// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /api/guilds/:guildId/listening 아래. 서버의 청취 기록. 그 서버의 멤버면 보되, 볼 수 없는 음성 채널의 재생은 빠진다(usecases/listening-history)

import express from "express";
import { requireAuth } from "../middleware/require-auth.ts";
import { openGuild } from "../guild-access.ts";
import { countGuildHistory, deleteGuildHistory, recentPlaysFor } from "../../usecases/listening-history.ts";
import { isServerManager } from "../../usecases/permissions.ts";
import { parse, HistoryDeleteBody } from "../request-schemas.ts";
import { guildStats } from "../../usecases/listening-stats.ts";
import { guildRecap } from "../../usecases/listening-recap.ts";
import { recapKey } from "../../rules/local-clock.ts";
import { clipTokens } from "../recap-clips.ts";
import { cardLimiter, cardStyleOf, sendRecapCard } from "../recap-cards.ts";
import { viewerLanguage } from "../../ui/language.ts";
import { guildAnnounceReply } from "../../usecases/recap-announce.ts";
import { sendProblem } from "../problem.ts";
import { beforeOf, cursorText, historyQueryOf, periodOf, recapPeriodOf } from "../stats-query.ts";
import type { RecentPlay } from "../../store/listening.ts";
import type { GuildRecap, GuildStats, RecapAnnounceReply, RecentPlayRow, RecentPlays, HistoryCount, HistoryDeleted } from "../contract/guilds.ts";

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
  // 청취 시간과 같은 음원의 길이. 표시 길이는 출처가 준 값이라 실제 음원과 최대 2초까지 다를 수 있다(rules/duration-shown)
  lengthMs: p.audioLengthMs ?? p.displayLengthMs,
  endReason: p.endReason,
  listenersMax: p.listeners.max,
});

function createListeningRouter() {
  const router = express.Router();

  // 최근 재생 기록. before: 앞 응답의 next(더 보기), q, range: 찾기
  router.get("/:guildId/listening/recent", requireAuth, async (req, res) => {
    const query = historyQueryOf(req.query);
    if (!query) return sendProblem(res, "bad-request");
    const ctx = await openGuild(req, res, req.params.guildId);
    if (!ctx) return;
    const { plays, more, next } = recentPlaysFor(ctx.guild, ctx.realMember, { before: beforeOf(req.query.before), query });
    res.json({ plays: plays.map(rowOf), more, next: cursorText(next), canDelete: isServerManager(ctx.member) } satisfies RecentPlays);
  });

  // 찾기 결과 중 지울 수 있는 재생 수(지우기 확인 창). 서버 관리자만
  router.get("/:guildId/listening/recent/count", requireAuth, async (req, res) => {
    const query = historyQueryOf(req.query);
    if (!query) return sendProblem(res, "bad-request");
    const ctx = await openGuild(req, res, req.params.guildId);
    if (!ctx) return;
    if (!isServerManager(ctx.member)) return sendProblem(res, "must-server-manager");
    res.json({ count: await countGuildHistory(ctx.guild, ctx.realMember, query) } satisfies HistoryCount);
  });

  // 서버 기록에서 재생 지우기 { ids } 또는 { query }. 서버 관리자만, 보는 사람이 볼 수 있는 끝난 재생만
  router.post("/:guildId/listening/recent/delete", requireAuth, async (req, res) => {
    const body = parse(HistoryDeleteBody, req.body ?? {});
    if (!body.ok) return sendProblem(res, body.code);
    const ctx = await openGuild(req, res, req.params.guildId);
    if (!ctx) return;
    const r = await deleteGuildHistory({ guild: ctx.guild, member: ctx.member, viewer: ctx.realMember }, body.value);
    if (!r.ok) return sendProblem(res, r.code);
    res.json({ deleted: r.deleted } satisfies HistoryDeleted);
  });

  // 서버 통계. period: 기간(없으면 최근 4주, 리캡과 같은 기간의 키도)
  router.get("/:guildId/listening/stats", requireAuth, async (req, res) => {
    const period = periodOf(req.query.period);
    if (!period) return sendProblem(res, "bad-request");
    const ctx = await openGuild(req, res, req.params.guildId);
    if (!ctx) return;
    const r = await guildStats(ctx.guild, ctx.realMember, period);
    if (!r.ok) return sendProblem(res, r.code);
    res.json({ period: r.period, timeZone: r.timeZone, from: r.from, to: r.to, recording: r.recording, stats: r.stats, available: r.available } satisfies GuildStats);
  });

  // 서버 리캡. period: 리캡 기간(없으면 가장 최근에 끝난 월)
  router.get("/:guildId/listening/recap", requireAuth, async (req, res) => {
    const period = recapPeriodOf(req.query.period);
    if (!period) return sendProblem(res, "bad-request");
    const ctx = await openGuild(req, res, req.params.guildId);
    if (!ctx) return;
    const r = await guildRecap(ctx.guild, ctx.realMember, period === "latest" ? null : period, { extras: true });
    if (!r.ok) return sendProblem(res, r.code);
    res.json({ period: recapKey(r.period), timeZone: r.timeZone, from: r.from, to: r.to, ongoing: r.ongoing, recording: r.recording, recap: r.recap, extras: r.extras, clips: clipTokens(req.session.user!.id, r.recap, r.songKeys), available: r.available } satisfies GuildRecap);
  });

  // 서버 리캡 카드(JPEG, 공유용). 리캡과 같은 기간, 같은 거르기. 글은 보는 사람의 언어
  router.get("/:guildId/listening/recap/card", requireAuth, cardLimiter, async (req: express.Request<{ guildId: string }>, res) => {
    const period = recapPeriodOf(req.query.period);
    const style = cardStyleOf(req.query.style);
    if (!period || !style) return sendProblem(res, "bad-request");
    const ctx = await openGuild(req, res, req.params.guildId);
    if (!ctx) return;
    const r = await guildRecap(ctx.guild, ctx.realMember, period === "latest" ? null : period);
    if (!r.ok) return sendProblem(res, r.code);
    const language = viewerLanguage({ userId: req.session.user!.id, acceptLanguage: req.get("accept-language") ?? null });
    await sendRecapCard(res, req.session.user!.id, { recap: r.recap, scope: "guild", name: ctx.guild.name, owner: null, ownerId: ctx.guild.id, period: r.period, ongoing: r.ongoing, language, style, brand: ctx.guild.client.user.username, brandArt: ctx.guild.client.user.displayAvatarURL({ extension: "png", size: 128, forceStatic: true }) });
  });

  // 지금 알릴 새 서버 리캡(매시간 계산해 둔 것을 내 알림 주기로 거른다). 리캡이 열린 기간 키만 담는다
  router.get("/:guildId/listening/recap/announce", requireAuth, async (req, res) => {
    const ctx = await openGuild(req, res, req.params.guildId);
    if (!ctx) return;
    res.json(guildAnnounceReply(ctx.guild.id, req.session.user!.id) satisfies RecapAnnounceReply);
  });

  return router;
}

export { createListeningRouter };
