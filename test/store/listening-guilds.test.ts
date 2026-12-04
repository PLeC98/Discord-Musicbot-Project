// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/store/listening-guilds.ts, src/usecases/listening-settings.ts: 서버 기록 끄기(쓰기와 조회 막기, 나눠 지우기), 다시 켜기, 나간 서버의 30일 뒤 삭제

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";
import * as listening from "../../src/store/listening.ts";
import * as guilds from "../../src/store/listening-guilds.ts";
import { listeningDb } from "../../src/store/listening-db.ts";
import * as settings from "../../src/usecases/listening-settings.ts";
import type { PlayRecord } from "../../src/store/listening.ts";

const store = openTempStore("listening-guilds-");
after(() => store.close());
// 서버 상태는 메모리에도 있어 표를 비우지 않는다. 테스트마다 서버 id를 따로 쓴다
beforeEach(() => listeningDb.get().exec("DELETE FROM plays; DELETE FROM items; DELETE FROM segment_titles; DELETE FROM segment_items; DELETE FROM track_info;"));

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const playOf = (id: string, guildId: string, at: number): PlayRecord => ({
  id,
  guildId,
  itemKey: `yt:${id}`,
  requestKey: null,
  kind: "track",
  startedAt: at,
  endedAt: at + 1000,
  recordedFrom: at,
  playedMs: 1000,
  heardMs: 1000,
  audioLengthMs: null,
  displayLengthMs: null,
  displayLengthSource: null,
  endPositionMs: 1000,
  endReason: "finished",
  addedVia: null,
  autoplayGenre: null,
  autoplaySource: null,
  loopMode: null,
  replayed: false,
  listeners: { start: 1, end: 1, over30s: 0, max: 1, joins: 0, leaves: 0, undetermined: 0 },
  extra: {},
});
const itemOf = (id: string, at: number) => ({ key: `yt:${id}`, platform: "youtube", title: id, uploader: null, uploaderId: null, thumbnail: null, lengthMs: null, kind: "track" as const, seenAt: at });
const put = (id: string, guildId: string, at: number) => listening.write({ items: [itemOf(id, at)], plays: [playOf(id, guildId, at)] });
const ids = (guildId: string) => listening.recent(guildId, { limit: 50 }).map((p) => p.id);
const count = (table: string) => (listeningDb.get().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const purgeAll = () => {
  while (!guilds.purgeStep(2, () => false).done);
};

test("행이 없는 서버는 켜져 있다", () => {
  assert.equal(guilds.guildState("g1").enabled, true);
  put("a", "g1", 1 * HOUR);
  assert.deepEqual(ids("g1"), ["a"]);
});

test("서버 통계의 시간대는 정하면 행으로 남고, 켜고 끄거나 나간 시각을 적어도 그대로다", () => {
  assert.equal(guilds.setTimeZone("tz", null), false, "정한 적 없으면 그대로");
  assert.equal(guilds.setTimeZone("tz", "Asia/Seoul"), true);
  assert.equal(guilds.setTimeZone("tz", "Asia/Seoul"), false);
  guilds.setEnabled("tz", false);
  guilds.setLeftAt("tz", 5);
  guilds.setEnabled("tz", true);
  const row = listeningDb.get().prepare("SELECT timezone FROM guild_state WHERE guild_id = 'tz'").pluck().get();
  assert.deepEqual([guilds.guildState("tz").timeZone, row], ["Asia/Seoul", "Asia/Seoul"]);
});

test("끄면 그 서버의 쓰기가 막히고, 나눠 지우면 재생과 쓰이지 않는 항목이 사라진다. 다른 서버는 그대로다", () => {
  for (const id of ["a", "b", "c"]) put(id, "off", 1 * HOUR);
  put("d", "other", 1 * HOUR);
  assert.equal(guilds.setEnabled("off", false, 2 * HOUR), true);
  put("late", "off", 1 * HOUR);
  purgeAll();
  assert.deepEqual(ids("off"), []);
  assert.deepEqual(ids("other"), ["d"]);
  assert.equal(count("items"), 1, "다른 서버가 쓰는 항목만 남는다");
  assert.equal(guilds.guildState("off").deletedAt, 2 * HOUR);
});

test("다시 켜면 켠 뒤에 기록을 시작한 재생만 남는다(끄기 전에 시작한 재생이 늦게 와도 버린다)", () => {
  put("before", "again", 1 * HOUR);
  guilds.setEnabled("again", false, 2 * HOUR);
  guilds.setEnabled("again", true, 3 * HOUR);
  put("stale", "again", 1 * HOUR);
  put("after", "again", 4 * HOUR);
  purgeAll();
  assert.deepEqual(ids("again"), ["after"]);
});

test("봇이 없는 서버는 나간 때를 적고, 30일이 지나면 봇이 정말 없는지 다시 보고 지운다. 돌아오면 지우지 않는다", async () => {
  put("gone", "left", 1 * HOUR);
  put("back", "returned", 1 * HOUR);
  const t0 = 10 * DAY;
  settings.upkeep(() => false, t0);
  assert.equal(guilds.guildState("left").leftAt, t0);
  assert.equal(guilds.guildState("returned").leftAt, t0);

  settings.joined("returned");
  settings.upkeep((id) => id === "returned", t0 + settings.LEFT_KEEP_MS - 1);
  await settings.purge();
  assert.deepEqual(ids("left"), ["gone"], "30일 전에는 지우지 않는다");

  settings.upkeep((id) => id === "returned", t0 + settings.LEFT_KEEP_MS + 1);
  await settings.purge();
  assert.deepEqual(ids("left"), []);
  assert.deepEqual(ids("returned"), ["back"]);
  assert.equal(guilds.guildState("left").enabled, true, "켜짐 설정은 그대로라 다시 초대하면 새로 쌓인다");
  assert.equal(guilds.guildState("left").leftAt, null);
});

test("운영자의 청취 기록 초기화: 모든 서버의 기록을 지우고 켜짐 설정은 남긴다. 재생 중인 곡은 지금부터 다시 집계한다", async () => {
  put("x", "resetA", 1 * HOUR);
  put("y", "resetB", 1 * HOUR);
  guilds.setEnabled("resetC", false, 1 * HOUR);
  const calls: string[] = [];
  const recorder = { discard: () => calls.push("discard"), restart: () => calls.push("restart") };
  assert.equal(settings.resetAll(new Map([["resetA", { recorder }]])), 2);
  await settings.purge();
  assert.deepEqual([...ids("resetA"), ...ids("resetB")], []);
  assert.deepEqual(calls, ["discard", "restart"]);
  assert.equal(guilds.guildState("resetC").enabled, false, "끈 서버는 끈 채로");
  put("after", "resetA", Date.now() + HOUR);
  assert.deepEqual(ids("resetA"), ["after"]);
});

test("라디오의 곡 구간 제목은 그 제목이 나온 항목이 모두 정리되면 곡 정보와 함께 지운다. 다른 항목에서도 나온 제목은 남는다", () => {
  const title = (target: string, itemKey: string) => ({ target, text: target.slice(4), source: "radio" as const, itemKey, seenAt: HOUR });
  for (const id of ["r1", "r2"]) put(id, "seg-off", 1 * HOUR);
  put("r3", "seg-other", 1 * HOUR);
  listening.write({ titles: [title("seg:a - 1", "yt:r1"), title("seg:b - 2", "yt:r2"), title("seg:b - 2", "yt:r3")] });
  const db = listeningDb.get();
  db.prepare("INSERT INTO track_info (target, kind, evidence, rule_version, judged_at) VALUES (?, 'song', 'confirmed', 1, 0)").run("seg:a - 1");
  assert.equal(count("segment_titles"), 2);
  guilds.setEnabled("seg-off", false, 2 * HOUR);
  purgeAll();
  assert.deepEqual(db.prepare("SELECT target FROM segment_titles ORDER BY target").pluck().all(), ["seg:b - 2"]);
  assert.deepEqual(db.prepare("SELECT item_key FROM segment_items").pluck().all(), ["yt:r3"]);
  assert.equal(count("track_info"), 0, "지운 제목의 곡 정보도 지운다");
});

test("보관 정리 경계: 늦어지기만 하고, 그 표가 없는 옛 파일(같은 구조 버전)도 다시 열면 표가 생겨 쓸 수 있다", async () => {
  const stores = await import("../../src/store/stores.ts");
  guilds.raiseKeptSince("gk", 200);
  guilds.raiseKeptSince("gk", 100);
  assert.equal(guilds.keptSince("gk"), 200);
  listeningDb.get().exec("DROP TABLE guild_kept_since");
  stores.close();
  stores.open(store.dir);
  assert.equal(guilds.keptSince("gk"), null);
  guilds.raiseKeptSince("gk", 300);
  assert.equal(guilds.keptSince("gk"), 300);
});
