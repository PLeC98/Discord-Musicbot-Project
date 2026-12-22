// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 초기화(운영자 패널 백업, 초기화 탭의 초기화 카드). /api/admin/reset. 모양은 contract/reset, 처리는 dashboard/reset.
// 여러 항목을 되돌릴 수 없이 한꺼번에 삭제하므로 삭제하는 요청(초기화, 예약 취소)은 최근 로그인을 본다. 양을 읽는 것은 보지 않는다(탭을 열면 읽는다). 봇 전체 초기화는 봇 이름을 그대로 입력해야 받는다.

import { auditSubjects } from "../audit-access.ts";
import express, { type Request } from "express";
import logger from "../../infra/log/logger.ts";
const log = logger.child({ category: "dashboard" });
import { requireOwner } from "../middleware/require-owner.ts";
import { requireRecentLogin } from "../middleware/recent-login.ts";
import { sendProblem } from "../problem.ts";
import { afterResponse } from "../after-response.ts";
import { ranBy } from "../ran-by.ts";
import { parse, ResetBody } from "../request-schemas.ts";
import { errorProblem, messageOf } from "../../rules/error-kind.ts";
import * as reset from "../reset.ts";
import * as fullReset from "../../store/full-reset.ts";
import type { ResetDone, ResetOverview } from "../contract/reset.ts";
import { assertSignedIn, sessionEnded } from "../session-requests.ts";
import { L } from "../../infra/log/text.ts";

const resetRouter = express.Router();
resetRouter.use(requireOwner);

// 대시보드가 표시하는 봇 이름(identity의 /api/bot과 같다). 준비 전이면 빈 문자열(봇 전체 초기화를 받지 않는다)
const botNameOf = (req: Request) => (req.app.locals.bot.client.user?.username as string | undefined) ?? "";
const launcherOf = (req: Request) => Boolean(req.app.locals.restart);
const overviewOf = (req: Request): ResetOverview => reset.overview(botNameOf(req), launcherOf(req));

resetRouter.get("/", (req, res) => res.json(overviewOf(req)));

// 기다리지 않고 바로 끝나는 줄: 사용자 데이터, 청취 기록, 디스플레이
type DataKind = "user-data" | "listening" | "display";
const DATA_KINDS: ReadonlySet<string> = new Set<DataKind>(["user-data", "listening", "display"]);
const isDataKind = (kind: string): kind is DataKind => DATA_KINDS.has(kind);
function resetData(kind: DataKind, by: string, req: Request): ResetDone {
  if (kind === "user-data") return { kind, ...reset.resetUserData(by) };
  if (kind === "listening") return { kind, ...reset.resetListening(by, req.app.locals.bot.players) };
  return { kind, ...reset.resetDisplay(by) };
}

resetRouter.post("/", requireRecentLogin, async (req, res) => {
  const body = parse(ResetBody, req.body ?? {});
  if (!body.ok) return sendProblem(res, body.code, {}, { errors: body.errors });
  const request = body.value;
  const by = ranBy(req);
  if (request.kind === "all") {
    const name = botNameOf(req);
    if (!name || request.confirmName !== name) return sendProblem(res, "reset-name-mismatch");
    if (fullReset.requested()) return sendProblem(res, "reset-already-staged");
  }
  let done: ResetDone;
  // 기다리는 사이(스냅샷, 정리 잠금) 세션이 끝났으면 바꾸지 않는다
  const go = () => assertSignedIn(req);
  try {
    if (request.kind === "audio-cache") {
      const result = await reset.resetAudioCache([...new Set(request.parts)], by, go);
      done = { kind: "audio-cache", removedFiles: result.removed, freedBytes: result.freedBytes, keptFiles: result.kept, cleared: result.cleared };
    } else if (request.kind === "bot-settings") done = { kind: "bot-settings", ...(await reset.resetBotSettings(by, go)) };
    else if (request.kind === "guild-settings") done = { kind: "guild-settings", ...(await reset.resetGuildSettings(by, go)) };
    else if (isDataKind(request.kind)) done = resetData(request.kind, by, req);
    else {
      const restart = req.app.locals.restart;
      done = { kind: "all", ...(await reset.stageFullReset(by, Boolean(restart), go)), restarting: Boolean(restart) };
      // 실행기로 켰으면 응답을 보낸 뒤 다시 시작한다(다음 기동이 삭제한다)
      if (restart) afterResponse(res, () => restart(by));
    }
  } catch (error) {
    if (sessionEnded(res, error)) return;
    log.error({ sub: "admin" }, L.dashboard.resetFailed({ kind: request.kind, error: messageOf(error) }));
    return sendProblem(res, "reset-failed", {}, { errors: [{ code: "reset-failed", rule: errorProblem(error) }] });
  }
  // 감사 기록에 무엇을 몇 개 지웠는지 더한다(audit-access)
  auditSubjects(res, [`reset:${done.kind}`, ...Object.entries(done).flatMap(([key, value]) => (typeof value === "number" ? [`${key}:${value}`] : []))]);
  res.json(done);
});

resetRouter.delete("/staged", requireRecentLogin, (req, res) => {
  if (!reset.cancelFullReset(ranBy(req))) return sendProblem(res, "reset-not-staged");
  res.json(overviewOf(req));
});

export { resetRouter };
