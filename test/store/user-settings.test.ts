// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/store/user-settings.ts, users-db.ts: 사람별 설정(개인 언어). 셋 중 하나(정한 적 없음, 직접 고른 자동, 언어), 필드가 모두 비면 행을 지운다,
// 틀린 값은 정하지 않은 것으로 읽는다, 구조 버전이 맞지 않으면 열지 않는다. 서버 언어는 봇 기본 언어와 같아도 남는다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import Database from "better-sqlite3";
import * as userSettings from "../../src/store/user-settings.ts";
import * as guildSettings from "../../src/store/guild-settings.ts";
import { usersDb } from "../../src/store/users-db.ts";
import { codeOf } from "../../src/rules/error-kind.ts";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("user-settings-");
after(() => store.close());

const rowOf = (userId: string) => usersDb.get().prepare("SELECT data_json FROM user_settings WHERE user_id = ?").pluck().get(userId) as string | undefined;

test("개인 언어: 정한 적 없음(null), 직접 고른 자동(auto), 언어. 정한 적 없음으로 되돌리면 행을 지운다", () => {
  const seen: Array<[string, string[]]> = [];
  const off = userSettings.onChanged((userId, fields) => seen.push([userId, fields]));
  try {
    assert.equal(userSettings.languageOf("u1"), null);
    assert.deepEqual(userSettings.setLanguage("u1", "auto"), ["language"]);
    assert.equal(userSettings.languageOf("u1"), "auto");
    assert.equal(rowOf("u1"), '{"language":"auto"}', "직접 고른 자동은 값이라 남는다");
    assert.deepEqual(userSettings.setLanguage("u1", "auto"), [], "같은 값은 쓰지 않는다");
    userSettings.setLanguage("u1", "ko");
    userSettings.forgetCache();
    assert.equal(userSettings.languageOf("u1"), "ko", "다시 읽어도 같다");
    userSettings.setLanguage("u1", null);
    assert.equal(rowOf("u1"), undefined, "빈 문서를 남기지 않는다");
    assert.equal(userSettings.languageOf("u1"), null);
    assert.deepEqual(seen, [
      ["u1", ["language"]],
      ["u1", ["language"]],
      ["u1", ["language"]],
    ]);
  } finally {
    off();
  }
});

test("틀린 값(모르는 언어, 깨진 JSON)은 정하지 않은 것으로 읽는다", () => {
  const insert = usersDb.get().prepare("INSERT INTO user_settings (user_id, data_json) VALUES (?, ?)");
  insert.run("bad1", '{"language":"xx"}');
  insert.run("bad2", "{not json");
  userSettings.forgetCache();
  assert.equal(userSettings.languageOf("bad1"), null);
  assert.equal(userSettings.languageOf("bad2"), null);
  insert.run("bad3", '{"language":"ko","timeZone":"Mars/Olympus"}');
  userSettings.forgetCache();
  assert.deepEqual([userSettings.languageOf("bad3"), userSettings.timeZoneSetOf("bad3")], ["ko", null], "모르는 시간대만 버린다");
});

test("서버 배치: rev 가 맞을 때만 rev + 1 로 쓰고 알린다. update 로는 쓰지 못하고, 틀린 배치는 그 필드만 버린다", () => {
  const seen: Array<[string, string[]]> = [];
  const off = userSettings.onChanged((userId, fields) => seen.push([userId, fields]));
  const id = "10000000000000000001";
  try {
    assert.equal(userSettings.guildLayoutOf("lay1"), null);
    assert.deepEqual(userSettings.setGuildLayout("lay1", 3, [id]), { ok: false, layout: { rev: 0, items: [] } }, "정한 적 없으면 rev 0");
    assert.deepEqual(userSettings.setGuildLayout("lay1", 0, [id]), { ok: true, layout: { rev: 1, items: [id] } });
    assert.deepEqual(userSettings.setGuildLayout("lay1", 0, []), { ok: false, layout: { rev: 1, items: [id] } });
    userSettings.forgetCache();
    assert.deepEqual(userSettings.guildLayoutOf("lay1"), { rev: 1, items: [id] }, "다시 읽어도 같다");
    // update 의 패치에 실려 와도(타입을 넘긴 호출) 배치는 바뀌지 않는다
    userSettings.update("lay1", { language: "ko", guildLayout: { rev: 9, items: [] } } as never);
    assert.deepEqual(userSettings.guildLayoutOf("lay1"), { rev: 1, items: [id] });
    assert.deepEqual(seen, [
      ["lay1", ["guildLayout"]],
      ["lay1", ["language"]],
    ]);
    usersDb
      .get()
      .prepare("UPDATE user_settings SET data_json = ? WHERE user_id = ?")
      .run(JSON.stringify({ language: "ko", guildLayout: { rev: 1, items: ["not-an-id"] } }), "lay1");
    userSettings.forgetCache();
    assert.deepEqual([userSettings.languageOf("lay1"), userSettings.guildLayoutOf("lay1")], ["ko", null], "틀린 배치만 버린다");
  } finally {
    off();
  }
});

test("모두 지우기: 표를 비우고 캐시도 버리며 설정이 있던 사람마다 알린다", () => {
  userSettings.setLanguage("u2", "ko");
  const seen: string[] = [];
  const off = userSettings.onChanged((userId) => seen.push(userId));
  try {
    userSettings.removeAll();
    assert.equal(userSettings.userCount(), 0);
    assert.equal(userSettings.languageOf("u2"), null);
    assert.ok(seen.includes("u2"));
  } finally {
    off();
  }
});

test("users.db의 구조 버전이 맞지 않으면 열지 않고 멈춘다(새로 만들어 선택을 지우지 않는다)", () => {
  const file = path.join(store.dir, "other-users.db");
  const db = new Database(file);
  db.exec("CREATE TABLE user_settings (user_id TEXT PRIMARY KEY, data_json TEXT NOT NULL)");
  db.pragma("user_version = 99");
  db.close();
  const other = new (usersDb.constructor as new (spec: typeof usersDb.spec) => typeof usersDb)(usersDb.spec);
  assert.throws(
    () => other.open(file),
    (error: unknown) => codeOf(error) === "SCHEMA_MISMATCH" && /새로 만들지 않음/.test((error as Error).message),
  );
});

test("서버 언어: 봇 기본 언어와 같아도 남기고, null이면 봇 기본 언어를 따르게 뺀다", () => {
  assert.equal(guildSettings.resolveLanguage("g1"), null);
  assert.deepEqual(guildSettings.setLanguage("g1", "ko"), ["language"]);
  guildSettings.forgetCache();
  assert.equal(guildSettings.resolveLanguage("g1"), "ko");
  assert.deepEqual(guildSettings.read("g1"), { language: "ko" });
  guildSettings.setLanguage("g1", null);
  assert.deepEqual(guildSettings.read("g1"), {});
  assert.equal(guildSettings.resolveLanguage("g1"), null);
});

test("예약한 사용자 데이터 DB(users.restore.db)를 열기 전에 교체한다. 구조 버전이 다르면 교체하지 않고 멈춘다", async () => {
  const fs = await import("node:fs");
  const { applyStagedUsers, STAGED_USERS } = await import("../../src/store/users-db.ts");
  userSettings.setLanguage("moved", "ko");
  const dir = path.join(store.dir, "moved");
  fs.mkdirSync(dir);
  assert.equal(applyStagedUsers(dir), null, "예약한 것이 없으면 그대로");
  await usersDb.get().backup(path.join(dir, STAGED_USERS));
  fs.writeFileSync(path.join(dir, "users.db-wal"), "옛 기록");
  assert.deepEqual(applyStagedUsers(dir), { kept: 0, unreadable: false, paused: 0, erased: 0 });
  assert.deepEqual(fs.readdirSync(dir).sort(), ["users.db"], "남은 -wal을 지우고 교체한다");
  const moved = new Database(path.join(dir, "users.db"), { readonly: true });
  assert.equal(moved.prepare("SELECT data_json FROM user_settings WHERE user_id = 'moved'").pluck().get(), '{"language":"ko"}');
  moved.close();

  const old = new Database(path.join(dir, STAGED_USERS));
  old.pragma("user_version = 99");
  old.close();
  assert.throws(
    () => applyStagedUsers(dir),
    (error: unknown) => codeOf(error) === "RESTORE_FAILED",
  );
  assert.ok(fs.existsSync(path.join(dir, "users.db")), "현재 파일을 지우지 않는다");
});

test("지금 파일을 읽지 못하면 사본 뒤에 끈 사람을 알 수 없어 모든 사람의 개인 기록을 사용 중지로 둔다(기록 시각은 그대로)", async () => {
  const fs = await import("node:fs");
  const { applyStagedUsers, STAGED_USERS } = await import("../../src/store/users-db.ts");
  userSettings.setListening("was-on", { on: true, deletedAt: 5 });
  const dir = path.join(store.dir, "unreadable");
  fs.mkdirSync(dir);
  await usersDb.get().backup(path.join(dir, STAGED_USERS));
  fs.writeFileSync(path.join(dir, "users.db"), "깨진 파일");
  assert.deepEqual(applyStagedUsers(dir), { kept: 0, unreadable: true, paused: 0, erased: 0 });
  const replaced = new Database(path.join(dir, "users.db"), { readonly: true });
  assert.deepEqual(JSON.parse(replaced.prepare("SELECT data_json FROM user_settings WHERE user_id = 'was-on'").pluck().get() as string).listening, { on: false, deletedAt: 5 });
  replaced.close();
});

test("사용자 데이터 DB를 교체하기 전의 현재 파일은 backups에 before-restore 사본으로 남긴다", async () => {
  const fs = await import("node:fs");
  const { applyStagedUsers, STAGED_USERS } = await import("../../src/store/users-db.ts");
  userSettings.setLanguage("kept", "ko");
  const dir = path.join(store.dir, "kept");
  fs.mkdirSync(dir);
  await usersDb.get().backup(path.join(dir, "users.db"));
  await usersDb.get().backup(path.join(dir, STAGED_USERS));
  applyStagedUsers(dir);
  const kept = fs.readdirSync(path.join(dir, "backups"));
  assert.equal(kept.length, 1);
  assert.match(kept[0], /^users-before-restore-\d{4}-\d{2}-\d{2}-\d{6}\.db$/);
});

test("스냅샷으로 교체할 때 개인 청취 기록 설정은 현재 값을 지키고 삭제 시각은 늦은 쪽을 쓴다. 현재 설정이 없는 사람은 사용 중지", async () => {
  const fs = await import("node:fs");
  const { applyStagedUsers, STAGED_USERS } = await import("../../src/store/users-db.ts");
  const dir = path.join(store.dir, "consent");
  fs.mkdirSync(dir);
  // 백업 때: 켜 둔 사람, 삭제한 적이 있는 사람, 백업에만 있는 사람
  userSettings.setListening("kept-on", { on: true, deletedAt: null });
  userSettings.setListening("deleted-later", { on: true, deletedAt: 5 });
  userSettings.setListening("only-backup", { on: true, deletedAt: null });
  userSettings.setLanguage("deleted-later", "ko");
  userSettings.update("kept-on", { listeningRetention: 25, listeningKeptSince: 100 });
  userSettings.update("deleted-later", { listeningKeptSince: 500 });
  await usersDb.get().backup(path.join(dir, STAGED_USERS));
  // 사본에서는 켜져 있고 현재 파일에는 없을 사람(앞선 테스트가 같은 DB에 남긴 경우 포함)
  const absentOn = [...userSettings.listeningUsers()].filter(([id, one]) => one.on && id !== "kept-on" && id !== "deleted-later").length;
  // 지금: 사용 중지, 백업 뒤에 삭제, 새로 켠 사람
  const now = new Database(path.join(dir, "users.db"));
  now.exec("CREATE TABLE user_settings (user_id TEXT PRIMARY KEY, data_json TEXT NOT NULL)");
  const put = now.prepare("INSERT INTO user_settings (user_id, data_json) VALUES (?, ?)");
  put.run("kept-on", JSON.stringify({ listening: { on: false, deletedAt: null }, listeningRetention: 13, listeningKeptSince: 300 }));
  put.run("deleted-later", JSON.stringify({ listening: { on: false, deletedAt: 9 } }));
  put.run("new-on", JSON.stringify({ language: "en", listening: { on: true, deletedAt: 3 } }));
  now.close();

  assert.deepEqual(applyStagedUsers(dir), { kept: 3, unreadable: false, paused: absentOn, erased: 0 });
  const db = new Database(path.join(dir, "users.db"), { readonly: true });
  const docOf = (id: string) => JSON.parse(String(db.prepare("SELECT data_json FROM user_settings WHERE user_id = ?").pluck().get(id) ?? "null")) as Record<string, unknown> | null;
  assert.deepEqual(docOf("kept-on")?.listening, { on: false, deletedAt: null }, "백업 뒤에 사용 중지한 것을 되살리지 않는다");
  assert.deepEqual(docOf("deleted-later"), { listening: { on: false, deletedAt: 9 }, language: "ko", listeningKeptSince: 500 }, "삭제 시각과 정리 경계는 늦은 쪽, 나머지 선택은 백업 것");
  assert.equal(docOf("kept-on")?.listeningKeptSince, 300, "정리 경계는 늦은 쪽(지금 기록은 그때까지 지워졌다)");
  assert.equal(docOf("kept-on")?.listeningRetention, 13, "보관 기간은 현재 값");
  assert.equal(docOf("deleted-later")?.listeningRetention, undefined, "지금 정하지 않았으면 없다");
  assert.deepEqual(docOf("only-backup")?.listening, { on: false, deletedAt: null }, "지금 기록 설정이 없는 사람은 백업에서 켜져 있었어도 사용 중지(동의가 되살아나지 않게)");
  assert.deepEqual(docOf("new-on"), { listening: { on: true, deletedAt: 3 } }, "백업에 없는 사람은 청취 기록 설정만 옮긴다");
  db.close();
});

test("스냅샷으로 교체해도 청취 기록 안내 기록은 현재 값을 지킨다. 현재 파일에 없는 사람은 백업의 것", async () => {
  const fs = await import("node:fs");
  const { applyStagedUsers, STAGED_USERS } = await import("../../src/store/users-db.ts");
  const dir = path.join(store.dir, "offer");
  fs.mkdirSync(dir);
  userSettings.removeAll();
  // 백업 때: 보고 답하지 않음, 거절함, 켜 둠, 백업에만 있는 거절
  userSettings.update("declined-later", { language: "ko", listeningOffer: { at: 1, declined: false } });
  userSettings.update("on-later", { listeningOffer: { at: 1, declined: true } });
  userSettings.update("offer-only-now", { listening: { on: true, deletedAt: null } });
  userSettings.update("only-backup", { listeningOffer: { at: 1, declined: true } });
  await usersDb.get().backup(path.join(dir, STAGED_USERS));
  const now = new Database(path.join(dir, "users.db"));
  now.exec("CREATE TABLE user_settings (user_id TEXT PRIMARY KEY, data_json TEXT NOT NULL)");
  const put = now.prepare("INSERT INTO user_settings (user_id, data_json) VALUES (?, ?)");
  put.run("declined-later", JSON.stringify({ listeningOffer: { at: 7, declined: true } }));
  put.run("on-later", JSON.stringify({ listening: { on: true, deletedAt: null }, listeningAgreedAt: 8 }));
  put.run("offer-only-now", JSON.stringify({ listeningOffer: { at: 7, declined: true } }));
  now.close();

  assert.deepEqual(applyStagedUsers(dir), { kept: 1, unreadable: false, paused: 1, erased: 0 }, "안내 기록만 있는 사람은 설정을 옮긴 수에 넣지 않는다");
  const db = new Database(path.join(dir, "users.db"), { readonly: true });
  const docOf = (id: string) => JSON.parse(String(db.prepare("SELECT data_json FROM user_settings WHERE user_id = ?").pluck().get(id) ?? "null")) as Record<string, unknown> | null;
  assert.deepEqual(docOf("declined-later"), { language: "ko", listeningOffer: { at: 7, declined: true } }, "백업 뒤의 거절을 지키고 나머지 선택은 백업 것");
  assert.deepEqual(docOf("on-later"), { listening: { on: true, deletedAt: null }, listeningAgreedAt: 8 }, "켠 사람에게 백업의 거절이 되살아나지 않는다");
  assert.deepEqual(docOf("offer-only-now"), { listening: { on: false, deletedAt: null }, listeningOffer: { at: 7, declined: true } }, "지금 기록 설정이 없으면 안내 기록이 있어도 사용 중지");
  assert.deepEqual(docOf("only-backup"), { listeningOffer: { at: 1, declined: true } });
  db.close();
});
