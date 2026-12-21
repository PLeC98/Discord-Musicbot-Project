// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// DB 스냅샷(운영자 패널 백업 탭). /api/admin/snapshots
// 복원은 고른 DB를 예약하기만 한다. 교체는 다음 기동(화면이 곧바로 다시 시작한다. 실행기 없이 켰으면 다음에 켤 때)

import express from "express";
import logger from "../../infra/log/logger.ts";
const log = logger.child({ category: "dashboard" });
import { requireOwner } from "../middleware/require-owner.ts";
import { requireRecentLogin } from "../middleware/recent-login.ts";
import { sendProblem } from "../problem.ts";
import { ranBy } from "../ran-by.ts";
import { codeOf, errorProblem, messageOf } from "../../rules/error-kind.ts";
import * as snapshots from "../../store/snapshots.ts";
import { signedIn } from "../middleware/require-auth.ts";
import { isAppOwner } from "../../usecases/app-owners.ts";
import { SNAPSHOT_DBS, type SnapshotDb, type SnapshotsView } from "../../rules/snapshots.ts";
import { L } from "../../infra/log/text.ts";

const snapshotsRouter = express.Router();
snapshotsRouter.use(requireOwner);

const view = (): SnapshotsView => ({ rows: snapshots.sets(), staged: snapshots.staged(), checks: snapshots.checks(), broken: snapshots.brokenCopies() });

snapshotsRouter.get("/", (_req, res) => res.json(view()));

// 받은 DB 목록. 스냅샷에 담는 DB가 아니거나 중복되면 null
function dbsOf(value: unknown): SnapshotDb[] | null {
  if (!Array.isArray(value) || !value.length) return null;
  const dbs = SNAPSHOT_DBS.filter((db) => value.includes(db));
  return dbs.length === value.length ? dbs : null;
}

// 지금 데이터를 통째 바꾸는 일이라 최근 로그인만
snapshotsRouter.post("/restore", requireRecentLogin, async (req, res) => {
  const key: unknown = req.body?.key;
  const dbs = dbsOf(req.body?.dbs);
  if (typeof key !== "string" || !key || !dbs) return sendProblem(res, "nothing-to-save");
  try {
    // 앱 소유자가 아니면 봇 운영자 범위는 현재 값을 그대로 둔다(store/snapshots)
    await snapshots.stage(key, dbs, { keepScope: !isAppOwner(signedIn(req).id) });
  } catch (error) {
    if (codeOf(error) === "SNAPSHOT_NOT_FOUND") return sendProblem(res, "snapshot-not-found");
    if (codeOf(error) === "SNAPSHOT_MISMATCH") return sendProblem(res, "snapshot-mismatch", {}, { errors: [{ code: "snapshot-mismatch", rule: errorProblem(error) }] });
    if (codeOf(error) === "SNAPSHOT_DAMAGED") return sendProblem(res, "snapshot-damaged", {}, { errors: [{ code: "snapshot-damaged", rule: errorProblem(error) }] });
    if (codeOf(error) === "SNAPSHOT_ERASING") return sendProblem(res, "snapshot-erasing", {}, { errors: [{ code: "snapshot-erasing", rule: errorProblem(error) }] });
    log.error({ sub: "admin" }, L.dashboard.restoreScheduleFailed({ error: messageOf(error) }));
    // 실패 상세는 규칙 문제로 보낸다(화면이 보는 사람의 언어로 변환한다. 바깥 글이면 그 글 그대로)
    return sendProblem(res, "config-save-failed", {}, { errors: [{ code: "config-save-failed", rule: errorProblem(error) }] });
  }
  log.warn({ sub: "admin" }, L.dashboard.restoreScheduled({ name: key, dbs: dbs.join(", "), by: ranBy(req) }));
  res.json(view());
});

snapshotsRouter.delete("/restore", (req, res) => {
  const was = snapshots.staged();
  snapshots.unstage();
  if (was) log.warn({ sub: "admin" }, L.dashboard.restoreCancelled({ was: `${was.key} (${was.dbs.join(", ")})`, by: ranBy(req) }));
  res.json(view());
});

export { snapshotsRouter };
