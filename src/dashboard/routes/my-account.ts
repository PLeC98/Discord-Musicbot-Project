// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /api/me/account 아래. 지금 로그인한 사용자의 개인 데이터 받기와 계정 삭제(디스코드 /privacy와 같은 유스케이스).
// 둘 다 최근 로그인이어야 한다(훔친 로그인 쿠키로 데이터를 빼가거나 계정을 지우지 못하게)

import crypto from "node:crypto";
import express from "express";
import logger from "../../infra/log/logger.ts";
const log = logger.child({ category: "user" });
import { requireRecentLogin } from "../middleware/recent-login.ts";
import { signedIn } from "../middleware/require-auth.ts";
import { sendProblem } from "../problem.ts";
import { clearSessionCookie } from "../cookies.ts";
import { release } from "../session-requests.ts";
import { tokenStoreOf } from "../session-store.ts";
import { openRecord } from "../login-devices.ts";
import { sinkOf, writeZip } from "../../infra/zip.ts";
import { exportAccount, exportWait, forgetExport, type ExportDevice } from "../../usecases/account-export.ts";
import { eraseAccount } from "../../usecases/account-erase.ts";
import { viewerLanguage } from "../../ui/language.ts";
import { textFor } from "../../ui/text/index.ts";
import { codeOf, messageOf } from "../../rules/error-kind.ts";
import type { AccountErased, AccountExport } from "../contract/identity.ts";
import type { Request, Response } from "express";
import { L } from "../../infra/log/text.ts";

const TICKET_MS = 60_000;
const TICKET = /^[0-9a-f]{32}$/;
const CLIENT_CLOSED = new Set<unknown>(["ERR_STREAM_PREMATURE_CLOSE", "EPIPE", "ECONNRESET"]);
const EXPORT_NAME = "my-data.zip";

// 대시보드 로그인 기기 기록(세션마다 암호화해 둔 것). 복호화하지 못한 기기는 로그인 시각만
function devicesOf(req: Request, userId: string): ExportDevice[] {
  const store = tokenStoreOf(req);
  if (!store) return [];
  return store.sessionsOf(userId).map(({ sid, session, device }) => {
    const record = openRecord(sid, device);
    return record ? { signedInAt: record.signedInAt, seenAt: record.seenAt, browser: record.ua, ip: record.ip } : { signedInAt: session.loginAt ?? null, seenAt: null, browser: null, ip: null };
  });
}

// 받기가 끝나지 못했다. 받던 쪽이 끊었으면 간격에 포함하고, 봇 쪽 실패면 되돌린다.
// 묶음을 만들기 전에 실패했으면 오류로 답하고, 보내던 중이면 응답을 끊는다
function failed(res: Response, userId: string, error: unknown) {
  if (res.destroyed || CLIENT_CLOSED.has(codeOf(error))) {
    log.debug(L.user.accountExportAborted({ error: messageOf(error) }));
    res.destroy();
    return;
  }
  forgetExport(userId, "dashboard");
  log.error(L.user.accountExportFailed({ error: messageOf(error) }));
  if (!res.headersSent) return void sendProblem(res, codeOf(error) === "STATS_BUSY" ? "stats-busy" : "unknown-error");
  res.destroy();
}

function createMyAccountRouter() {
  const router = express.Router();
  /** 일회용 다운로드 티켓: 티켓 → 발급한 사용자, 발급한 세션, 만료 시각 */
  const tickets = new Map<string, { userId: string; sid: string; until: number }>();

  // 한 번 쓰는 다운로드 주소를 준다. 받을 수 없으면 여기서 거절한다(다운로드 주소는 브라우저가 바로 열어 화면이 알릴 수 없다)
  router.post("/export", requireRecentLogin, (req, res) => {
    const userId = signedIn(req).id;
    const now = Date.now();
    const wait = exportWait(userId, "dashboard", now);
    if (wait) {
      res.set("Retry-After", String(Math.ceil(wait / 1000)));
      return sendProblem(res, "export-too-soon", { minutes: Math.ceil(wait / 60_000) });
    }
    for (const [key, one] of tickets) if (one.until < now) tickets.delete(key);
    const ticket = crypto.randomBytes(16).toString("hex");
    tickets.set(ticket, { userId, sid: req.sessionID, until: now + TICKET_MS });
    res.json({ url: `${req.baseUrl}/export/${ticket}` } satisfies AccountExport);
  });

  // 다운로드(티켓은 한 번만, 발급한 세션만). 간격은 실제로 받기 시작할 때 센다(쓰지 않은 티켓은 세지 않는다).
  // 실패는 failed가 다룬다(묶음을 만들다 실패한 것은 유스케이스도 되돌린다)
  router.get("/export/:ticket", async (req, res) => {
    const found = TICKET.test(req.params.ticket) ? tickets.get(req.params.ticket) : undefined;
    const ticket = found?.sid === req.sessionID && found.userId === req.session?.user?.id ? found : undefined;
    if (ticket) tickets.delete(req.params.ticket);
    const now = Date.now();
    // 없거나 지난 티켓: 브라우저가 바로 연 주소라 화면 안내 없이 404
    if (!ticket || ticket.until < now || exportWait(ticket.userId, "dashboard", now)) return sendProblem(res, "route-not-found");
    try {
      const T = textFor(viewerLanguage({ userId: ticket.userId, acceptLanguage: req.get("accept-language") }));
      const entries = await exportAccount(ticket.userId, { via: "dashboard", readme: (generatedAt, dashboard) => T.privacy.account().readme({ generatedAt, dashboard }), devices: devicesOf(req, ticket.userId) });
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="${EXPORT_NAME}"`);
      // 받은 사용자만 보는 파일이다(같은 기기에서 다음에 로그인한 사용자에게 남지 않게)
      res.setHeader("Cache-Control", "no-store");
      await writeZip(entries, sinkOf(res));
      res.end();
    } catch (error) {
      failed(res, ticket.userId, error);
    }
  });

  // 계정 삭제. 이 기기를 포함한 모든 로그인 세션이 끝나므로 로그아웃과 같게 이 브라우저의 쿠키를 지우고 이 요청을 세션에서 뗀다
  router.post("/erase", requireRecentLogin, async (req, res) => {
    const userId = signedIn(req).id;
    const { bot } = req.app.locals;
    // 세션 끝 알림이 이 요청을 멈추지 않게 먼저 뗀다
    release(req);
    const result = await eraseAccount(userId, "dashboard", { players: () => bot.players.values(), endSessions: () => bot.accounts?.endSessions ?? null });
    if (!result.ok) return sendProblem(res, result.code);
    // 이 경로가 메모리에 둔 해당 사용자의 id(티켓)도 지운다. 받기 간격은 유스케이스가 지운다
    for (const [key, one] of tickets) if (one.userId === userId) tickets.delete(key);
    clearSessionCookie(req, res);
    // 지운 세션을 응답 끝에 다시 저장하지 않게 요청에서 세션을 뗀다
    (req as { session: unknown }).session = null;
    res.json({ at: result.at, counts: result.counts } satisfies AccountErased);
  });

  return router;
}

export { createMyAccountRouter };
