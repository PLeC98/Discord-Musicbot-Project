// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/routes/snapshots.ts: 백업 탭의 스냅샷 묶음 목록, 고른 DB의 복원 예약, 예약 취소

process.env.OWNER_ID = "owner";

import { test, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const { listenForFetch, baseUrl } = await import("../helpers/listen.ts");
const { fake } = await import("../helpers/fake.ts");
const { openTempStore } = await import("../helpers/temp-store.ts");
const snapshots = await import("../../src/store/snapshots.ts");
const { RECENT_LOGIN_MS } = await import("../../src/dashboard/middleware/recent-login.ts");
const { snapshotsRouter } = await import("../../src/dashboard/routes/snapshots.ts");

const store = openTempStore("snapshots-route-");
let loginAt = Date.now();
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.session = fake<typeof req.session>({ user: { id: "owner", username: "owner" }, loginAt });
  next();
});
app.use("/api/admin/snapshots", snapshotsRouter);
const server = await listenForFetch(app);
const base = `${baseUrl(server)}/api/admin/snapshots`;
after(() => {
  server.close();
  snapshots.unstage();
  store.close();
});

type View = { rows: { key: string; kind: string }[]; staged: { key: string; dbs: string[] } | null; code?: string };
// 설정 DB 사본 이름에서 묶음 이름
const keyOf = (name: string) => name.replace(/^settings-/, "").replace(/\.db$/, "");
const call = async (method: string, route: string, body?: unknown) => {
  const res = await fetch(base + route, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as View };
};

test("목록, 복원 예약, 예약 취소", async () => {
  const key = keyOf(await snapshots.take("daily", new Date(2026, 9, 10)));
  const listed = await call("GET", "/");
  assert.deepEqual([listed.status, listed.json.rows.map((one) => one.key), listed.json.staged], [200, [key], null]);

  const staged = await call("POST", "/restore", { key, dbs: ["settings", "listening"] });
  assert.deepEqual([staged.status, staged.json.staged], [200, { key, dbs: ["settings", "listening"] }]);
  const removed = await call("DELETE", "/restore");
  assert.deepEqual([removed.status, removed.json.staged], [200, null]);
});

test("없는 스냅샷은 404, 이름이나 DB가 없거나 모르는 DB면 400", async () => {
  const missing = await call("POST", "/restore", { key: "daily-1999-01-01", dbs: ["settings"] });
  assert.deepEqual([missing.status, missing.json.code], [404, "snapshot-not-found"]);
  assert.equal((await call("POST", "/restore", {})).status, 400);
  assert.equal((await call("POST", "/restore", { key: "daily-1999-01-01", dbs: [] })).status, 400);
  assert.equal((await call("POST", "/restore", { key: "daily-1999-01-01", dbs: ["state"] })).status, 400);
});

test("복원을 예약하는 것은 최근 로그인만", async () => {
  const key = keyOf(await snapshots.take("daily", new Date(2026, 9, 9)));
  loginAt = Date.now() - RECENT_LOGIN_MS - 1;
  try {
    const res = await call("POST", "/restore", { key, dbs: ["settings"] });
    assert.deepEqual([res.status, res.json.code], [403, "reauth-required"]);
    assert.equal(snapshots.staged(), null);
  } finally {
    loginAt = Date.now();
  }
});

test("예약하다 실패하면 원인을 규칙 문제로 보낸다(화면이 보는 사람의 언어로 변환한다)", async () => {
  const key = keyOf(await snapshots.take("daily", new Date(2026, 9, 8)));
  // 임시 파일 자리를 폴더로 막아 복사가 실패하게 한다
  const blocked = path.join(store.dir, "settings.restore.db.tmp");
  fs.mkdirSync(blocked);
  try {
    const res = await fetch(`${base}/restore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, dbs: ["settings"] }) });
    const json = (await res.json()) as { code: string; detail?: string; errors: { code: string; rule: { code: string; params: { text: string } } }[] };
    assert.deepEqual([res.status, json.code, json.detail, json.errors.length, json.errors[0].code, json.errors[0].rule.code], [409, "config-save-failed", undefined, 1, "config-save-failed", "plain"]);
    assert.ok(json.errors[0].rule.params.text);
  } finally {
    fs.rmSync(blocked, { recursive: true, force: true });
  }
});

test("구조 버전이 다른 스냅샷은 snapshot-mismatch와 그 버전을 규칙 문제로 보낸다", async () => {
  const name = await snapshots.take("daily", new Date(2026, 9, 7));
  const db = new Database(path.join(store.dir, "backups", name));
  db.pragma("user_version = 99");
  db.close();
  const res = await fetch(`${base}/restore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: keyOf(name), dbs: ["settings"] }) });
  const json = (await res.json()) as { code: string; detail?: string; errors: { code: string; rule: { code: string; params: { version: number } } }[] };
  assert.deepEqual([res.status, json.code, json.detail, json.errors[0].code, json.errors[0].rule.code, json.errors[0].rule.params.version], [409, "snapshot-mismatch", undefined, "snapshot-mismatch", "snapshot-version", 99]);
  assert.equal(snapshots.staged(), null);
});
