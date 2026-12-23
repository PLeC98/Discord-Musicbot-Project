// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /api/me/listening 아래. 지금 로그인한 사람의 청취 기록(개인 기록)만 다룬다(디스코드 /privacy와 같은 처리)

import express from "express";
import logger from "../../infra/log/logger.ts";
import { L } from "../../infra/log/text.ts";
import { messageOf } from "../../rules/error-kind.ts";
import { requireAuth } from "../middleware/require-auth.ts";
import { sendProblem } from "../problem.ts";
import { parse, HistoryDeleteBody, IncognitoBody, MyListeningBody, OfferCloseBody, RecapAnnounceBody, RetentionBody, TimeZoneBody } from "../request-schemas.ts";
import { setMyRetention } from "../../usecases/listening-retention.ts";
import { countMyHistory, deleteMyHistory, myGuildsOf, myPlaysFor } from "../../usecases/listening-history.ts";
import type { RecentPersonal } from "../../store/listening-personal.ts";
import { closeOffer, offerDue } from "../../usecases/listening-offer.ts";
import { personalState, setIncognito, setPersonalListening } from "../../usecases/listening-settings.ts";
import { hostTimeZone, setMyTimeZone } from "../../usecases/listening-time-zone.ts";
import { userStats } from "../../usecases/listening-stats.ts";
import { userRecap } from "../../usecases/listening-recap.ts";
import { recapKey } from "../../rules/local-clock.ts";
import { clipOf, clipTokens, readToken } from "../recap-clips.ts";
import { artImageOf, artTokens, readArtToken } from "../recap-art.ts";
import { myAnnounceReply, myRecapBanner } from "../../usecases/recap-announce.ts";
import { memberOf } from "../guild-access.ts";
import { limiter } from "../rate-limits.ts";
import config from "../../config/index.ts";
import { beforeOf, cursorText, guildOf, historyQueryOf, periodOf, recapPeriodOf } from "../stats-query.ts";
import * as userSettings from "../../store/user-settings.ts";
import type { MyListening, MyPlayRow, MyPlays, MyRecap, MyStats, RecapBannerReply } from "../contract/identity.ts";
import type { HistoryCount, HistoryDeleted, RecapAnnounceBody as RecapAnnounceSetting, RecapAnnounceReply } from "../contract/guilds.ts";

const log = logger.child({ category: "dashboard" });
const myListeningRouter = express.Router();

const mine = (userId: string): MyListening => ({ state: personalState(userId), timeZone: userSettings.timeZoneSetOf(userId), defaultTimeZone: hostTimeZone(), retention: userSettings.retentionOf(userId), ageConfirmed: userSettings.agreedAtOf(userId) !== null, offer: offerDue(userId) });

myListeningRouter.get("/", requireAuth, (req, res) => {
  res.json(mine(req.session.user!.id));
});

myListeningRouter.put("/", requireAuth, (req, res) => {
  const body = parse(MyListeningBody, req.body);
  if (!body.ok) return sendProblem(res, body.code, {}, { errors: body.errors });
  const userId = req.session.user!.id;
  const result = setPersonalListening(userId, body.value.action, Date.now(), { agreed: body.value.agreed === true });
  if (!result.ok) return sendProblem(res, result.code);
  res.json(mine(userId));
});

// 비공개 세션 { minutes }. null이면 끈다. 개인 기록이 켜져 있을 때만 켠다
myListeningRouter.put("/incognito", requireAuth, (req, res) => {
  const body = parse(IncognitoBody, req.body);
  if (!body.ok) return sendProblem(res, body.code);
  const userId = req.session.user!.id;
  const result = setIncognito(userId, body.value.minutes);
  if (!result.ok) return sendProblem(res, result.code);
  res.json(mine(userId));
});

// 켜라는 안내 닫기 { declined }
myListeningRouter.put("/offer", requireAuth, (req, res) => {
  const body = parse(OfferCloseBody, req.body);
  if (!body.ok) return sendProblem(res, body.code);
  const userId = req.session.user!.id;
  const result = closeOffer(userId, body.value.declined);
  if (!result.ok) return sendProblem(res, result.code);
  res.json(mine(userId));
});

// 내 기록의 보관 기간 { months }. null이면 무기한
myListeningRouter.put("/retention", requireAuth, (req, res) => {
  const body = parse(RetentionBody, req.body);
  if (!body.ok) return sendProblem(res, body.code, {}, { errors: body.errors });
  const userId = req.session.user!.id;
  const result = setMyRetention(userId, body.value.months);
  if (!result.ok) return sendProblem(res, result.code);
  res.json(mine(userId));
});

// 내 통계의 시간대 { timeZone }. null이면 봇 시스템의 시간대를 쓴다
myListeningRouter.put("/time-zone", requireAuth, (req, res) => {
  const body = parse(TimeZoneBody, req.body);
  if (!body.ok) return sendProblem(res, body.code, {}, { errors: body.errors });
  const userId = req.session.user!.id;
  const result = setMyTimeZone(userId, body.value.timeZone);
  if (!result.ok) return sendProblem(res, result.code);
  res.json(mine(userId));
});

// 대시보드에서 새 리캡을 알리는 주기(배너와 점. 서버의 공지 주기와 별개다)
myListeningRouter.get("/recap-announce", requireAuth, (req, res) => {
  res.json({ cadence: userSettings.recapAnnounceOf(req.session.user!.id) } satisfies RecapAnnounceSetting);
});
myListeningRouter.put("/recap-announce", requireAuth, (req, res) => {
  const body = parse(RecapAnnounceBody, req.body);
  if (!body.ok) return sendProblem(res, body.code, {}, { errors: body.errors });
  const userId = req.session.user!.id;
  try {
    userSettings.setRecapAnnounce(userId, body.value.cadence);
  } catch (error) {
    log.error(L.dashboard.recapAnnounceSaveFailed({ userId, error: messageOf(error) }));
    return sendProblem(res, "settings-save-failed");
  }
  res.json({ cadence: userSettings.recapAnnounceOf(userId) } satisfies RecapAnnounceSetting);
});

// 최근 들은 기록. before: 앞 응답의 next(더 보기), q, range: 찾기, guild: 그 서버에서 들은 것만
myListeningRouter.get("/recent", requireAuth, (req, res) => {
  const query = historyQueryOf(req.query);
  const guildId = guildOf(req.query.guild);
  if (!query || guildId === undefined) return sendProblem(res, "bad-request");
  const guilds = req.app.locals.bot.client.guilds.cache;
  const rowOf = (p: RecentPersonal): MyPlayRow => ({
    playId: p.playId,
    guildName: guilds.get(p.guildId)?.name ?? null,
    title: p.title,
    uploader: p.uploader,
    thumbnail: p.thumbnail,
    platform: p.platform,
    kind: p.kind,
    startedAt: p.startedAt,
    heardMs: p.heardMs,
    togetherMs: p.togetherMs,
    // 청취 시간과 같은 음원의 길이. 표시 길이는 출처가 준 값이라 실제 음원과 최대 2초까지 다를 수 있다(rules/duration-shown)
    lengthMs: p.audioLengthMs ?? p.displayLengthMs,
    endReason: p.endReason,
    mine: p.mine,
  });
  const { plays, more, next } = myPlaysFor(req.session.user!.id, { before: beforeOf(req.query.before), query, guildId });
  res.json({ plays: plays.map(rowOf), more, next: cursorText(next), guilds: myGuildsOf(req.session.user!.id).map((id) => ({ id, name: guilds.get(id)?.name ?? null })) } satisfies MyPlays);
});

// 찾기 결과 중 지울 수 있는 재생 수(지우기 확인 창)
myListeningRouter.get("/recent/count", requireAuth, async (req, res) => {
  const query = historyQueryOf(req.query);
  const guildId = guildOf(req.query.guild);
  if (!query || guildId === undefined) return sendProblem(res, "bad-request");
  res.json({ count: await countMyHistory(req.session.user!.id, query, guildId) } satisfies HistoryCount);
});

// 내 기록에서 재생 지우기 { ids } 또는 { query, guild }. 끝난 재생만
myListeningRouter.post("/recent/delete", requireAuth, async (req, res) => {
  const body = parse(HistoryDeleteBody, req.body ?? {});
  if (!body.ok) return sendProblem(res, body.code);
  const user = req.session.user!;
  const target = "ids" in body.value ? body.value : { query: body.value.query, guildId: body.value.guild ?? null };
  const r = await deleteMyHistory(user.id, target);
  if (!r.ok) return sendProblem(res, r.code);
  res.json({ deleted: r.deleted } satisfies HistoryDeleted);
});

// 내 통계. period: 기간(없으면 최근 4주, 리캡과 같은 기간의 키도), guild: 그 서버에서 들은 것만
myListeningRouter.get("/stats", requireAuth, async (req, res) => {
  const period = periodOf(req.query.period);
  const guild = req.query.guild;
  if (!period || (guild !== undefined && (typeof guild !== "string" || !/^\d{1,20}$/.test(guild)))) return sendProblem(res, "bad-request");
  const r = await userStats(req.session.user!.id, period, guild ?? null);
  if (!r.ok) return sendProblem(res, r.code);
  const names = req.app.locals.bot.client.guilds.cache;
  res.json({ period: r.period, timeZone: r.timeZone, from: r.from, to: r.to, recording: r.recording, stats: r.stats, available: r.available, guilds: r.guilds.map((id) => ({ id, name: names.get(id)?.name ?? null })) } satisfies MyStats);
});

// 내 리캡(모든 서버). period: 리캡 기간(없으면 가장 최근에 끝난 월)
myListeningRouter.get("/recap", requireAuth, async (req, res) => {
  const period = recapPeriodOf(req.query.period);
  if (!period) return sendProblem(res, "bad-request");
  const r = await userRecap(req.session.user!.id, period === "latest" ? null : period, Date.now(), req.app.locals.bot.client);
  if (!r.ok) return sendProblem(res, r.code);
  const userId = req.session.user!.id;
  const clips = clipTokens(userId, r.recap, r.songKeys);
  res.json({ period: recapKey(r.period), timeZone: r.timeZone, from: r.from, to: r.to, ongoing: r.ongoing, recording: r.recording, recap: r.recap, extras: r.extras, clips, arts: artTokens(userId, [r.recap, r.extras, clips]), available: r.available } satisfies MyRecap);
});

// 지금 알릴 새 내 리캡(물을 때 계산하고 잠시 기억한다)
myListeningRouter.get("/recap/announce", requireAuth, async (req, res) => {
  res.json((await myAnnounceReply(req.session.user!.id)) satisfies RecapAnnounceReply);
});

// 서버 목록 위 새 리캡 배너. 봇이 있고 내가 지금 멤버인 서버만
myListeningRouter.get("/recap/banner", requireAuth, async (req, res) => {
  const userId = req.session.user!.id;
  const guilds = req.app.locals.bot.client.guilds.cache;
  const isMember = async (guildId: string) => {
    const guild = guilds.get(guildId);
    return Boolean(guild && (await memberOf(guild, userId)));
  };
  res.json((await myRecapBanner(userId, isMember)) satisfies RecapBannerReply);
});

// 리캡 이야기 모드의 곡 소리 구간. 리캡 응답이 준 해당 사용자의 표로만 받는다. 한 이야기에서 여러 곡을 잇달아 받아 일반 API 한도와 따로 센다
const clipLimiter = limiter(() => config.dashboard.rateLimit.apiMax);
myListeningRouter.get("/clip/:token", requireAuth, clipLimiter, async (req: express.Request<{ token: string }>, res) => {
  const key = readToken(req.params.token, req.session.user!.id);
  if (!key) return res.status(404).end();
  // 요청이 끊기면 아직 시작하지 않은 자르기를 버린다
  const gone = new AbortController();
  res.on("close", () => gone.abort());
  const clip = await clipOf(key, req.session.user!.id, gone.signal);
  if (clip === "busy") return res.status(503).end();
  if (!clip) return res.status(404).end();
  res.set("Cache-Control", "private, max-age=7200");
  res.type("audio/aac").send(clip);
});

// 리캡 공유 이미지의 그림 프록시. 리캡 응답이 준 해당 사용자의 표로만 받는다
myListeningRouter.get("/art/:token", requireAuth, async (req: express.Request<{ token: string }>, res) => {
  const url = readArtToken(req.params.token, req.session.user!.id);
  if (!url) return res.status(404).end();
  const jpeg = await artImageOf(url);
  if (!jpeg) return res.status(502).end();
  res.set("Cache-Control", "private, max-age=7200");
  res.type("image/jpeg").send(jpeg);
});

export { myListeningRouter };
