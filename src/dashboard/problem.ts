// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 대시보드 HTTP 오류 응답(RFC 9457 problem details)을 보낸다. 본문의 모양은 contract/problem이 만든다.
// GET /problems/<코드> 는 그 코드의 설명이다(RFC 9457: 열 수 있는 type은 사람이 읽을 설명을 준다)

import express, { type Request, type Response } from "express";
import type { RateLimitInfo } from "express-rate-limit";
import { PROBLEMS, isCode, type Code, type LooseProblem, type Params } from "../rules/problems.ts";
import { PROBLEM_PATH, problemBody, type Extra } from "./contract/problem.ts";
import { warnGate } from "./warn-gate.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "dashboard" });

// 권한 거절은 warn(코드와 경로마다 warnGate의 구간에 한 번), 그 밖의 거절은 debug. 경로는 라우트의 형식만 남긴다(사용자, 서버 id, 쿼리는 남기지 않는다)
const DENIED: ReadonlySet<Code> = new Set<Code>(["must-owner", "no-guild-access"]);
const denied = warnGate();
function logProblem(res: Response, code: Code, status: number) {
  // 테스트의 가짜 응답에는 req가 없다
  const req = (res as { req?: Request }).req;
  if (!req) return;
  const matched = (req.route as { path?: unknown } | undefined)?.path;
  const route = `${req.baseUrl ?? ""}${typeof matched === "string" ? matched : ""}`.replace(/\d{17,20}/g, ":id");
  const level = DENIED.has(code) && denied(`${code} ${route.toLowerCase()}`) === "warn" ? "warn" : "debug";
  log[level](L.dashboard.problemSent({ method: req.method, route, code, status }));
}

/** 문제로 응답한다. 상태는 목록의 것. 어디서 무엇으로 거절했는지 로그에 남긴다 */
function sendProblem(res: Response, code: Code, params?: Params, extra?: Extra) {
  const body = problemBody(code, params, extra);
  logProblem(res, code, body.status);
  return res.status(body.status).type("application/problem+json").json(body);
}

/** 거절 결과(코드와 값)로 응답한다. 값은 받는 쪽(화면)이 그 코드의 목록과 비교한다 */
function refuseWith(res: Response, { code, ...params }: LooseProblem, extra?: Extra) {
  return sendProblem(res, code, params, extra);
}

/** 요청 제한(express-rate-limit)에 걸렸다. 다시 보낼 수 있을 때까지의 초를 Retry-After에 담는다 */
function tooManyRequests(req: Request & { rateLimit?: RateLimitInfo }, res: Response) {
  // 걸린 요청은 응답 끝에 세션을 갱신, 저장하지 않는다(그 요청에서만 뗀다. 세션은 그대로다)
  (req as { session: unknown }).session = null;
  const reset = req.rateLimit?.resetTime;
  if (reset) res.set("Retry-After", String(Math.max(1, Math.ceil((reset.getTime() - Date.now()) / 1000))));
  return sendProblem(res, "too-many-requests");
}

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

/** GET /problems/:code 코드의 설명. 없는 코드는 route-not-found */
const problemsRouter = express.Router();
problemsRouter.get(`${PROBLEM_PATH}:code`, (req, res) => {
  const code = req.params.code;
  if (!isCode(code)) return sendProblem(res, "route-not-found");
  const spec = PROBLEMS[code];
  const params = "params" in spec ? spec.params : [];
  const rows = [`<dt>status</dt><dd>${spec.status}</dd>`, `<dt>title</dt><dd>${escapeHtml(spec.title)}</dd>`, ...(params.length ? [`<dt>params</dt><dd>${params.join(", ")}</dd>`] : [])];
  res.type("html").send(`<!doctype html><meta charset="utf-8"><title>${code}</title><h1>${code}</h1><dl>${rows.join("")}</dl>`);
});

export { sendProblem, refuseWith, tooManyRequests, problemsRouter };
