// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 감사 기록 보기(/api/admin/audit/files, /file/download). 운영자만 쓴다. 파일은 infra/log/audit 가 쓰고 이 경로는 목록과 내려받기만 한다(고치지 않는다).
// 파일 이름은 목록의 이름만 받는다(경로를 받지 않는다). 보는 것도 감사 기록에 남는다(audit-access)

import express from "express";
import * as audit from "../../infra/log/audit.ts";
import { requireOwner } from "../middleware/require-owner.ts";
import { sendProblem } from "../problem.ts";
import type { AuditFileList } from "../contract/log-files.ts";

const auditFilesRouter = express.Router();
auditFilesRouter.use(requireOwner);

auditFilesRouter.get("/files", (_req, res) => {
  res.json({ files: audit.files() } satisfies AuditFileList);
});

auditFilesRouter.get("/file/download", (req, res) => {
  const file = typeof req.query.name === "string" ? audit.fileOf(req.query.name) : null;
  if (!file) return sendProblem(res, "log-file-not-found");
  res.download(file);
});

export { auditFilesRouter };
