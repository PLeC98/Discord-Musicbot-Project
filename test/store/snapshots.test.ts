// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/store/snapshots.ts: DB 스냅샷(설정, 사용자 데이터, 청취 기록 묶음). 하루 한 번, 불러오기, 복원, 초기화 전에 뜨고, 검사를 통과한 것만 남기고, 선택한 설정 스냅샷을 다음 기동에 교체한다

import fs from "node:fs";
import path from "node:path";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { openTempStore } from "../helpers/temp-store.ts";
import * as stores from "../../src/store/stores.ts";
import * as snapshots from "../../src/store/snapshots.ts";
import * as settingsDocs from "../../src/store/settings-docs.ts";
import { codeOf } from "../../src/rules/error-kind.ts";
import { Worker } from "node:worker_threads";
import { settingsSnapshots } from "../helpers/settings-snapshots.ts";
import { stamp } from "../../src/store/snapshot-files.ts";

const store = openTempStore("snapshots-");
const backups = path.join(store.dir, "backups");
const read = (name: string) => settingsDocs.read(name).data;
// 설정 DB 사본 이름에서 묶음 이름
const keyOf = (name: string) => name.replace(/^settings-/, "").replace(/\.db$/, "");

beforeEach(() => {
  fs.rmSync(backups, { recursive: true, force: true });
  snapshots.unstage();
  store.settings().exec("DELETE FROM documents");
});
after(() => {
  snapshots.stopDaily();
  store.close();
});

test("뜬 스냅샷은 그때의 settings.db 다(뒤에 바꾼 것은 들어가지 않는다)", async () => {
  settingsDocs.write("status", { messages: ["그때"] }, 0);
  const name = await snapshots.take("before-import", new Date(2026, 9, 11, 7, 30, 5));
  assert.equal(name, "settings-before-import-2026-10-11-073005.db");
  settingsDocs.write("status", { messages: ["지금"] }, 1);

  const db = new Database(path.join(backups, name), { readonly: true });
  try {
    assert.deepEqual(JSON.parse((db.prepare("SELECT data_json FROM documents WHERE name = 'status'").get() as { data_json: string }).data_json), { messages: ["그때"] });
  } finally {
    db.close();
  }
});

test("세 DB를 같은 이름의 묶음으로 뜨고, 사본은 소유자만 읽는 한 파일이다", async () => {
  await snapshots.take("before-reset", new Date(2026, 9, 11, 7, 30, 5));
  assert.deepEqual(fs.readdirSync(backups).sort(), ["listening-before-reset-2026-10-11-073005.db", "settings-before-reset-2026-10-11-073005.db", "users-before-reset-2026-10-11-073005.db"]);
  assert.deepEqual(
    settingsSnapshots().map((one) => one.name),
    ["settings-before-reset-2026-10-11-073005.db"],
    "목록(백업 탭)은 설정 DB 사본",
  );
  assert.deepEqual(
    snapshots.checks().map((one) => [one.db, one.ok]),
    [
      ["settings", true],
      ["users", true],
      ["listening", true],
    ],
  );
});

test("사본이 검사에 걸리면 묶음을 남기지 않고, 그 회차에는 옛 스냅샷을 정리하지 않는다", async () => {
  for (let day = 1; day <= 7; day++) await snapshots.take("daily", new Date(2026, 9, day));
  const before = fs.readdirSync(backups).sort();
  const broken = async (files: string[]) => files.map((file) => ({ file, ok: !file.includes("listening-"), detail: file.includes("listening-") ? "*** in database main ***" : null }));
  await assert.rejects(snapshots.take("daily", new Date(2026, 9, 8), { check: broken }), (error) => codeOf(error) === "SNAPSHOT_CHECK_FAILED");
  assert.deepEqual(fs.readdirSync(backups).sort(), before, "새 사본도 .part도 남지 않고, 7일치 옛 사본은 그대로");
  assert.deepEqual(snapshots.checks().find((one) => one.db === "listening")?.ok, false);
});

test("남은 공간이 세 DB 합의 두 배보다 적으면 뜨지 않는다", async () => {
  await assert.rejects(snapshots.take("before-import", new Date(2026, 9, 11), { freeBytes: () => 0 }), (error) => codeOf(error) === "SNAPSHOT_NO_SPACE");
  assert.equal(fs.existsSync(backups) ? fs.readdirSync(backups).length : 0, 0);
});

test("불러오기, 복원, 초기화 전 사본은 30일이 지나면 지운다(매일 것은 개수로)", async () => {
  await snapshots.take("before-import", new Date(2026, 8, 1));
  await snapshots.take("daily", new Date(2026, 8, 1));
  await snapshots.take("before-reset", new Date(2026, 9, 15));
  assert.deepEqual(
    settingsSnapshots().map((one) => one.name),
    ["settings-before-reset-2026-10-15-000000.db", "settings-daily-2026-09-01-000000.db"],
  );
});

test("묶음 목록: 같은 종류와 시각의 사본을 한 줄로, DB마다 크기", async () => {
  await snapshots.take("before-import", new Date(2026, 9, 11, 7, 0, 0));
  const [row] = snapshots.sets();
  assert.equal(row.key, "before-import-2026-10-11-070000");
  assert.equal(row.kind, "before-import");
  assert.deepEqual(Object.keys(row.bytes).sort(), ["listening", "settings", "users"]);
});

test("복원 예약: 고른 DB만 예약하고, 다시 예약하면 앞의 것을 바꾼다. 취소하면 모두 지운다", async () => {
  await snapshots.take("before-import", new Date(2026, 9, 11, 7, 0, 0));
  const key = "before-import-2026-10-11-070000";
  await snapshots.stage(key, ["users", "listening"]);
  assert.deepEqual(snapshots.staged(), { key, dbs: ["users", "listening"] });
  assert.ok(fs.existsSync(path.join(store.dir, "listening.restore.db")));
  await snapshots.stage(key, ["settings"]);
  assert.deepEqual(snapshots.staged(), { key, dbs: ["settings"] }, "앞의 예약은 남지 않는다");
  snapshots.unstage();
  assert.deepEqual(
    fs.readdirSync(store.dir).filter((name) => name.includes(".restore.db")),
    [],
  );
});

test("복원 예약: 사본이 검사에 걸리면 아무것도 예약하지 않는다", async () => {
  await snapshots.take("before-import", new Date(2026, 9, 11, 7, 0, 0));
  const damaged = async (files: string[]) => files.map((file) => ({ file, ok: !file.includes("users-"), detail: "깨짐" }));
  await assert.rejects(snapshots.stage("before-import-2026-10-11-070000", ["settings", "users"], { check: damaged }), (error) => codeOf(error) === "SNAPSHOT_DAMAGED");
  assert.equal(snapshots.staged(), null);
});

test("검사 워커는 깨진 파일을 통과시키지 않는다", async () => {
  const name = await snapshots.take("before-import", new Date(2026, 9, 12));
  const file = path.join(store.dir, "broken-copy.db");
  fs.copyFileSync(path.join(backups, name), file);
  // 첫 페이지 뒤를 덮어 표의 페이지를 망친다
  const fd = fs.openSync(file, "r+");
  fs.writeSync(fd, Buffer.alloc(4096, 0xab), 0, 4096, 4096);
  fs.closeSync(fd);
  const worker = new Worker(new URL("../../src/store/snapshot-worker.ts", import.meta.url));
  try {
    const answer = await new Promise<{ reply: Array<{ ok: boolean; detail: string | null }> }>((resolve) => {
      worker.once("message", resolve);
      worker.postMessage({ check: { files: [file, path.join(backups, name)], full: true } });
    });
    assert.deepEqual(
      answer.reply.map((one) => one.ok),
      [false, true],
    );
    assert.ok(answer.reply[0].detail);
  } finally {
    await worker.terminate();
    fs.rmSync(file, { force: true });
  }
});

test("매일 것은 하루에 하나, 7개, 불러오기, 복원, 초기화 전 것은 합쳐 5개까지 남긴다", async () => {
  for (let day = 1; day <= 9; day++) await snapshots.take("daily", new Date(2026, 9, day));
  for (let n = 0; n < 4; n++) await snapshots.take("before-import", new Date(2026, 9, 11, 8, 0, n));
  for (let n = 4; n < 7; n++) await snapshots.take("before-reset", new Date(2026, 9, 11, 8, 0, n));
  const rows = settingsSnapshots();
  assert.equal(rows.filter((one) => one.kind === "before-reset").length, 3, "초기화 전 것도 목록에 든다");
  assert.equal(rows.filter((one) => one.kind === "daily").length, snapshots.KEEP_DAILY);
  assert.equal(rows.filter((one) => one.kind !== "daily").length, snapshots.KEEP_OTHERS);
  assert.ok(!rows.some((one) => one.name === "settings-daily-2026-10-01-000000.db"), "오래된 것부터 지운다");

  const before = settingsSnapshots().length;
  assert.equal(await snapshots.ensureDaily(new Date(2026, 9, 9, 23)), null, "오늘 것이 있으면 뜨지 않는다");
  assert.equal(settingsSnapshots().length, before);
});

test("복원: 예약하면 다음 기동이 열기 전에 교체하고, 바꾸기 전 것은 스냅샷으로 남긴다", async () => {
  settingsDocs.write("status", { messages: ["복원할 것"] }, 0);
  const name = await snapshots.take("daily", new Date(2026, 9, 10));
  settingsDocs.write("status", { messages: ["지금 것"] }, 1);

  await snapshots.stage(keyOf(name), ["settings"]);
  assert.deepEqual(snapshots.staged(), { key: keyOf(name), dbs: ["settings"] });
  assert.deepEqual(read("status"), { messages: ["지금 것"] }, "예약만 한다");

  stores.close();
  assert.equal(snapshots.applyStaged(store.dir), name);
  assert.equal(snapshots.applyStaged(store.dir), null, "한 번만");
  stores.open(store.dir);
  assert.deepEqual(read("status"), { messages: ["복원할 것"] });
  const kept = settingsSnapshots().find((one) => one.kind === "before-restore");
  assert.ok(kept, "바꾸기 전 것");
  const db = new Database(path.join(backups, kept.name), { readonly: true });
  try {
    assert.match((db.prepare("SELECT data_json FROM documents WHERE name = 'status'").get() as { data_json: string }).data_json, /지금 것/);
  } finally {
    db.close();
  }
});

test("복원: 앱 소유자가 아닌 사람이 예약했으면 봇 운영자 범위는 현재 값을 그대로 둔다(다른 값은 복원한다)", async () => {
  settingsDocs.write("tunables", { OPERATOR_SCOPE: "developer", QUEUE_MAX_TRACKS: "300" }, settingsDocs.read("tunables").revision);
  const name = await snapshots.take("daily", new Date(2026, 9, 10));
  settingsDocs.write("tunables", { QUEUE_MAX_TRACKS: "77" }, settingsDocs.read("tunables").revision);

  await snapshots.stage(keyOf(name), ["settings"], { keepScope: true });
  stores.close();
  snapshots.applyStaged(store.dir);
  stores.open(store.dir);
  assert.deepEqual(read("tunables"), { QUEUE_MAX_TRACKS: "300" }, "범위는 현재 값(없음)");

  settingsDocs.write("tunables", { OPERATOR_SCOPE: "admin" }, settingsDocs.read("tunables").revision);
  await snapshots.stage(keyOf(name), ["settings"]);
  stores.close();
  snapshots.applyStaged(store.dir);
  stores.open(store.dir);
  assert.deepEqual(read("tunables"), { OPERATOR_SCOPE: "developer", QUEUE_MAX_TRACKS: "300" }, "앱 소유자가 예약했으면 스냅샷의 값");
});

test("예약을 취소하면 교체하지 않는다", async () => {
  const name = await snapshots.take("daily", new Date(2026, 9, 10));
  await snapshots.stage(keyOf(name), ["settings"]);
  snapshots.unstage();
  assert.equal(snapshots.staged(), null);
  stores.close();
  assert.equal(snapshots.applyStaged(store.dir), null);
  stores.open(store.dir);
});

test("없는 이름, 폴더 밖 이름, 구조 버전이 다른 스냅샷은 예약하지 않는다", async () => {
  await assert.rejects(snapshots.stage("daily-1999-01-01", ["settings"]), (error) => codeOf(error) === "SNAPSHOT_NOT_FOUND");
  await assert.rejects(snapshots.stage("../settings", ["settings"]), (error) => codeOf(error) === "SNAPSHOT_NOT_FOUND");

  const name = await snapshots.take("daily", new Date(2026, 9, 10));
  const db = new Database(path.join(backups, name));
  db.pragma("user_version = 99");
  db.close();
  await assert.rejects(snapshots.stage(keyOf(name), ["settings"]), (error) => codeOf(error) === "SNAPSHOT_MISMATCH");
  assert.equal(snapshots.staged(), null);
});

test("같은 초에 두 번 떠도 앞선 스냅샷을 덮어쓰지 않고(-2 접미사), 접미사가 붙은 것도 예약할 수 있다", async () => {
  const at = new Date(2026, 9, 11, 9, 0, 0);
  settingsDocs.write("status", { messages: ["첫째"] }, 0);
  const first = await snapshots.take("before-import", at);
  settingsDocs.write("status", { messages: ["둘째"] }, 1);
  const [second, third] = await Promise.all([snapshots.take("before-import", at), snapshots.take("before-reset", at)]);
  assert.deepEqual([first, second, third], ["settings-before-import-2026-10-11-090000.db", "settings-before-import-2026-10-11-090000-2.db", "settings-before-reset-2026-10-11-090000.db"]);
  assert.equal(settingsSnapshots().length, 3);
  assert.deepEqual(
    fs.readdirSync(backups).filter((name) => !name.endsWith(".db")),
    [],
    "뜨던 파일(.part)이 남지 않는다",
  );
  await snapshots.stage(keyOf(second), ["settings"]);
  assert.deepEqual(snapshots.staged(), { key: keyOf(second), dbs: ["settings"] });
});

test("같은 초에 정리 개수보다 많이 떠도 방금 뜬 것이 남고 예약할 수 있다. 꼬리는 비어 있는 번호를 다시 쓰지 않고, -10은 -9보다 새것", async () => {
  const at = new Date(2026, 9, 11, 9, 0, 0);
  const ok = async (files: string[]) => files.map((file) => ({ file, ok: true, detail: null }));
  const taken: string[] = [];
  for (let i = 0; i < snapshots.KEEP_OTHERS * 2; i++) {
    const name = await snapshots.take("before-reset", at, { check: ok });
    taken.push(name);
    assert.ok(fs.existsSync(path.join(backups, name)), `${i + 1}번째로 뜬 ${name}이 정리에 지워지지 않는다`);
  }
  assert.equal(taken.at(-1), "settings-before-reset-2026-10-11-090000-10.db", "앞 것이 정리돼도 꼬리는 늘기만 한다");
  assert.deepEqual(
    settingsSnapshots().map((one) => one.name),
    taken.slice(-snapshots.KEEP_OTHERS).reverse(),
    "남는 것은 나중에 뜬 다섯",
  );
  await snapshots.stage(keyOf(taken.at(-1)!), ["settings"], { check: ok });
  assert.equal(snapshots.staged()?.key, keyOf(taken.at(-1)!));
});

test("깨진 파일 사본도 같은 초면 꼬리 순서로 새것을 남긴다", () => {
  fs.mkdirSync(backups, { recursive: true });
  const base = `sessions-broken-${stamp(new Date())}`;
  for (const tail of ["", "-2", "-9", "-10"]) fs.writeFileSync(path.join(backups, `${base}${tail}.db`), "깨진 파일");
  assert.deepEqual(snapshots.brokenCopies(store.dir), [`${base}-10.db`, `${base}-9.db`, `${base}-2.db`, `${base}.db`]);
  snapshots.tidy();
  assert.deepEqual(snapshots.brokenCopies(store.dir), [`${base}-10.db`], "DB마다 가장 새것 하나");
});

test("뜨다 멈춰 남은 .part는 한 시간이 지나면 삭제하고, 뜨는 중일 수 있는 새 파일은 둔다", async () => {
  fs.mkdirSync(backups, { recursive: true });
  const stale = path.join(backups, "settings-before-import-2026-11-01-000000.db.part");
  const fresh = path.join(backups, "settings-before-import-2026-11-06-000000.db.part");
  fs.writeFileSync(stale, "반쯤");
  fs.writeFileSync(fresh, "뜨는 중");
  const old = new Date(Date.now() - snapshots.STALE_PART_MS - 60_000);
  fs.utimesSync(stale, old, old);
  await snapshots.take("before-import");
  assert.equal(fs.existsSync(stale), false);
  assert.equal(fs.existsSync(fresh), true);
});

test("뜬 스냅샷은 읽기 전용으로 열어도(복원 예약 시 스키마 확인, 외부 뷰어 열람) 보조 파일(-wal, -shm)이 생기지 않는다", async () => {
  const name = await snapshots.take("daily", new Date(2026, 9, 10));
  await snapshots.stage(keyOf(name), ["settings"]);
  const viewer = new Database(path.join(backups, name), { readonly: true });
  viewer.prepare("SELECT COUNT(*) FROM documents").get();
  viewer.close();
  assert.deepEqual(
    fs.readdirSync(backups).filter((one) => /-(?:wal|shm)$/.test(one)),
    [],
  );
});

test("삭제한 스냅샷의 보조 파일, 본 파일 없이 남은 보조 파일(-wal, -shm, -journal, 뜨다 멈춘 .part의 것)도 삭제한다. 본 파일이 있으면 둔다", async () => {
  fs.mkdirSync(backups, { recursive: true });
  for (const side of ["-wal", "-shm", "-journal"]) fs.writeFileSync(path.join(backups, `settings-daily-2026-01-01.db${side}`), "");
  for (const side of ["-wal", "-journal"]) fs.writeFileSync(path.join(backups, `settings-before-import-2026-01-01-000000.db.part${side}`), "");
  // 뜨는 중인 .part와 그 보조 파일
  const busy = path.join(backups, "settings-before-import-2026-11-06-000000.db.part");
  fs.writeFileSync(busy, "");
  fs.writeFileSync(`${busy}-journal`, "");
  await snapshots.take("before-import");
  assert.deepEqual(
    fs.readdirSync(backups).filter((one) => /-(?:wal|shm|journal)$/.test(one)),
    [`${path.basename(busy)}-journal`],
  );
  fs.rmSync(busy);
  fs.rmSync(`${busy}-journal`);
});

test("오래된 스냅샷을 삭제하지 못해도(다른 프로그램이 열어 둠) 뜨기는 성공하고 다음에 다시 삭제한다", async () => {
  fs.mkdirSync(backups, { recursive: true });
  // 삭제하지 못하는 오래된 항목(이름만 같은 폴더는 rmSync가 삭제하지 못한다). 일일 스냅샷을 7개 넘게 만든다
  const stuck = path.join(backups, "settings-daily-2026-01-01.db");
  fs.mkdirSync(path.join(stuck, "안"), { recursive: true });
  const old = new Date(2026, 0, 1);
  fs.utimesSync(stuck, old, old);
  for (let d = 2; d <= 9; d++) await snapshots.take("daily", new Date(2026, 9, d));
  assert.ok(fs.existsSync(stuck), "삭제하지 못했다");
  assert.equal(settingsSnapshots().filter((one) => one.kind === "daily" && one.name !== "settings-daily-2026-01-01.db").length, 7);
});

test("일일 스냅샷: 뜨다 죽어 남은 .part가 있어도 그날 스냅샷을 뜬다", async () => {
  fs.mkdirSync(backups, { recursive: true });
  fs.writeFileSync(path.join(backups, "settings-daily-2026-10-10.db.part"), "반쯤 뜬 것");
  assert.equal(await snapshots.take("daily", new Date(2026, 9, 10, 0, 12, 5)), "settings-daily-2026-10-10-001205.db", "이름에 뜬 시각까지");
});

test("새 PC에 손으로 옮겼을 때(settings.db, backups 없이 예약만): 교체하고 기동을 멈추지 않는다", async () => {
  const name = await snapshots.take("daily", new Date(2026, 9, 10));
  const fresh = fs.mkdtempSync(path.join(path.dirname(store.dir), "fresh-"));
  fs.copyFileSync(path.join(backups, name), path.join(fresh, "settings.restore.db"));
  assert.equal(snapshots.applyStaged(fresh), "settings.restore.db");
  assert.ok(fs.existsSync(path.join(fresh, "settings.db")));
  fs.rmSync(fresh, { recursive: true, force: true });
});

test("손으로 복원(기동 실패 안내대로 스냅샷을 settings.restore.db로 둠): 지금 settings.db가 깨지고 그 -wal이 남아 있어도 스냅샷이 그대로 들어간다", async () => {
  const name = await snapshots.take("daily", new Date(2026, 9, 11));
  const dir = fs.mkdtempSync(path.join(path.dirname(store.dir), "manual-"));
  fs.writeFileSync(path.join(dir, "settings.db"), "깨진 파일");
  fs.writeFileSync(path.join(dir, "settings.db-wal"), "앞 실행이 남긴 -wal");
  fs.copyFileSync(path.join(backups, name), path.join(dir, "settings.restore.db"));
  assert.equal(snapshots.applyStaged(dir), "settings.restore.db");
  assert.equal(fs.existsSync(path.join(dir, "settings.db-wal")), false, "남은 -wal이 스냅샷 위에 얹히지 않는다");
  const db = new Database(path.join(dir, "settings.db"), { readonly: true });
  assert.equal(db.pragma("integrity_check", { simple: true }), "ok");
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// 다른 프로그램이 이전 시점을 읽고 있으면 -wal을 본 파일에 다 반영하지 못한다(Windows는 열린 파일을 삭제하지 못해 교체가 RESTORE_FAILED로 멈추므로 거기까지 가지 않는다)
test("복원 전 사본: 다른 연결이 읽는 중이라 -wal을 반영하지 못해도 -wal에만 있는 내용까지 남긴다", { skip: process.platform === "win32" ? "Windows는 열린 settings.db를 삭제하지 못한다" : false }, async () => {
  const name = await snapshots.take("daily", new Date(2026, 9, 12));
  await snapshots.stage(keyOf(name), ["settings"]);
  stores.close();
  const file = path.join(store.dir, "settings.db");
  const reader = new Database(file);
  const writer = new Database(file);
  try {
    writer.pragma("wal_autocheckpoint = 0");
    reader.prepare("BEGIN").run();
    reader.prepare("SELECT COUNT(*) FROM documents").get();
    writer.prepare("INSERT INTO documents (name, data_json, revision) VALUES ('wal-only', '{}', 0)").run();
    writer.close();
    assert.equal(snapshots.applyStaged(store.dir), name);
  } finally {
    if (reader.inTransaction) reader.prepare("ROLLBACK").run();
    reader.close();
    stores.open(store.dir);
  }
  const kept = settingsSnapshots().find((one) => one.kind === "before-restore")!;
  const db = new Database(path.join(backups, kept.name), { readonly: true });
  try {
    assert.ok(db.prepare("SELECT 1 FROM documents WHERE name = 'wal-only'").get(), "-wal에만 있던 행");
  } finally {
    db.close();
  }
});

test("깨진 파일 사본의 만료 처리는 스냅샷을 뜨지 않아도 기동 확인에서 한다", () => {
  fs.mkdirSync(backups, { recursive: true });
  const old = path.join(backups, "sessions-broken-2026-01-01-000000.db");
  fs.writeFileSync(old, "깨진 파일");
  // 파일 이름의 시각이 만료를 정한다(7일보다 오래)
  snapshots.tidy();
  assert.equal(fs.existsSync(old), false);
});
