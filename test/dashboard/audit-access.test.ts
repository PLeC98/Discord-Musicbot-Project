// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/audit-access.ts: 운영자 전용 요청의 감사 기록. 바꾸는 요청은 결과 코드와 대상까지 한 번(게이트가 겹쳐 돌아도), 읽기는 남의 데이터가 보이는 경로만 열 때, 상태 조회는 남기지 않는다

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.OWNER_ID = "owner";

import { test, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";

const { listenForFetch, baseUrl } = await import("../helpers/listen.ts");
const { fake } = await import("../helpers/fake.ts");
const audit = await import("../../src/infra/log/audit.ts");
const { requireOwner } = await import("../../src/dashboard/middleware/require-owner.ts");
const { auditSubjects } = await import("../../src/dashboard/audit-access.ts");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "audit-access-"));
audit.startAudit({ dir, days: 365 });
const app = express();
app.use((req, _res, next) => {
  req.session = fake<typeof req.session>({ user: { id: "owner", username: "운영자" }, loginAt: Date.now() });
  next();
});
// 앱과 라우터가 게이트를 두 번 지나는 실제 구성과 같게 맞춘다
app.use("/api/admin", requireOwner);
const router = express.Router();
router.use(requireOwner);
router.get("/status", (_req, res) => res.json({ ok: true }));
router.get("/logs/files", (_req, res) => res.json({ files: [] }));
router.post("/reset", (_req, res) => {
  auditSubjects(res, ["reset:user-data", "users:2"]);
  res.json({ ok: true });
});
app.use("/api/admin", router);
const server = await listenForFetch(app);
const base = `${baseUrl(server)}/api/admin`;
after(() => {
  server.close();
  audit.stopAudit();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

const lines = () =>
  fs
    .readdirSync(dir)
    .flatMap((name) => fs.readFileSync(path.join(dir, name), "utf8").trim().split("\n"))
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { action: string; result: string; subjects?: string[]; actor: { id: string } });

test("상태 조회는 남기지 않고, 로그 보기는 열 때, 바꾸는 요청은 결과와 대상까지 한 번", async () => {
  await fetch(`${base}/status`);
  await fetch(`${base}/logs/files?name=bot.log`);
  await fetch(`${base}/reset`, { method: "POST" });
  // 응답이 끝난 뒤 남는다
  await new Promise((done) => setTimeout(done, 20));
  const got = lines();
  assert.deepEqual(
    got.map((one) => [one.action, one.result]),
    [
      ["GET /api/admin/logs/files", "open"],
      ["POST /api/admin/reset", "200"],
    ],
  );
  assert.deepEqual(got[0].subjects, ["bot.log"]);
  assert.deepEqual(got[1].subjects, ["reset:user-data", "users:2"]);
  assert.equal(got[1].actor.id, "owner");
});
