// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { NextFunction, Request, Response } from "express";
import { sendProblem } from "../problem.ts";

// 탭이 알고 있는 사용자(화면이 보내는 X-Dashboard-User 헤더, 헤더를 못 담는 스트림은 uid 쿼리)와 세션의 사용자가 다르면 409 account-changed로 응답한다.
// 쿠키는 브라우저의 탭이 함께 쓰므로, 다른 탭에서 다른 계정으로 로그인하면 옛 계정 화면이 남은 탭의 요청이 새 계정으로 간다.
// 접근 통제가 아니라 의도치 않은 계정 전환 요청을 막는 것이다: 사용자 정보를 담지 않은 요청(주소로 여는 다운로드)은 검사하지 않는다. CSRF 검사보다 앞에 둔다
//   검사 제외 경로: /api/me(현재 계정을 조회하는 요청), /auth/logout(이 브라우저의 로그아웃은 어느 탭에서 눌러도 현재 세션을 끝낸다)

const UNCHECKED = new Set(["/api/me", "/auth/logout"]);
/** 헤더를 담지 못하는 스트림(EventSource). 이 경로에서만 uid 쿼리를 본다 */
const STREAMS = new Set(["/api/guilds/events", "/api/admin/logs/stream", "/api/admin/ai/logs/stream"]);

function requireSameAccount(req: Request, res: Response, next: NextFunction) {
  if (UNCHECKED.has(req.path)) return next();
  const header = req.get("x-dashboard-user");
  const expected = header ?? (STREAMS.has(req.path) && typeof req.query.uid === "string" ? req.query.uid : undefined);
  const user = req.session?.user;
  if (expected && user && expected !== user.id) return sendProblem(res, "account-changed");
  next();
}

export { requireSameAccount };
