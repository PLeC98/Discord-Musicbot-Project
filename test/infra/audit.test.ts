// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/infra/log/audit.ts: 운영자 감사 기록. 날짜 파일에 덧붙이고(오프셋을 단 시각), 파기 기록은 달 파일, 감사는 365일 아래로 줄일 수 없고 파기 기록은 24개월 남긴다. 목록 밖의 이름은 열지 않는다

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as audit from "../../src/infra/log/audit.ts";
import sink, { type LogRecord } from "../../src/infra/log/sink.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "audit-"));
after(() => {
  audit.stopAudit();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});
let made = 0;
let dir = "";
let at = new Date(2026, 11, 3, 4, 29, 1, 123).getTime();
beforeEach(() => {
  dir = path.join(root, `d${made++}`);
  at = new Date(2026, 11, 3, 4, 29, 1, 123).getTime();
  audit.startAudit({ dir, days: 365, now: () => at });
});

const linesOf = (name: string) =>
  fs
    .readFileSync(path.join(dir, name), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);

test("감사 줄은 로컬 날짜 파일에 덧붙이고 시각에 오프셋을 단다", () => {
  audit.record({ actor: { id: "1", name: "운영자" }, ip: "127.0.0.1", via: "dashboard", action: "POST /api/admin/reset", subjects: ["reset:user-data", "users:3"], result: "200" });
  audit.record({ actor: { id: "1", name: "운영자" }, ip: "127.0.0.1", via: "dashboard", action: "GET /api/admin/logs/files", result: "open" });
  const lines = linesOf("audit-2026-12-03.ndjson");
  assert.equal(lines.length, 2);
  assert.match(String(lines[0].at), /^2026-12-03T04:29:01\.123[+-]\d{2}:\d{2}$/);
  assert.deepEqual(lines[0].subjects, ["reset:user-data", "users:3"]);
});

test("파기 기록은 월별 파일에 따로, 적은 날과 요청한 날은 날짜만", () => {
  audit.recordErasure({ via: "discord", requestedAt: at - 60_000, counts: { personalPlays: 4 }, result: "done" });
  assert.deepEqual(fs.readdirSync(dir), ["erasures-2026-12.ndjson"]);
  const [line] = linesOf("erasures-2026-12.ndjson");
  assert.deepEqual([line.at, line.requestedOn, "requestedAt" in line], ["2026-12-03", "2026-12-03", false]);
});

test("정리: 감사는 365일, 파기 기록은 24개월이 지난 파일만 지운다. 365 아래로 정해도 365", () => {
  audit.startAudit({ dir, days: 30, now: () => at });
  fs.mkdirSync(dir, { recursive: true });
  for (const name of ["audit-2025-12-02.ndjson", "audit-2025-12-03.ndjson", "audit-2026-11-01.ndjson", "erasures-2024-11.ndjson", "erasures-2024-12.ndjson", "notes.txt"]) fs.writeFileSync(path.join(dir, name), "{}\n");
  audit.prune();
  assert.deepEqual(fs.readdirSync(dir).sort(), ["audit-2025-12-03.ndjson", "audit-2026-11-01.ndjson", "erasures-2024-12.ndjson", "notes.txt"]);
});

test("목록은 새것부터, 목록 밖의 이름은 열지 않는다", () => {
  audit.record({ actor: { id: "1", name: null }, ip: null, via: "dashboard", action: "GET /api/admin/audit/files", result: "open" });
  at = new Date(2026, 11, 4, 1, 0, 0).getTime();
  audit.record({ actor: { id: "1", name: null }, ip: null, via: "dashboard", action: "GET /api/admin/audit/files", result: "open" });
  assert.deepEqual(
    audit.files().map((one) => one.name),
    ["audit-2026-12-04.ndjson", "audit-2026-12-03.ndjson"],
  );
  assert.equal(audit.fileOf("../users.db"), null);
  assert.equal(audit.fileOf("../audit-2026-12-03.ndjson"), null);
  assert.equal(audit.fileOf("audit-2026-12-05.ndjson"), null, "형식은 맞아도 폴더에 없으면 열지 않는다");
  assert.equal(audit.fileOf("audit-2026-12-03.ndjson"), path.join(dir, "audit-2026-12-03.ndjson"));
});

test("보관 기간이 지난 기록을 지우지 못하면 같은 원인은 한 번만 남기고, 지우게 되면 풀렸다고 남긴다", () => {
  const records: LogRecord[] = [];
  const listen = (r: LogRecord) => void records.push(r);
  sink.destinations.push(listen);
  // 폴더라서 파일로 지울 수 없다
  const stuck = path.join(dir, "audit-2020-01-01.ndjson");
  fs.mkdirSync(stuck, { recursive: true });
  try {
    audit.prune();
    audit.prune();
    fs.rmdirSync(stuck);
    audit.prune();
  } finally {
    sink.destinations.splice(sink.destinations.indexOf(listen), 1);
  }
  assert.deepEqual(
    records.map((r) => r.event),
    ["failure.started", "failure.recovered"],
  );
  assert.equal(records[0].level, 40);
});
