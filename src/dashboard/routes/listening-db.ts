// 청취 기록 표(운영자 패널 DB 브라우저의 "청취 기록"). /api/admin/listening-db. 모양은 contract/listening-db, 처리는 dashboard/listening-db.
// 읽기는 조회 워커에 맡기고, 쓰기는 수정 표에 쌓은 뒤 고친 항목을 다시 판정하게 한다

import express, { type Request, type Response } from "express";
import logger from "../../infra/log/logger.ts";
const log = logger.child({ category: "dashboard" });
import { L } from "../../infra/log/text.ts";
import { errorProblem, messageOf } from "../../rules/error-kind.ts";
import { requireOwner } from "../middleware/require-owner.ts";
import { sendProblem } from "../problem.ts";
import { ranBy } from "../ran-by.ts";
import { parse, ListeningWriteBody } from "../request-schemas.ts";
import * as listeningGrid from "../listening-db.ts";
import type { ListeningOp, ListeningPage, ListeningWritten } from "../contract/listening-db.ts";
import { assertSignedIn, sessionEnded } from "../session-requests.ts";

const listeningDbRouter = express.Router();
listeningDbRouter.use(requireOwner);

const refuse = (res: Response, { code, params, errors }: listeningGrid.Refusal) => sendProblem(res, code, params, errors ? { errors } : undefined);
// URL 쿼리 그대로(같은 키가 여럿인지를 보려고 express가 읽은 req.query를 쓰지 않는다)
const searchOf = (req: Request) => new URL(req.originalUrl, "http://localhost").searchParams;

listeningDbRouter.get("/", async (req, res) => {
  const query = listeningGrid.queryOf(searchOf(req));
  if (!query.ok) return refuse(res, query);
  const read = await listeningGrid.read(query.query);
  if (!read.ok) return refuse(res, read);
  res.json(read.page satisfies ListeningPage);
});

listeningDbRouter.post("/", (req, res) => {
  const body = parse(ListeningWriteBody, req.body ?? {});
  if (!body.ok) return sendProblem(res, body.code, {}, { errors: body.errors });
  try {
    assertSignedIn(req);
  } catch (error) {
    if (sessionEnded(res, error)) return;
    throw error;
  }
  let written;
  try {
    written = listeningGrid.write(body.value.ops as ListeningOp[], ranBy(req));
  } catch (error) {
    log.error({ sub: "admin" }, L.dashboard.listeningEditsSaveFailed({ error: messageOf(error) }));
    return sendProblem(res, "listening-write-failed", {}, { errors: [{ code: "listening-write-failed", rule: errorProblem(error) }] });
  }
  if (!written.ok) return refuse(res, written);
  res.json(written.written satisfies ListeningWritten);
});

export { listeningDbRouter };
