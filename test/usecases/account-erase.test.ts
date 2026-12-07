// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/account-erase.ts, src/store/account-erasures.ts: 계정 삭제. 설정, 개인 기록, 리캡, 대기열의 넣은 사람, 로그인 세션을 지우고 스냅샷 사본에서도 지운다.
// 복원(예약, 손으로 넣은 사본)으로 되살아나지 않고, 다시 켜면 삭제 뒤의 기록만 쌓이고, 다른 키로 남긴 묘비가 있으면 복원을 멈춘다. 사본까지 끝나면 사람을 알 수 없는 파기 기록을 남긴다

import fs from "node:fs";
import path from "node:path";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { openTempStore } from "../helpers/temp-store.ts";
import * as snapshots from "../../src/store/snapshots.ts";
import * as userSettings from "../../src/store/user-settings.ts";
import * as accountErasures from "../../src/store/account-erasures.ts";
import * as playerSessions from "../../src/store/player-sessions.ts";
import { listeningDb } from "../../src/store/listening-db.ts";
import { _useKey } from "../../src/store/secrets.ts";
import * as audit from "../../src/infra/log/audit.ts";
import { applyStagedUsers, STAGED_USERS } from "../../src/store/users-db.ts";
import { applyStagedListening, STAGED_LISTENING } from "../../src/store/listening-restore.ts";
import { setPersonalListening } from "../../src/usecases/listening-settings.ts";
import { eraseAccount, finishCopied } from "../../src/usecases/account-erase.ts";
import type { QueuedTrack } from "../../src/player/track.ts";

const store = openTempStore("account-erase-");
const backups = path.join(store.dir, "backups");
const auditDir = path.join(store.dir, "audit");
_useKey(Buffer.alloc(32, 7).toString("base64"));
audit.startAudit({ dir: auditDir, days: 365 });
after(() => {
  audit.stopAudit();
  _useKey();
  store.close();
});

const HOUR = 3_600_000;
const ME = "u-erase";
const OTHER = "u-keep";
const live = () => listeningDb.get();
const putPersonal = (userId: string, id: string, at: number) =>
  live()
    .prepare("INSERT INTO personal_plays (user_id, play_id, guild_id, item_key, kind, started_at, ended_at, recorded_from) VALUES (?, ?, 'g1', ?, 'track', ?, ?, ?)")
    .run(userId, id, `yt:${id}`, at, at + 1000, at);
const personalOf = (db: Database.Database, userId: string) => db.prepare("SELECT play_id FROM personal_plays WHERE user_id = ? ORDER BY play_id").pluck().all(userId) as string[];
const track = (title: string, requester: string): QueuedTrack => ({ title, duration: 0, platform: "youtube", pageUrl: `https://y/${title}`, requestKey: `https://y/${title}`, audioUrl: `https://www.youtube.com/watch?v=${title}`, requestedBy: { id: requester } });

beforeEach(() => {
  fs.rmSync(backups, { recursive: true, force: true });
  fs.rmSync(path.join(store.dir, accountErasures.ERASURES_FILE), { force: true });
  live().exec("DELETE FROM personal_plays; DELETE FROM saved_recaps; DELETE FROM track_edits;");
  for (const id of [ME, OTHER]) userSettings.removeUser(id);
});

// 지울 사람과 남길 사람의 데이터를 만들고 사본을 뜬다
async function seed() {
  for (const id of [ME, OTHER]) {
    userSettings.setListening(id, { on: true, deletedAt: null });
    userSettings.setLanguage(id, "ko");
  }
  putPersonal(ME, "a", 1 * HOUR);
  putPersonal(ME, "b", 2 * HOUR);
  putPersonal(OTHER, "c", 1 * HOUR);
  live()
    .prepare("INSERT INTO saved_recaps (scope, owner, year, recap, version, created_at) VALUES ('user', ?, 2025, '{}', 1, ?)")
    .run(ME, Date.now() - HOUR);
  const sessions = playerSessions.sessions();
  sessions.saveSession("g1", { voiceChannelId: "v1", textChannelId: "c1", volume: 40, loopMode: "off", autoplay: null, userPaused: false, positionMs: 0 });
  sessions.replaceTracks("g1", { current: track("now", ME), queue: [track("next", OTHER)] });
  await snapshots.take("before-import", new Date(2026, 9, 11, 7, 0, 0));
}

const deps = (holders: Array<{ queue: QueuedTrack[]; currentTrack: QueuedTrack | null; previousTracks: QueuedTrack[] }>, ended: string[]) => ({
  players: () => holders,
  endSessions: () => (userId: string) => {
    ended.push(userId);
    return 2;
  },
});

test("지우는 것은 모두 지우고 남길 사람은 그대로, 결과에 개수, 사본까지 끝나면 파기 기록을 남기고 큐에서 뺀다", async () => {
  await seed();
  const held = { currentTrack: track("now", ME), queue: [track("next", OTHER)], previousTracks: [] as QueuedTrack[] };
  const ended: string[] = [];
  const result = await eraseAccount(ME, "discord", deps([held], ended));
  assert.ok(result.ok);
  assert.deepEqual(result.counts, { personalPlays: 2, savedRecaps: 1, queueRows: 1, sessions: 2 });

  assert.equal(userSettings.languageOf(ME), null, "설정 행이 없다");
  assert.deepEqual(personalOf(live(), ME), []);
  assert.deepEqual(personalOf(live(), OTHER), ["c"], "다른 사람은 그대로");
  assert.equal(live().prepare("SELECT COUNT(*) FROM saved_recaps WHERE owner = ?").pluck().get(ME), 0);
  assert.equal(held.currentTrack.requestedBy, null, "메모리의 넣은 사람");
  assert.equal(held.queue[0].requestedBy?.id, OTHER);
  assert.equal(playerSessions.requestedBy(ME), 0, "저장된 대기열의 넣은 사람");
  assert.deepEqual(ended, [ME]);

  // 사본: 사용자 데이터와 청취 기록에서 해당 사용자만 빠진다
  assert.equal(await snapshots.eraseNow(), 4, "사용자 행 1, 개인 기록 2, 리캡 1");
  const users = new Database(path.join(backups, "users-before-import-2026-10-11-070000.db"), { readonly: true });
  const copy = new Database(path.join(backups, "listening-before-import-2026-10-11-070000.db"), { readonly: true });
  try {
    assert.deepEqual(users.prepare("SELECT user_id FROM user_settings WHERE user_id IN (?, ?) ORDER BY user_id").pluck().all(ME, OTHER), [OTHER]);
    assert.deepEqual(personalOf(copy, ME), []);
    assert.deepEqual(personalOf(copy, OTHER), ["c"]);
  } finally {
    users.close();
    copy.close();
  }
  finishCopied([ME]);
  assert.deepEqual(accountErasures.pending(store.dir), [], "큐에서 뺐다");
  const record = fs.readdirSync(auditDir).find((name) => name.startsWith("erasures-"));
  assert.ok(record, "파기 기록");
  assert.doesNotMatch(fs.readFileSync(path.join(auditDir, record), "utf8"), new RegExp(ME), "파기 기록에 사용자 id 가 없다");
});

test("곡 정보를 고친 사람: 수정 내역은 남고 id 만 표식으로 바뀐다(지금 DB 와 사본). 처리 중이면 깨진 사본은 기간을 기다리지 않고 지운다", async () => {
  const edit = live().prepare("INSERT INTO track_edits (op, target, value, by, at, undone_at, undone_by) VALUES ('set', ?, '{}', ?, ?, ?, ?)");
  edit.run("yt:a", ME, 1 * HOUR, 2 * HOUR, OTHER);
  edit.run("yt:c", OTHER, 1 * HOUR, 2 * HOUR, ME);
  edit.run("yt:d", OTHER, 1 * HOUR, null, null);
  await seed();
  fs.writeFileSync(path.join(backups, "listening-broken-2026-10-10-000000.db"), "broken");
  const editors = (db: Database.Database) => db.prepare("SELECT target, by, undone_by FROM track_edits ORDER BY target").raw().all();
  const expected = [
    ["yt:a", "deleted", OTHER],
    ["yt:c", OTHER, "deleted"],
    ["yt:d", OTHER, null],
  ];

  const result = await eraseAccount(ME, "operator", deps([], []));
  assert.ok(result.ok);
  assert.deepEqual(editors(live()), expected);
  await snapshots.eraseNow();
  const copy = new Database(path.join(backups, "listening-before-import-2026-10-11-070000.db"), { readonly: true });
  try {
    assert.deepEqual(editors(copy), expected, "사본도 같은 표식");
  } finally {
    copy.close();
  }
  assert.deepEqual(snapshots.brokenCopies(store.dir), [], "깨진 사본");
});

test("처리 중인 계정 삭제가 없으면 깨진 사본은 기간 동안 남는다", async () => {
  await seed();
  fs.writeFileSync(path.join(backups, "listening-broken-2026-10-10-000000.db"), "broken");
  await snapshots.eraseNow();
  assert.deepEqual(snapshots.brokenCopies(store.dir), ["listening-broken-2026-10-10-000000.db"]);
});

test("삭제 뒤 다시 켜면 삭제 전에 시작한 기록은 남지 않는다(삭제 시각이 기준선)", async () => {
  await seed();
  const result = await eraseAccount(ME, "dashboard", deps([], []));
  assert.ok(result.ok);
  const on = setPersonalListening(ME, "on", Date.now(), { agreed: true });
  assert.ok(on.ok);
  assert.equal(userSettings.listeningOf(ME)?.deletedAt, result.at);
});

test("복원: 예약한 사본과 손으로 넣은 사본에서 지운 사람을 빼고, 수정 내역의 해당 사용자 id 는 표식으로 바꾼다", async () => {
  const edit = live().prepare("INSERT INTO track_edits (op, target, value, by, at, undone_at, undone_by) VALUES ('set', ?, '{}', ?, ?, ?, ?)");
  edit.run("yt:a", ME, 1 * HOUR, null, null);
  edit.run("yt:c", OTHER, 1 * HOUR, 2 * HOUR, ME);
  await seed();
  // 삭제 전의 사본을 손으로 넣은 것처럼 둔다(사본 지우기가 고치기 전의 것)
  fs.copyFileSync(path.join(backups, "users-before-import-2026-10-11-070000.db"), path.join(store.dir, "old-users.db"));
  fs.copyFileSync(path.join(backups, "listening-before-import-2026-10-11-070000.db"), path.join(store.dir, "old-listening.db"));
  await eraseAccount(ME, "discord", deps([], []));
  const dir = path.join(store.dir, "restore");
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(store.dir, accountErasures.ERASURES_FILE), path.join(dir, accountErasures.ERASURES_FILE));
  fs.copyFileSync(path.join(store.dir, "old-users.db"), path.join(dir, STAGED_USERS));
  fs.copyFileSync(path.join(store.dir, "old-listening.db"), path.join(dir, STAGED_LISTENING));
  assert.equal(applyStagedUsers(dir)?.erased, 1);
  applyStagedListening(dir);
  const users = new Database(path.join(dir, "users.db"), { readonly: true });
  const copy = new Database(path.join(dir, "listening.db"), { readonly: true });
  try {
    assert.equal(users.prepare("SELECT COUNT(*) FROM user_settings WHERE user_id = ?").pluck().get(ME), 0);
    assert.deepEqual(personalOf(copy, ME), []);
    assert.equal(copy.prepare("SELECT COUNT(*) FROM personal_hours WHERE user_id = ?").pluck().get(ME), 0);
    assert.deepEqual(personalOf(copy, OTHER), ["c"]);
    assert.deepEqual(copy.prepare("SELECT target, by, undone_by FROM track_edits ORDER BY target").raw().all(), [
      ["yt:a", "deleted", null],
      ["yt:c", OTHER, "deleted"],
    ]);
  } finally {
    users.close();
    copy.close();
  }
});

test("다른 SECRETS_KEY 로 남긴 묘비가 있으면 복원을 멈춘다", async () => {
  await seed();
  await eraseAccount(ME, "discord", deps([], []));
  const dir = path.join(store.dir, "foreign");
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(store.dir, accountErasures.ERASURES_FILE), path.join(dir, accountErasures.ERASURES_FILE));
  fs.copyFileSync(path.join(backups, "users-before-import-2026-10-11-070000.db"), path.join(dir, STAGED_USERS));
  _useKey(Buffer.alloc(32, 9).toString("base64"));
  try {
    assert.throws(
      () => applyStagedUsers(dir),
      (error: Error & { code?: string }) => error.code === "RESTORE_FAILED",
    );
    assert.ok(fs.existsSync(path.join(dir, STAGED_USERS)), "예약은 남는다");
  } finally {
    _useKey(Buffer.alloc(32, 7).toString("base64"));
  }
});

test("꺼졌다 켜지면 남은 단계부터 잇는다(이미 끝낸 단계의 개수는 다시 세지 않는다)", async () => {
  await seed();
  const entry = accountErasures.enqueue(store.dir, ME, "discord", Date.now());
  accountErasures.markDone(store.dir, ME, "count", { personalPlays: 2, savedRecaps: 1, queueRows: 1 });
  assert.deepEqual(entry.done, []);
  const result = await eraseAccount(ME, "discord", deps([], []));
  assert.ok(result.ok);
  assert.equal(result.counts.personalPlays, 2, "처음 센 개수");
  assert.equal(userSettings.languageOf(ME), null);
  assert.deepEqual(accountErasures.pending(store.dir)[0].done.sort(), ["count", "edits", "requester", "sessions", "settings"]);
});

test("계정 삭제를 요청하고 7일이 지나도 고치지 못한 사본은 사본째 지운다", async () => {
  await seed();
  accountErasures.enqueue(store.dir, ME, "discord", Date.now() - 8 * 24 * HOUR);
  const name = "listening-before-import-2026-10-11-070000.db";
  const busy = () => Promise.reject(Object.assign(new Error("busy"), { code: "EPERM" }));
  await snapshots.eraseNow({ rename: busy, freeBytes: () => null });
  assert.equal(fs.existsSync(path.join(backups, name)), false, "고치지 못한 사본");
});
