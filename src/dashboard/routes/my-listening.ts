// /api/me/listening 아래. 지금 로그인한 사람의 청취 기록(개인 기록)만 다룬다(디스코드 /privacy와 같은 처리)

import express from "express";
import { requireAuth } from "../middleware/require-auth.ts";
import { sendProblem } from "../problem.ts";
import { parse, MyListeningBody, RecapExcludeBody, RetentionBody, TimeZoneBody } from "../request-schemas.ts";
import { setMyRetention } from "../../usecases/listening-retention.ts";
import * as listeningPersonal from "../../store/listening-personal.ts";
import type { RecentPersonal } from "../../store/listening-personal.ts";
import { personalState, setPersonalListening } from "../../usecases/listening-settings.ts";
import { hostTimeZone, setMyTimeZone } from "../../usecases/listening-time-zone.ts";
import { userStats } from "../../usecases/listening-stats.ts";
import { excludedOf, setMyRecapExcluded, userRecap } from "../../usecases/listening-recap.ts";
import { recapKey } from "../../rules/local-clock.ts";
import { clipOf, clipTokens, readToken } from "../recap-clips.ts";
import { cardLimiter, cardStyleOf, sendRecapCard } from "../recap-cards.ts";
import { viewerLanguage } from "../../ui/language.ts";
import { myAnnounceReply } from "../../usecases/recap-announce.ts";
import { limiter } from "../rate-limits.ts";
import config from "../../config/index.ts";
import { periodOf, recapPeriodOf } from "../stats-query.ts";
import * as userSettings from "../../store/user-settings.ts";
import type { MyListening, MyPlayRow, MyPlays, MyRecap, MyStats } from "../contract/identity.ts";
import type { RecapAnnounceReply, RecapExcludedReply } from "../contract/guilds.ts";

/** 한 번에 보여 줄 기록 수 */
const PAGE = 30;

// 더 보기의 기준 시각. 숫자가 아니면 null(처음부터 본다)
const beforeOf = (value: unknown) => (typeof value === "string" && /^\d{1,15}$/.test(value) ? Number(value) : null);

const myListeningRouter = express.Router();

const mine = (userId: string): MyListening => ({ state: personalState(userId), timeZone: userSettings.timeZoneSetOf(userId), defaultTimeZone: hostTimeZone(), retention: userSettings.retentionOf(userId) });

myListeningRouter.get("/", requireAuth, (req, res) => {
  res.json(mine(req.session.user!.id));
});

myListeningRouter.put("/", requireAuth, (req, res) => {
  const body = parse(MyListeningBody, req.body);
  if (!body.ok) return sendProblem(res, body.code, {}, { errors: body.errors });
  const userId = req.session.user!.id;
  const result = setPersonalListening(userId, body.value.action);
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

// 최근 들은 기록. before: 이 시작 시각보다 이전의 것(더 보기)
myListeningRouter.get("/recent", requireAuth, (req, res) => {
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
  const rows = listeningPersonal.recentPersonal(req.session.user!.id, { limit: PAGE + 1, before: beforeOf(req.query.before) });
  const plays = rows.slice(0, PAGE);
  res.json({ plays: plays.map(rowOf), more: rows.length > PAGE, next: plays.at(-1)?.startedAt ?? null } satisfies MyPlays);
});

// 내 통계. period: 기간(없으면 최근 4주), guild: 그 서버에서 들은 것만
myListeningRouter.get("/stats", requireAuth, async (req, res) => {
  const period = periodOf(req.query.period);
  const guild = req.query.guild;
  if (!period || (guild !== undefined && (typeof guild !== "string" || !/^\d{1,20}$/.test(guild)))) return sendProblem(res, "bad-request");
  const r = await userStats(req.session.user!.id, period, guild ?? null);
  if (!r.ok) return sendProblem(res, r.code);
  const names = req.app.locals.bot.client.guilds.cache;
  res.json({ period: r.period, timeZone: r.timeZone, from: r.from, recording: r.recording, stats: r.stats, guilds: r.guilds.map((id) => ({ id, name: names.get(id)?.name ?? null })) } satisfies MyStats);
});

// 내 리캡. period: 리캡 기간(없으면 가장 최근에 끝난 월), guild: 그 서버에서 들은 것만
myListeningRouter.get("/recap", requireAuth, async (req, res) => {
  const period = recapPeriodOf(req.query.period);
  const guild = req.query.guild;
  if (!period || (guild !== undefined && (typeof guild !== "string" || !/^\d{1,20}$/.test(guild)))) return sendProblem(res, "bad-request");
  const r = await userRecap(req.session.user!.id, period === "latest" ? null : period, guild ?? null);
  if (!r.ok) return sendProblem(res, r.code);
  const names = req.app.locals.bot.client.guilds.cache;
  res.json({ period: recapKey(r.period), timeZone: r.timeZone, from: r.from, to: r.to, ongoing: r.ongoing, recording: r.recording, recap: r.recap, excluded: excludedOf(userSettings.recapExcludedOf(req.session.user!.id)), canExclude: r.recording, clips: clipTokens(req.session.user!.id, r.recap), available: r.available, guilds: r.guilds.map((id) => ({ id, name: names.get(id)?.name ?? null })) } satisfies MyRecap);
});

// 지금 알릴 새 내 리캡(물을 때 계산하고 잠시 기억한다)
myListeningRouter.get("/recap/announce", requireAuth, async (req, res) => {
  res.json((await myAnnounceReply(req.session.user!.id)) satisfies RecapAnnounceReply);
});

// 내 리캡 카드(JPEG, 공유용). 리캡과 같은 기간, 같은 서버 거르기
myListeningRouter.get("/recap/card", requireAuth, cardLimiter, async (req, res) => {
  const period = recapPeriodOf(req.query.period);
  const guild = req.query.guild;
  const style = cardStyleOf(req.query.style);
  if (!period || !style || (guild !== undefined && (typeof guild !== "string" || !/^\d{1,20}$/.test(guild)))) return sendProblem(res, "bad-request");
  const r = await userRecap(req.session.user!.id, period === "latest" ? null : period, guild ?? null);
  if (!r.ok) return sendProblem(res, r.code);
  const language = viewerLanguage({ userId: req.session.user!.id, acceptLanguage: req.get("accept-language") ?? null });
  await sendRecapCard(res, req.session.user!.id, { recap: r.recap, scope: "me", name: null, owner: null, ownerId: req.session.user!.id, period: r.period, ongoing: r.ongoing, language, style, brand: req.app.locals.bot.client.user?.username ?? null, brandArt: req.app.locals.bot.client.user?.displayAvatarURL({ extension: "png", size: 128, forceStatic: true }) ?? null });
});

// 리캡 이야기 모드의 곡 소리 구간. 리캡 응답이 준 그 사람의 표로만 받는다. 한 이야기에서 여러 곡을 잇달아 받아 일반 API 한도와 따로 센다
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

// 내 리캡에서 제외할 키 { add, remove }
myListeningRouter.put("/recap/excluded", requireAuth, (req, res) => {
  const body = parse(RecapExcludeBody, req.body ?? {});
  if (!body.ok) return sendProblem(res, body.code);
  const r = setMyRecapExcluded(req.session.user!.id, body.value);
  if (!r.ok) return sendProblem(res, r.code);
  res.json({ excluded: r.excluded } satisfies RecapExcludedReply);
});

export { myListeningRouter };
