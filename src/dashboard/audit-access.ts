// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 전용 요청의 감사 기록(infra/log/audit). requireOwner 가 통과시킨 요청마다 한 번 남긴다(그 게이트는 /api/admin 과 라우터마다 겹쳐 실행된다).
// 바꾸는 요청은 모두 응답이 끝날 때 결과 코드와 함께 남긴다. 읽기는 다른 사용자의 데이터(사용자 이름, id, IP, 검색어)가 보이는 경로만 열 때 남긴다(실시간 로그는 몇 시간씩 열려 있다).
// 상태 조회처럼 자주 부르는 읽기는 남기지 않는다(1년 동안 기록이 끝없이 늘지 않게)

import type { Request, Response } from "express";
import * as audit from "../infra/log/audit.ts";

// 남의 데이터가 보이는 읽기: 로그 파일과 실시간 로그, 감사 기록
const VIEWS = ["/api/admin/logs", "/api/admin/audit"];
const READS = new Set(["GET", "HEAD", "OPTIONS"]);

/** 라우트가 감사 기록에 대상을 더할 때 쓴다(응답 전에 부른다) */
function auditSubjects(res: Response, subjects: string[]) {
  res.locals.auditSubjects = subjects;
}

/** requireOwner 가 통과시킨 요청을 남긴다. 세션에 사용자가 있어야 한다 */
function auditOperator(req: Request, res: Response) {
  if (res.locals.audited) return;
  res.locals.audited = true;
  const user = req.session.user;
  if (!user) return;
  const pathname = req.originalUrl.split("?")[0];
  const base = { actor: { id: user.id, name: user.username ?? null }, ip: req.ip ?? null, via: "dashboard" as const, action: `${req.method} ${pathname}` };
  if (READS.has(req.method)) {
    if (!VIEWS.some((view) => pathname === view || pathname.startsWith(`${view}/`))) return;
    const name = typeof req.query.name === "string" ? [req.query.name] : undefined;
    audit.record({ ...base, subjects: name, result: "open" });
    return;
  }
  res.on("finish", () => audit.record({ ...base, subjects: res.locals.auditSubjects as string[] | undefined, result: String(res.statusCode) }));
}

export { auditOperator, auditSubjects };
