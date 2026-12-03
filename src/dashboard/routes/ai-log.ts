// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// AI 리퀘스트 로그, 사용량 통계(/api/admin/ai/logs, /api/admin/ai/usage). 운영자만 쓴다. 형식은 contract/ai-log.
// 목록은 최근 것부터 페이지로 주고(before보다 작은 id), 원문은 펼칠 때 한 줄씩 준다. 새 기록은 SSE 연결로 온다(dashboard/ai-log-stream).
// 통계는 기간(7, 30, 90일, 전체) 안의 통계 행을 집계한다(rules/ai-usage). 로그를 삭제해도 통계는 남는다.

import express, { type Request } from "express";
import config from "../../config/index.ts";
import logger from "../../infra/log/logger.ts";
const log = logger.child({ category: "dashboard" });
import { requireOwner } from "../middleware/require-owner.ts";
import { signedIn } from "../middleware/require-auth.ts";
import { sendProblem } from "../problem.ts";
import { ranBy } from "../ran-by.ts";
import * as requests from "../../store/ai-requests.ts";
import * as aiLogStream from "../ai-log-stream.ts";
import * as sessionRequests from "../session-requests.ts";
import { dayKey, firstDay, usageReport } from "../../rules/ai-usage.ts";
import { AI_LOG_PAGE, AI_USAGE_PERIODS, isAiLogSource, type AiLogEntry, type AiLogPage, type AiLogQuery, type AiLogStorage, type AiUsagePeriod, type AiUsageReport } from "../contract/ai-log.ts";
import { L } from "../../infra/log/text.ts";

const aiLogRouter = express.Router();
// 운영자 전용이다. 경로마다 따로 달지 않고 여기서 한 번에 건다(라우터를 어디에 붙이든 보호된다)
aiLogRouter.use(requireOwner);

/** 한 번에 받는 줄의 상한 */
const PAGE_MAX = 200;

/** 서버 이름(디스코드 캐시). 모르면 id */
function guildNameOf(req: Request) {
  const { client } = req.app.locals.bot;
  return (id: string) => client.guilds.cache.get(id)?.name ?? id;
}
const withGuildName = (nameOf: (id: string) => string) => (entry: AiLogEntry) => (entry.guildId ? { ...entry, guildName: nameOf(entry.guildId) } : entry);

function storage(): AiLogStorage {
  return { ...requests.size(), maxBytes: config.aiLog.maxBytes, enabled: config.aiLog.enabled };
}

const sourcesOf = (raw: unknown) =>
  String(raw ?? "")
    .split(",")
    .filter(isAiLogSource);

function queryOf(req: Request): AiLogQuery {
  const result = String(req.query.result ?? "");
  return { sources: sourcesOf(req.query.sources), result: result === "ok" || result === "failed" ? result : "", q: String(req.query.q ?? "").slice(0, 200) };
}

/** 받은 숫자 문자열. 정수가 아니면 null */
function intOf(raw: unknown): number | null {
  const n = Number(raw);
  return raw !== undefined && Number.isInteger(n) ? n : null;
}

// 실시간 새 기록. 브라우저가 재연결할 때는 Last-Event-ID를, 화면이 다시 열 때는 ?after= 를 담는다(그 뒤의 줄부터 받는다)
aiLogRouter.get("/logs/stream", (req, res) => {
  const after = intOf(req.get("Last-Event-ID") ?? req.query.after) ?? 0;
  // 열자마자 놓친 줄을 보내므로 열기 바로 앞에서 세션을 본다. 연 뒤 세션에 묶는다(끝나면 끊긴다)
  if (!sessionRequests.admit(req)) return sendProblem(res, "login-required");
  if (!aiLogStream.addClient(res, signedIn(req).id, after)) return sendProblem(res, "too-many-streams");
  sessionRequests.track(req, res, L.dashboard.aiLogStream(), () => aiLogStream.drop(res));
});

aiLogRouter.get("/logs", (req, res) => {
  const limit = Math.min(Math.max(intOf(req.query.limit) ?? AI_LOG_PAGE, 1), PAGE_MAX);
  const before = intOf(req.query.before) ?? undefined;
  const page = requests.list(queryOf(req), { before, limit });
  res.json({ ...page, entries: page.entries.map(withGuildName(guildNameOf(req))), storage: storage() } satisfies AiLogPage);
});

aiLogRouter.get("/logs/:id", (req, res) => {
  const one = requests.one(Number(req.params.id));
  if (!one) return sendProblem(res, "ai-log-not-found");
  res.json(withGuildName(guildNameOf(req))(one));
});

aiLogRouter.delete("/logs", (req, res) => {
  const { count } = requests.size();
  requests.clearRequests();
  log.warn({ sub: "admin" }, L.dashboard.aiLogCleared({ count, by: ranBy(req) }));
  res.json({ success: true });
});

aiLogRouter.get("/usage", (req, res) => {
  const asked = Number(req.query.period ?? 30);
  const period: AiUsagePeriod = (AI_USAGE_PERIODS as readonly number[]).includes(asked) ? (asked as AiUsagePeriod) : 30;
  const today = dayKey(Date.now());
  const from = firstDay(period, today, requests.earliestDay());
  const rows = requests.usageSince(from, sourcesOf(req.query.sources));
  res.json(usageReport(rows, { period, from, today, guildName: guildNameOf(req) }) satisfies AiUsageReport);
});

aiLogRouter.delete("/usage", (req, res) => {
  requests.clearUsage();
  log.warn({ sub: "admin" }, L.dashboard.aiUsageCleared({ by: ranBy(req) }));
  res.json({ success: true });
});

export { aiLogRouter, withGuildName };
