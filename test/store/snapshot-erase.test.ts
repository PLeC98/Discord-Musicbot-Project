// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/store/snapshots.ts, src/store/snapshot-worker.ts: 지운 청취 기록은 스냅샷 사본에서도 지운다(서버의 삭제 시각과 끄기, 사람의 삭제 시각, 골라 지운 재생, 보관 기간, 사용자 데이터 초기화).
// 기록된 삭제만 따른다: 설정이 없어 보이는 사람(users.db를 잃었을 때)의 기록은 사본에 남는다. 적용한 장부는 지운다.
// 사본은 작업 파일에서 고쳐 바꿔 끼운다: 못 하면 원본은 그대로이고 그 사본은 복원 후보에서 빠진다

import fs from "node:fs";
import path from "node:path";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { openTempStore } from "../helpers/temp-store.ts";
import * as snapshots from "../../src/store/snapshots.ts";
import * as listening from "../../src/store/listening.ts";
import * as personal from "../../src/store/listening-personal.ts";
import * as guilds from "../../src/store/listening-guilds.ts";
import * as userSettings from "../../src/store/user-settings.ts";
import { dropBefore } from "../../src/store/listening-recaps.ts";
import { listeningDb } from "../../src/store/listening-db.ts";
import { strays } from "../../src/store/snapshot-worker.ts";

const store = openTempStore("snapshot-erase-");
const backups = path.join(store.dir, "backups");
after(() => store.close());
beforeEach(() => {
  fs.rmSync(backups, { recursive: true, force: true });
  listeningDb.get().exec("DELETE FROM personal_plays; DELETE FROM plays; DELETE FROM guild_state; DELETE FROM snapshot_erasures;");
});

const HOUR = 3_600_000;
const live = () => listeningDb.get();

// 끝난 재생 하나를 표에 바로 쓴다(기록 규칙을 거치지 않는다)
const putPlay = (guildId: string, id: string, at: number) =>
  live()
    .prepare("INSERT INTO plays (id, guild_id, item_key, kind, started_at, ended_at, recorded_from) VALUES (?, ?, ?, 'track', ?, ?, ?)")
    .run(id, guildId, `yt:${id}`, at, at + 1000, at);
const putPersonal = (userId: string, id: string, at: number) =>
  live()
    .prepare("INSERT INTO personal_plays (user_id, play_id, guild_id, item_key, kind, started_at, ended_at, recorded_from) VALUES (?, ?, 'g1', ?, 'track', ?, ?, ?)")
    .run(userId, id, `yt:${id}`, at, at + 1000, at);

function inSnapshot(name: string, sql: string): string[] {
  const db = new Database(path.join(backups, name), { readonly: true });
  try {
    return db.prepare(sql).pluck().all() as string[];
  } finally {
    db.close();
  }
}

test("뜬 뒤에 지운 것만 사본에서 지우고, 지우지 않은 것은 남긴다. 적용한 장부는 비운다", async () => {
  for (const userId of ["u1", "u2", "u3"]) userSettings.setListening(userId, { on: true, deletedAt: null });
  putPlay("g1", "p1", 1 * HOUR);
  putPlay("g1", "p2", 2 * HOUR);
  putPlay("g2", "q1", 1 * HOUR);
  putPlay("g3", "r1", 1 * HOUR);
  putPlay("g3", "r2", 5 * HOUR);
  putPersonal("u1", "a", 1 * HOUR);
  putPersonal("u2", "b", 1 * HOUR);
  putPersonal("u2", "b2", 3 * HOUR);
  putPersonal("u3", "c", 1 * HOUR);
  putPersonal("u4", "d", 1 * HOUR);
  await snapshots.take("before-import", new Date(2026, 9, 11, 7, 0, 0));
  const name = "listening-before-import-2026-10-11-070000.db";
  assert.equal(inSnapshot(name, "SELECT id FROM plays").length, 5, "뜬 때의 것");

  guilds.markDeleted("g1", 1.5 * HOUR);
  guilds.setEnabled("g2", false, 3 * HOUR);
  assert.equal(listening.deletePlays("g3", ["r1"]), 1);
  userSettings.setListening("u1", { on: true, deletedAt: 2 * HOUR });
  assert.equal(personal.deletePersonalPlays("u2", ["b"]), 1);
  assert.equal(dropBefore("user", "u3", 2 * HOUR, 100), 1);
  assert.equal((live().prepare("SELECT COUNT(*) FROM snapshot_erasures").pluck().get() as number) > 0, true, "표시가 남지 않는 삭제는 장부에 적는다");

  assert.equal(await snapshots.eraseNow(), 6);
  assert.deepEqual(inSnapshot(name, "SELECT id FROM plays ORDER BY id"), ["p2", "r2"], "서버의 삭제 시각 앞(p1), 끈 서버(q1), 골라 지운 것(r1)");
  assert.deepEqual(inSnapshot(name, "SELECT play_id FROM personal_plays ORDER BY play_id"), ["b2", "d"], "사람의 삭제 시각 앞(a), 골라 지운 것(b), 보관 기간(c). 설정이 없는 사람(d)은 남긴다");
  assert.equal(live().prepare("SELECT COUNT(*) FROM snapshot_erasures").pluck().get(), 0, "적용한 장부는 지운다");
  assert.deepEqual(inSnapshot(name, "PRAGMA integrity_check"), ["ok"]);
  assert.equal(await snapshots.eraseNow(), 0, "다시 해도 지울 것이 없다");
});

test("스냅샷이 없어도 장부는 비운다(쌓이지 않는다)", async () => {
  putPlay("g1", "p1", 1 * HOUR);
  listening.deletePlays("g1", ["p1"]);
  assert.equal(await snapshots.eraseNow(), 0);
  assert.equal(live().prepare("SELECT COUNT(*) FROM snapshot_erasures").pluck().get(), 0);
});

test("복원으로 예약한 청취 기록 사본에서도 그 뒤에 지운 것은 빠진다", async () => {
  userSettings.setListening("u1", { on: true, deletedAt: null });
  putPersonal("u1", "keep", 1 * HOUR);
  putPersonal("u1", "gone", 2 * HOUR);
  await snapshots.take("before-import", new Date(2026, 9, 12, 7, 0, 0));
  personal.deletePersonalPlays("u1", ["gone"]);
  await snapshots.stage("before-import-2026-10-12-070000", ["listening"]);
  const staged = new Database(path.join(store.dir, "listening.restore.db"), { readonly: true });
  try {
    assert.deepEqual(staged.prepare("SELECT play_id FROM personal_plays").pluck().all(), ["keep"]);
  } finally {
    staged.close();
    snapshots.unstage();
  }
});

test("설정이 모두 없어 보여도(users.db를 잃어 새로 만들었다) 사본의 개인 기록은 남는다. 사용자 데이터 초기화는 장부로 지운다", async () => {
  putPersonal("u1", "a", 1 * HOUR);
  putPersonal("u2", "b", 1 * HOUR);
  await snapshots.take("before-import", new Date(2026, 9, 13, 7, 0, 0));
  const name = "listening-before-import-2026-10-13-070000.db";
  userSettings.removeAll();
  assert.equal(await snapshots.eraseNow(), 0, "users.db가 비었다는 것만으로는 지우지 않는다");
  assert.deepEqual(inSnapshot(name, "SELECT play_id FROM personal_plays ORDER BY play_id"), ["a", "b"]);
  personal.noteAllPersonalErased(2 * HOUR);
  assert.equal(await snapshots.eraseNow(), 2, "초기화로 기록된 삭제는 모두 지운다");
  assert.deepEqual(inSnapshot(name, "SELECT play_id FROM personal_plays"), []);
});

test("복원을 예약한 뒤에 지운 것도 예약한 사본에서 지운다", async () => {
  userSettings.setListening("u1", { on: true, deletedAt: null });
  putPersonal("u1", "keep", 1 * HOUR);
  putPersonal("u1", "later", 2 * HOUR);
  await snapshots.take("before-import", new Date(2026, 9, 14, 7, 0, 0));
  await snapshots.stage("before-import-2026-10-14-070000", ["listening"]);
  personal.deletePersonalPlays("u1", ["later"]);
  await snapshots.eraseNow();
  const staged = new Database(path.join(store.dir, "listening.restore.db"), { readonly: true });
  try {
    assert.deepEqual(staged.prepare("SELECT play_id FROM personal_plays").pluck().all(), ["keep"]);
  } finally {
    staged.close();
    snapshots.unstage();
  }
});

// 사본 하나에 지울 것을 만든다: 뜬 뒤 서버 g1 을 지운다. 사본 이름과 원본의 바이트
async function oneToErase() {
  userSettings.setListening("u1", { on: true, deletedAt: null });
  putPlay("g1", "p1", 1 * HOUR);
  putPlay("g2", "q1", 1 * HOUR);
  await snapshots.take("before-import", new Date(2026, 9, 11, 7, 0, 0));
  const name = "listening-before-import-2026-10-11-070000.db";
  guilds.markDeleted("g1", 2 * HOUR);
  return { name, bytes: fs.readFileSync(path.join(backups, name)) };
}

test("바꿔 끼우지 못하면 사본은 그대로, 작업 파일은 남지 않고, 그 묶음은 복원할 수 없다. 다음에 되면 풀린다", async () => {
  const { name, bytes } = await oneToErase();
  const busy = () => Promise.reject(Object.assign(new Error("busy"), { code: "EPERM" }));
  await assert.rejects(snapshots.eraseNow({ rename: busy, freeBytes: () => null }), (error: Error & { code?: string }) => error.code === "SNAPSHOT_ERASE_FAILED");
  assert.deepEqual(fs.readFileSync(path.join(backups, name)), bytes, "원본은 한 바이트도 바뀌지 않는다");
  assert.deepEqual(
    fs.readdirSync(backups).filter((one) => one.endsWith(".erase")),
    [],
  );
  await assert.rejects(snapshots.stage("before-import-2026-10-11-070000", ["listening"]), (error: Error & { code?: string }) => error.code === "SNAPSHOT_ERASING");
  assert.equal(await snapshots.eraseNow(), 1);
  assert.deepEqual(inSnapshot(name, "SELECT id FROM plays"), ["q1"]);
  await snapshots.stage("before-import-2026-10-11-070000", ["listening"]);
  snapshots.unstage();
});

test("빈 공간이 사본 크기의 두 배보다 적으면 고치지 않는다", async () => {
  const { name, bytes } = await oneToErase();
  await assert.rejects(snapshots.eraseNow({ rename: (from, to) => fs.promises.rename(from, to), freeBytes: () => 1024 }), (error: Error & { code?: string }) => error.code === "SNAPSHOT_ERASE_FAILED");
  assert.deepEqual(fs.readFileSync(path.join(backups, name)), bytes);
  assert.equal(await snapshots.eraseNow(), 1);
});

test("지울 것이 없으면 사본을 다시 쓰지 않는다", async () => {
  userSettings.setListening("u1", { on: true, deletedAt: null });
  putPlay("g1", "p1", 1 * HOUR);
  await snapshots.take("before-import", new Date(2026, 9, 11, 7, 0, 0));
  const file = path.join(backups, "listening-before-import-2026-10-11-070000.db");
  const before = fs.statSync(file).mtimeMs;
  assert.equal(await snapshots.eraseNow(), 0);
  assert.equal(fs.statSync(file).mtimeMs, before);
});

test("대조: 기록된 삭제가 가리키지 않은 주인의 행이 줄면 찾아낸다", () => {
  const dir = fs.mkdtempSync(path.join(store.dir, "strays-"));
  const make = (file: string, guildsIn: string[]) => {
    const db = new Database(file);
    db.exec("CREATE TABLE plays (guild_id TEXT); CREATE TABLE personal_plays (user_id TEXT); CREATE TABLE saved_recaps (scope TEXT, owner TEXT)");
    for (const g of guildsIn) db.prepare("INSERT INTO plays VALUES (?)").run(g);
    db.close();
  };
  make(path.join(dir, "orig.db"), ["g1", "g2"]);
  make(path.join(dir, "work.db"), []);
  const db = new Database(path.join(dir, "work.db"));
  try {
    db.exec(`CREATE TEMP TABLE g (guild_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, deleted_at INTEGER);
             CREATE TEMP TABLE u (user_id TEXT PRIMARY KEY, deleted_at INTEGER);
             CREATE TEMP TABLE j (scope TEXT NOT NULL, owner TEXT NOT NULL, play_id TEXT, before INTEGER);
             CREATE TEMP TABLE a (user_id TEXT PRIMARY KEY, before INTEGER NOT NULL)`);
    db.prepare("INSERT INTO temp.g VALUES ('g1', 0, NULL)").run();
    db.prepare("ATTACH DATABASE ? AS orig").run(path.join(dir, "orig.db"));
    assert.deepEqual(strays(db), ["plays:g2"], "끈 서버 g1 은 줄어도 되고 g2 는 아니다");
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
