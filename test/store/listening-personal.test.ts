// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/store/listening-personal.ts, src/usecases/listening-settings.ts: 개인 기록의 남김(설정, 마지막 삭제 뒤), 사용 중지, 삭제, 초기화를 지킨다

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";
import * as listening from "../../src/store/listening.ts";
import * as personal from "../../src/store/listening-personal.ts";
import * as guilds from "../../src/store/listening-guilds.ts";
import * as userSettings from "../../src/store/user-settings.ts";
import { listeningDb } from "../../src/store/listening-db.ts";
import * as settings from "../../src/usecases/listening-settings.ts";
import { ListeningRecorder } from "../../src/player/listening-recorder.ts";
import type { Batch } from "../../src/store/listening.ts";
import type { QueuedTrack } from "../../src/player/track.ts";
import type { PersonalRecord } from "../../src/store/listening-personal.ts";

const store = openTempStore("listening-personal-");
after(() => store.close());
beforeEach(() => listeningDb.get().exec("DELETE FROM personal_hours; DELETE FROM personal_plays; DELETE FROM plays; DELETE FROM items;"));

const HOUR = 3_600_000;

const rowOf = (userId: string, playId: string, recordedFrom: number, over: Partial<PersonalRecord> = {}): PersonalRecord => ({
  userId,
  playId,
  guildId: "g1",
  itemKey: `yt:${playId}`,
  requestKey: null,
  kind: "track",
  startedAt: recordedFrom,
  endedAt: recordedFrom + 1000,
  recordedFrom,
  playedMs: 1000,
  heardMs: 1000,
  togetherMs: 0,
  audioLengthMs: null,
  displayLengthMs: null,
  endPositionMs: 1000,
  endReason: "finished",
  addedVia: null,
  mine: false,
  extra: {},
  ...over,
});
const itemOf = (id: string) => ({ key: `yt:${id}`, platform: "youtube", title: id, uploader: null, uploaderId: null, thumbnail: null, lengthMs: null, kind: "track" as const, seenAt: 0 });
const put = (userId: string, playId: string, recordedFrom: number, over: Partial<PersonalRecord> = {}) => listening.write({ items: [itemOf(playId)], personal: [rowOf(userId, playId, recordedFrom, over)], personalHours: [{ userId, playId, hour: 0, guildId: "g1", heardMs: 1000, togetherMs: 0 }] });
const ids = (userId: string) => personal.recentPersonal(userId, { limit: 50 }).map((p) => p.playId);
const rows = (userId: string) => listeningDb.get().prepare("SELECT play_id FROM personal_plays WHERE user_id = ? ORDER BY play_id").pluck().all(userId) as string[];
const count = (table: string) => listeningDb.get().prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number;
const purgeAll = async () => {
  await settings.purge();
};

test("설정이 없는 사람의 개인 기록은 쓰지 않는다. 켠 사람의 것은 쓰고 정시 행도 함께 쓴다", () => {
  put("nobody", "a", 1 * HOUR);
  assert.equal(count("personal_plays"), 0);
  settings.setPersonalListening("u-write", "on", 1 * HOUR, { agreed: true });
  put("u-write", "b", 2 * HOUR);
  assert.deepEqual(ids("u-write"), ["b"]);
  assert.equal(count("personal_hours"), 1);
});

test("같은 행을 다시 쓸 때 기록 시작(recorded_from)은 처음 쓴 값을 지킨다", () => {
  settings.setPersonalListening("u-upsert", "on", 0, { agreed: true });
  put("u-upsert", "a", 1 * HOUR);
  put("u-upsert", "a", 5 * HOUR, { heardMs: 9000 });
  const [row] = personal.recentPersonal("u-upsert");
  assert.deepEqual([row?.recordedFrom, row?.heardMs], [1 * HOUR, 9000]);
});

test("사용 중지는 지난 기록을 둔다. 다시 켜면 켜짐이다", async () => {
  settings.setPersonalListening("u-pause", "on", 1 * HOUR, { agreed: true });
  put("u-pause", "a", 2 * HOUR);
  const paused = settings.setPersonalListening("u-pause", "pause", 3 * HOUR);
  assert.deepEqual(paused, { ok: true, setting: { on: false, deletedAt: null }, already: false });
  await purgeAll();
  assert.deepEqual(ids("u-pause"), ["a"]);
  assert.deepEqual(settings.setPersonalListening("u-pause", "pause", 4 * HOUR), { ok: true, setting: { on: false, deletedAt: null }, already: true });
  assert.deepEqual(settings.setPersonalListening("u-pause", "on", 5 * HOUR, { agreed: true }), { ok: true, setting: { on: true, deletedAt: null }, already: false });
  assert.deepEqual(settings.setPersonalListening("u-pause", "on", 6 * HOUR, { agreed: true }), { ok: true, setting: { on: true, deletedAt: null }, already: true });
});

test("만 14세 확인 없이는 처음 켜지 않는다. 확인 시각은 사용 중지, 비공개 세션, 기록 삭제를 거쳐도 남아 다시 켤 때 묻지 않는다", () => {
  assert.deepEqual(settings.setPersonalListening("u-age", "on", 1 * HOUR), { ok: false, code: "age-confirm-required" });
  assert.equal(userSettings.listeningOf("u-age"), null, "거절하면 저장하지 않는다");
  assert.ok(settings.setPersonalListening("u-age", "on", 2 * HOUR, { agreed: true }).ok);
  assert.equal(userSettings.agreedAtOf("u-age"), 2 * HOUR);
  assert.ok(settings.setIncognito("u-age", 60).ok);
  settings.setPersonalListening("u-age", "pause", 3 * HOUR);
  settings.setPersonalListening("u-age", "delete", 4 * HOUR);
  assert.equal(userSettings.agreedAtOf("u-age"), 2 * HOUR);
  assert.ok(settings.setPersonalListening("u-age", "on", 5 * HOUR).ok, "확인한 적이 있으면 다시 묻지 않는다");
  assert.equal(userSettings.agreedAtOf("u-age"), 2 * HOUR);
});

test("켜거나 끈 적이 없는 사람의 사용 중지와 삭제는 설정을 만들지 않는다", () => {
  assert.deepEqual(settings.setPersonalListening("u-never", "pause", 1 * HOUR), { ok: true, setting: null, already: true });
  assert.deepEqual(settings.setPersonalListening("u-never", "delete", 1 * HOUR), { ok: true, setting: null, already: true });
  assert.equal(userSettings.listeningOf("u-never"), null);
});

test("삭제하면 그때까지 시작한 개인 기록을 모두 지우고, 삭제 뒤에 늦게 온 옛 행도 쓰지 않는다. 사용 중지한 뒤에도 삭제할 수 있다", async () => {
  settings.setPersonalListening("u-del", "on", 0, { agreed: true });
  put("u-del", "a", 1 * HOUR);
  put("u-del", "b", 2 * HOUR);
  settings.setPersonalListening("u-del", "pause", 3 * HOUR);
  settings.setPersonalListening("u-del", "delete", 4 * HOUR);
  assert.deepEqual(ids("u-del"), [], "지우기 전에도 조회에서 빠진다");
  await purgeAll();
  assert.deepEqual(rows("u-del"), []);
  assert.equal(count("personal_hours"), 0, "정시 행도 함께 지운다");
  put("u-del", "late", 2 * HOUR);
  assert.deepEqual(rows("u-del"), [], "삭제 전에 시작한 행이 늦게 와도 버린다");
  assert.deepEqual(userSettings.listeningOf("u-del"), { on: false, deletedAt: 4 * HOUR });
});

test("나눠서 지우다 멈춰도(봇을 껐다) 다음 정리가 남은 행을 마저 지운다", async () => {
  settings.setPersonalListening("u-half", "on", 0, { agreed: true });
  for (const id of ["h1", "h2", "h3"]) put("u-half", id, 1 * HOUR);
  settings.setPersonalListening("u-half", "delete", 2 * HOUR);
  assert.deepEqual(personal.purgePersonalStep(userSettings.listeningUsers(), { after: "" }, { limit: 2 }), { removed: 2, done: false });
  assert.equal(rows("u-half").length, 1, "한 단계는 limit개까지");
  await purgeAll();
  assert.deepEqual(rows("u-half"), []);
});

test("사용자 데이터 초기화(설정이 없어짐)는 해당 사용자들의 개인 기록을 모두 지운다", async () => {
  settings.setPersonalListening("u-reset", "on", 0, { agreed: true });
  put("u-reset", "a", 1 * HOUR);
  userSettings.removeAll();
  await purgeAll();
  assert.deepEqual(rows("u-reset"), []);
});

test("설정이 바뀌면 정리가 돈다(watchPersonal)", async () => {
  const stop = settings.watchPersonal();
  try {
    settings.setPersonalListening("u-watch", "on", 0, { agreed: true });
    put("u-watch", "a", 1 * HOUR);
    settings.setPersonalListening("u-watch", "delete", 2 * HOUR);
    await settings.purge();
    assert.deepEqual(rows("u-watch"), []);
  } finally {
    stop();
  }
});

test("개인 기록이 쓰는 재생 항목은 서버 기록을 지워도 남는다", async () => {
  settings.setPersonalListening("u-item", "on", 0, { agreed: true });
  put("u-item", "shared", 1 * HOUR);
  guilds.setEnabled("g-item", false, 2 * HOUR);
  await purgeAll();
  assert.equal(personal.recentPersonal("u-item")[0]?.title, "shared");
});

test("열린 채 남은 개인 기록을 기동할 때 닫는다", () => {
  settings.setPersonalListening("u-open", "on", 0, { agreed: true });
  put("u-open", "a", 1 * HOUR, { endedAt: null, endReason: null });
  assert.equal(personal.closeOpenPersonal(2 * HOUR), 1);
  const [row] = personal.recentPersonal("u-open");
  assert.deepEqual([row?.endedAt, row?.endReason], [2 * HOUR, "unknown"]);
});

// 실제 사용자 설정과 기록기로 재생을 연다(설정 변경 알림이 기록기에 닿는다)
function openPlay(userId: string, videoId: string) {
  let now = 10 * HOUR;
  const writes: Batch[] = [];
  const recorder = new ListeningRecorder({ guildId: "g-live", isPublic: () => true, recording: () => false, now: () => now, write: (b) => writes.push(structuredClone(b)) });
  const res = { playbackDuration: 0 };
  const track = { title: videoId, platform: "youtube", pageUrl: `https://www.youtube.com/watch?v=${videoId}`, audioUrl: `https://www.youtube.com/watch?v=${videoId}`, requestKey: null, duration: 200 } as unknown as QueuedTrack;
  recorder.observe("vc1", [userId]);
  recorder.handed({ track, startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  return {
    recorder,
    writes,
    play: (ms: number) => {
      now += ms;
      res.playbackDuration += ms;
    },
    personal: () => writes.flatMap((b) => b.personal ?? []).filter((p) => p.userId === userId),
  };
}

test("재생 도중에 기록을 삭제하거나 사용자 데이터를 초기화하면 기록기가 알림을 받아 해당 사용자의 누적을 버린다", () => {
  settings.setPersonalListening("u-live-del", "on", 0, { agreed: true });
  const deleting = openPlay("u-live-del", "livedel0001");
  deleting.play(5000);
  settings.setPersonalListening("u-live-del", "delete");
  deleting.play(5000);
  deleting.recorder.end("idle");
  assert.deepEqual(deleting.personal(), []);

  settings.setPersonalListening("u-live-reset", "on", 0, { agreed: true });
  const resetting = openPlay("u-live-reset", "livereset01");
  resetting.play(5000);
  userSettings.removeAll();
  resetting.play(5000);
  resetting.recorder.end("idle");
  assert.deepEqual(resetting.personal(), []);
});

test("재생 도중에 사용 중지하면 기록기가 알림을 받아 그때까지를 써 둔다", () => {
  settings.setPersonalListening("u-live-pause", "on", 0, { agreed: true });
  const pausing = openPlay("u-live-pause", "livepause01");
  pausing.play(5000);
  settings.setPersonalListening("u-live-pause", "pause");
  pausing.play(5000);
  pausing.recorder.end("idle");
  assert.deepEqual(
    pausing.personal().map((p) => [p.heardMs, p.endReason]),
    [[5000, "paused"]],
  );
});
