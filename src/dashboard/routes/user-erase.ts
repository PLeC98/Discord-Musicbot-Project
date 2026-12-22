// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자의 대행 삭제(운영자 패널 백업 탭의 사용자 데이터 삭제 카드). /api/admin/users. 삭제는 본인 삭제와 같은 유스케이스(usecases/account-erase)로 한다.
// 사용자 id 는 URL 이 아니라 본문으로 받는다(감사 기록의 action 과 프록시 로그에 URL 이 남는다). 두 요청 모두 POST 라 감사 기록에 남고, 대상 id 를 함께 남긴다

import express, { type Request } from "express";
import { RESTJSONErrorCodes } from "discord.js";
import { auditSubjects } from "../audit-access.ts";
import { requireOwner } from "../middleware/require-owner.ts";
import { requireRecentLogin } from "../middleware/recent-login.ts";
import { signedIn } from "../middleware/require-auth.ts";
import { sendProblem } from "../problem.ts";
import { parse, UserEraseBody } from "../request-schemas.ts";
import { tokenStoreOf } from "../session-store.ts";
import { accountSummary, eraseAccount } from "../../usecases/account-erase.ts";
import { codeOf } from "../../rules/error-kind.ts";
import config from "../../config/index.ts";
import { TOMBSTONE_MS } from "../../store/account-erasures.ts";
import logger from "../../infra/log/logger.ts";
import { hasLogFiles } from "../../infra/log/file.ts";
import { L } from "../../infra/log/text.ts";
import { ACCOUNT_COPY_LIMIT_MS } from "../../store/snapshots.ts";
import { ERASURE_MONTHS } from "../../infra/log/audit.ts";
import type { AccountErased } from "../contract/identity.ts";
import type { UserEraseTarget } from "../contract/user-erase.ts";

const log = logger.child({ category: "dashboard" });
const DAY_MS = 24 * 60 * 60_000;
const userEraseRouter = express.Router();
userEraseRouter.use(requireOwner);

// 디스코드에서 그 사용자의 이름과 아바타를 받는다. 운영자가 아무 id 나 조회하니 캐시에 넣지 않는다.
// Unknown User 면 디스코드에 없는 계정(삭제된 계정이거나 잘못된 id)이고, 그 밖의 오류는 조회 실패다
async function lookupUser(req: Request, userId: string): Promise<Pick<UserEraseTarget, "name" | "avatar" | "lookup">> {
  try {
    const user = await req.app.locals.bot.client.users.fetch(userId, { force: true, cache: false });
    return { name: user.username, avatar: user.displayAvatarURL({ size: 64 }), lookup: "found" };
  } catch (error) {
    if (codeOf(error) === RESTJSONErrorCodes.UnknownUser) return { name: null, avatar: null, lookup: "missing" };
    // 대상 id 는 남기지 않는다(오류 메시지에도 들어갈 수 있어 코드와 상태만 남긴다)
    const status = (error as { status?: unknown }).status;
    log.warn(L.dashboard.userLookupFailed({ code: String(codeOf(error) ?? (error as Error).name), status: typeof status === "number" ? status : null }));
    return { name: null, avatar: null, lookup: "failed" };
  }
}

userEraseRouter.post("/lookup", async (req, res) => {
  const body = parse(UserEraseBody, req.body ?? {});
  if (!body.ok) return sendProblem(res, body.code);
  const { userId } = body.value;
  auditSubjects(res, [userId]);
  const sessions = tokenStoreOf(req)?.sessionsOf(userId).length ?? 0;
  const { fileEnabled, file, maxAgeDays, auditDays } = config.logging;
  const retention = { logFile: fileEnabled || hasLogFiles(file), logDays: maxAgeDays > 0 ? maxAgeDays : null, auditDays, copyDays: ACCOUNT_COPY_LIMIT_MS / DAY_MS, tombstoneDays: TOMBSTONE_MS / DAY_MS, erasureMonths: ERASURE_MONTHS };
  res.json({ userId, ...(await lookupUser(req, userId)), ...accountSummary(userId), sessions, retention } satisfies UserEraseTarget);
});

userEraseRouter.post("/erase", requireRecentLogin, async (req, res) => {
  const body = parse(UserEraseBody, req.body ?? {});
  if (!body.ok) return sendProblem(res, body.code);
  const { userId } = body.value;
  auditSubjects(res, [userId]);
  // 본인 삭제는 요청한 세션을 먼저 끝내고 쿠키를 지우는 별도 경로가 있다(설정 페이지)
  if (userId === signedIn(req).id) return sendProblem(res, "user-erase-self");
  const { bot } = req.app.locals;
  const result = await eraseAccount(userId, "operator", { players: () => bot.players.values(), endSessions: () => bot.accounts?.endSessions ?? null });
  if (!result.ok) return sendProblem(res, result.code);
  res.json({ at: result.at, counts: result.counts } satisfies AccountErased);
});

export { userEraseRouter };
