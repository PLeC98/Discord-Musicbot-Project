// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/player/listening-recorder.ts: 넘긴 리소스의 playbackDuration을 따라 재생 하나의 시간, 듣는 사람, 정시 행, 끝을 적는다

import { test } from "node:test";
import assert from "node:assert/strict";
import { ListeningRecorder, writeHour } from "../../src/player/listening-recorder.ts";
import type { Batch, PlayRecord, HourRecord } from "../../src/store/listening.ts";
import type { PersonalRecord, PersonalHourRecord } from "../../src/store/listening-personal.ts";
import type { UserListening } from "../../src/store/user-settings.ts";
import type { QueuedTrack } from "../../src/player/track.ts";

const HOUR = 3_600_000;

// 가짜 저장소(서버 기록, 개인 기록)와 기록기. settings: 사람마다의 개인 청취 기록 설정, on: 서버 기록
function rig({ fail = false, server = true }: { fail?: number | boolean; server?: boolean } = {}) {
  let now = 10 * HOUR;
  const writes: Batch[] = [];
  const stored = new Map<string, PlayRecord>();
  const storedHours = new Map<string, HourRecord[]>();
  const personal = new Map<string, PersonalRecord>();
  const personalHours = new Map<string, PersonalHourRecord>();
  const settings = new Map<string, UserListening>();
  const state = { failing: fail, on: server };
  const make = () =>
    new ListeningRecorder({
      guildId: "g1",
      isPublic: (id) => id !== "secret",
      recording: () => state.on,
      personal: (id) => settings.get(id) ?? null,
      now: () => now,
      write: (batch) => {
        if (state.failing) throw new Error("잠김");
        writes.push(structuredClone(batch));
        for (const p of batch.plays ?? []) stored.set(p.id, structuredClone(p));
        for (const h of batch.hours ?? []) storedHours.set(h.playId, [...(storedHours.get(h.playId) ?? []).filter((o) => o.hour !== h.hour || o.channelId !== h.channelId), structuredClone(h)]);
        for (const p of batch.personal ?? []) personal.set(`${p.userId}|${p.playId}`, structuredClone(p));
        for (const h of batch.personalHours ?? []) personalHours.set(`${h.userId}|${h.playId}|${h.hour}`, structuredClone(h));
      },
      readPlay: (id) => structuredClone(stored.get(id) ?? null),
      readHours: (id) => structuredClone(storedHours.get(id) ?? []),
      readPersonal: (playId) => [...personal.values()].filter((p) => p.playId === playId).map((record) => ({ record: structuredClone(record), hours: [...personalHours.values()].filter((h) => h.userId === record.userId && h.playId === playId).map((h) => structuredClone(h)) })),
      dropPersonal: (userId, playIds) => {
        for (const id of playIds) personal.delete(`${userId}|${id}`);
      },
    });
  return {
    recorder: make(),
    make,
    writes,
    stored,
    personal,
    settings,
    state,
    at: (ms: number) => (now = ms),
    pass: (ms: number) => (now += ms),
    setFailing: (v: boolean) => (state.failing = v),
    last: () => writes.at(-1),
    /** 해당 사용자의 개인 기록(가짜 저장소에 쓴 것) */
    mine: (userId: string) => [...personal.values()].filter((p) => p.userId === userId),
  };
}

const ON: UserListening = { on: true, deletedAt: null };

const trackOf = (id: string, over: Partial<QueuedTrack> = {}): QueuedTrack => ({ title: `곡 ${id}`, platform: "youtube", pageUrl: `https://www.youtube.com/watch?v=${id}`, audioUrl: `https://www.youtube.com/watch?v=${id}`, requestKey: `https://youtu.be/${id}`, duration: 200, ...over });
const resourceOf = () => ({ playbackDuration: 0 });

test("소리가 난 시간을 듣던 사람과 함께 더하고 곡이 끝나면 닫아 쓴다", () => {
  const r = rig();
  const track = trackOf("aaaaaaaaaaa", { addedVia: "search" });
  const res = resourceOf();
  r.recorder.observe("vc1", ["u1", "u2"]);
  r.recorder.handed({ track, startOffsetMs: 0, resource: res, lengthMs: 200_000 }, { continued: false, loop: "off" });
  r.pass(40_000);
  res.playbackDuration = 40_000;
  r.recorder.observe("vc1", ["u1"]); // u2가 나갔다
  r.pass(20_000);
  res.playbackDuration = 60_000;
  r.recorder.end("idle");

  const batch = r.last();
  assert.ok(batch);
  const [play] = batch.plays ?? [];
  assert.ok(play);
  assert.equal(play.itemKey, "yt:aaaaaaaaaaa");
  assert.equal(play.playedMs, 60_000);
  assert.equal(play.heardMs, 60_000);
  assert.equal(play.endReason, "finished");
  assert.equal(play.endPositionMs, 60_000);
  assert.equal(play.addedVia, "search");
  assert.deepEqual(play.listeners, { start: 2, end: 1, over30s: 2, max: 2, joins: 0, leaves: 1, undetermined: 0 });
  assert.deepEqual(play.extra.heard, [[0, 60_000]]);
  const [hour] = batch.hours ?? [];
  assert.deepEqual([hour?.hour, hour?.channelId, hour?.channelPublic, hour?.playedMs, hour?.listenerMs, hour?.togetherMs], [10 * HOUR, "vc1", true, 60_000, 100_000, 40_000]);
  assert.equal(r.recorder.playId, null);
});

test("아무도 없는 동안은 재생 시간만 늘고 청취 시간은 늘지 않는다", () => {
  const r = rig();
  const res = resourceOf();
  r.recorder.observe("vc1", []);
  r.recorder.handed({ track: trackOf("bbbbbbbbbbb"), startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  r.pass(10_000);
  res.playbackDuration = 10_000;
  r.recorder.end("stop");
  const play = r.last()?.plays?.[0];
  assert.equal(play?.playedMs, 10_000);
  assert.equal(play?.heardMs, 0);
  assert.equal(play?.endReason, "stopped");
});

test("위치 이동은 같은 재생이고, 들은 위치 구간과 건너뛴 구간을 따로 적는다", () => {
  const r = rig();
  const track = trackOf("ccccccccccc");
  const first = resourceOf();
  r.recorder.observe("vc1", ["u1"]);
  r.recorder.handed({ track, startOffsetMs: 0, resource: first, lengthMs: 200_000 }, { continued: false });
  const id = r.recorder.playId;
  r.pass(10_000);
  first.playbackDuration = 10_000;
  r.recorder.skipped(10_000, 50_000);
  const second = resourceOf();
  r.recorder.handed({ track, startOffsetMs: 50_000, resource: second, lengthMs: 200_000 }, { continued: true });
  assert.equal(r.recorder.playId, id);
  r.pass(5000);
  second.playbackDuration = 5000;
  r.recorder.end("skip");
  const play = r.last()?.plays?.[0];
  assert.equal(play?.playedMs, 15_000);
  assert.deepEqual(play?.extra.heard, [
    [0, 10_000],
    [50_000, 55_000],
  ]);
  assert.deepEqual(play?.extra.skipped, [[10_000, 50_000]]);
  assert.equal(play?.endReason, "skipped");
  assert.equal(play?.endPositionMs, 55_000);
});

test("다른 곡을 넘기면 앞 재생을 닫아 바로 쓰고, 소리가 나지 않은 재생은 버린다", () => {
  const r = rig();
  r.recorder.observe("vc1", ["u1"]);
  r.recorder.handed({ track: trackOf("ddddddddddd"), startOffsetMs: 0, resource: resourceOf(), lengthMs: null }, { continued: false });
  const silent = r.recorder.playId;
  const res = resourceOf();
  r.recorder.handed({ track: trackOf("eeeeeeeeeee"), startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  assert.notEqual(r.recorder.playId, silent);
  assert.equal(r.writes.length, 0, "소리가 나지 않은 재생은 쓰지 않는다");
  r.pass(3000);
  res.playbackDuration = 3000;
  r.recorder.handed({ track: trackOf("fffffffffff"), startOffsetMs: 0, resource: resourceOf(), lengthMs: null }, { continued: false });
  assert.equal(r.writes.length, 1);
  assert.equal(r.last()?.plays?.[0]?.endReason, "switched");
  assert.equal(r.last()?.plays?.[0]?.itemKey, "yt:eeeeeeeeeee");
});

test("틀지 못해 넘긴 곡의 재생은 다음 리소스로 바뀔 때 오류로 닫는다", () => {
  const r = rig();
  const track = trackOf("ggggggggggg");
  const res = resourceOf();
  r.recorder.observe("vc1", ["u1"]);
  r.recorder.handed({ track, startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  r.pass(5000);
  res.playbackDuration = 5000;
  r.recorder.failed(trackOf("다른 곡"));
  r.recorder.failed(track);
  r.recorder.handed({ track: trackOf("hhhhhhhhhhh"), startOffsetMs: 0, resource: resourceOf(), lengthMs: null }, { continued: false });
  assert.equal(r.last()?.plays?.[0]?.endReason, "error");
});

test("UTC 정시를 넘긴 재생은 시간 행이 정시마다 나뉜다", () => {
  const r = rig();
  r.at(10 * HOUR + HOUR - 10_000);
  const res = resourceOf();
  r.recorder.observe("vc1", ["u1"]);
  r.recorder.handed({ track: trackOf("iiiiiiiiiii"), startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  r.at(11 * HOUR + 50);
  res.playbackDuration = 10_050;
  writeHour([r.recorder], (batch) => r.writes.push(structuredClone(batch)));
  assert.deepEqual(
    r.last()?.hours?.map((h) => [h.hour, h.playedMs]),
    [[10 * HOUR, 10_050]],
  );
  assert.equal(r.last()?.plays?.[0]?.endedAt, null, "정시 쓰기는 재생을 닫지 않는다");
  r.pass(20_000);
  res.playbackDuration = 30_050;
  r.recorder.end("idle");
  assert.deepEqual(
    r
      .last()
      ?.hours?.map((h) => [h.hour, h.playedMs])
      .sort((x, y) => x[0] - y[0]),
    [
      [10 * HOUR, 10_050],
      [11 * HOUR, 20_000],
    ],
  );
});

test("채널을 옮기면 같은 재생에 채널마다 행이 생기고 공개 여부를 그 채널로 적는다", () => {
  const r = rig();
  const res = resourceOf();
  r.recorder.observe("vc1", ["u1"]);
  r.recorder.handed({ track: trackOf("jjjjjjjjjjj"), startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  r.pass(1000);
  res.playbackDuration = 1000;
  r.recorder.observe("secret", ["u1"]);
  r.pass(2000);
  res.playbackDuration = 3000;
  r.recorder.end("idle");
  assert.deepEqual(
    r.last()?.hours?.map((h) => [h.channelId, h.channelPublic, h.playedMs]),
    [
      ["vc1", true, 1000],
      ["secret", false, 2000],
    ],
  );
});

test("쓰기에 실패하면 남겨 두었다가 다음 쓰기에 함께 쓴다", () => {
  const r = rig({ fail: true });
  const res = resourceOf();
  r.recorder.observe("vc1", ["u1"]);
  r.recorder.handed({ track: trackOf("kkkkkkkkkkk"), startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  r.pass(1000);
  res.playbackDuration = 1000;
  r.recorder.end("idle");
  assert.equal(r.writes.length, 0);
  r.setFailing(false);
  const next = resourceOf();
  r.recorder.handed({ track: trackOf("lllllllllll"), startOffsetMs: 0, resource: next, lengthMs: null }, { continued: false });
  r.pass(1000);
  next.playbackDuration = 1000;
  r.recorder.end("idle");
  assert.deepEqual(
    r
      .last()
      ?.plays?.map((p) => p.itemKey)
      .sort(),
    ["yt:kkkkkkkkkkk", "yt:lllllllllll"],
  );
});

test("버리거나 끌 때 닫은 재생을 세션이 가리키면, 같은 곡을 저장 위치에서 이어 틀 때 다시 열어 이어서 더한다", () => {
  const r = rig();
  const track = trackOf("mmmmmmmmmmm");
  const res = resourceOf();
  r.recorder.observe("vc1", ["u1"]);
  r.recorder.handed({ track, startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  const id = r.recorder.playId;
  r.pass(30_000);
  res.playbackDuration = 30_000;
  r.recorder.finish({ reason: "shutdown" });
  assert.equal(r.stored.get(id ?? "")?.endReason, "shutdown", "봇을 끌 때 재생을 닫는다");
  assert.equal(r.recorder.playId, null);

  // 다시 시작한 뒤. 새 기록기가 세션의 재생 id를 받는다
  r.at(11 * HOUR);
  const again = r.make();
  again.expectResume({ playId: id ?? "", itemKey: "yt:mmmmmmmmmmm" });
  const resumed = resourceOf();
  again.observe("vc1", ["u1"]);
  again.handed({ track: trackOf("mmmmmmmmmmm"), startOffsetMs: 30_000, resource: resumed, lengthMs: null }, { continued: true });
  assert.equal(again.playId, id);
  resumed.playbackDuration = 10_000;
  again.end("idle");
  const play = r.last()?.plays?.[0];
  assert.equal(play?.playedMs, 40_000);
  assert.equal(play?.endReason, "finished");
  assert.deepEqual(play?.extra.heard, [[0, 40_000]], "저장 위치에서 이어지면 한 구간이다");
});

test("저장 위치가 아닌 곳(처음)에서 틀면 세션의 재생을 다시 열지 않고 새 재생을 연다", () => {
  const r = rig();
  r.stored.set("old", { id: "old" } as PlayRecord);
  r.recorder.expectResume({ playId: "old", itemKey: "yt:nnnnnnnnnnn" });
  r.recorder.handed({ track: trackOf("nnnnnnnnnnn"), startOffsetMs: 0, resource: resourceOf(), lengthMs: null }, { continued: true });
  assert.notEqual(r.recorder.playId, "old");
});

test("플레이어를 버리면 지금 위치에서 버린 원인으로 닫는다", () => {
  const r = rig();
  const res = resourceOf();
  r.recorder.handed({ track: trackOf("ooooooooooo"), startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  r.pass(2000);
  res.playbackDuration = 2000;
  r.recorder.finish({ reason: "alone-timeout" });
  assert.equal(r.last()?.plays?.[0]?.endReason, "left");
  assert.equal(r.recorder.playId, null);
});

test("서버 기록을 끄면 서버 쪽 누적과 쓰지 못한 서버 행을 버리고, 꺼진 동안은 서버 행을 만들지 않는다. 다시 켜면 지금 위치부터 새 서버 행을 연다", () => {
  const r = rig();
  const track = trackOf("ppppppppppp");
  const res = resourceOf();
  r.recorder.observe("vc1", ["u1"]);
  r.recorder.handed({ track, startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  const playId = r.recorder.playId;
  res.playbackDuration = 20_000;
  r.recorder.settle();

  r.state.on = false;
  r.recorder.discard();
  assert.equal(r.recorder.playId, playId, "재생은 그대로 열려 있다(개인 기록이 쓴다)");
  res.playbackDuration = 50_000;
  r.recorder.handed({ track: trackOf("qqqqqqqqqqq"), startOffsetMs: 0, resource: resourceOf(), lengthMs: null }, { continued: false });
  r.recorder.end("idle");
  assert.equal(r.writes.length, 0, "꺼진 동안은 쓸 서버 행이 없다");
  assert.equal(r.recorder.unsaved.items.size, 0, "쓸 행이 없으면 재생 항목도 남기지 않는다");

  // 꺼진 채 넘긴 곡이 흐르는 중에 다시 켠다
  const next = resourceOf();
  r.recorder.handed({ track, startOffsetMs: 0, resource: next, lengthMs: null }, { continued: false });
  next.playbackDuration = 30_000;
  r.state.on = true;
  r.recorder.restart();
  next.playbackDuration = 40_000;
  r.recorder.end("idle");
  const plays = r.last()?.plays ?? [];
  assert.equal(plays.length, 1);
  assert.equal(plays[0]?.playedMs, 10_000, "켠 뒤의 시간만 집계한다");
  assert.deepEqual(plays[0]?.extra.heard, [[30_000, 40_000]]);
});

test("개인 기록은 켠 사람에게만 쌓고, 청취 시간, 함께 들은 시간, 정시 행, 직접 넣은 곡인지를 적는다", () => {
  const r = rig();
  r.settings.set("u1", ON);
  const res = resourceOf();
  r.recorder.observe("vc1", ["u1", "u2"]);
  r.recorder.handed({ track: trackOf("sssssssssss", { requestedBy: { id: "u1" } }), startOffsetMs: 0, resource: res, lengthMs: 200_000 }, { continued: false });
  r.pass(30_000);
  res.playbackDuration = 30_000;
  r.recorder.observe("vc1", ["u1"]);
  r.pass(10_000);
  res.playbackDuration = 40_000;
  r.recorder.end("idle");

  assert.equal(r.mine("u2").length, 0, "켜지 않은 사람은 없다");
  const [row] = r.mine("u1");
  assert.ok(row);
  assert.equal(row.playId, r.last()?.plays?.[0]?.id, "처음부터 들으면 서버 행과 같은 재생 id");
  assert.deepEqual([row.heardMs, row.togetherMs, row.playedMs, row.mine, row.endReason], [40_000, 30_000, 40_000, true, "finished"]);
  assert.deepEqual(row.extra.heard, [[0, 40_000]]);
  assert.deepEqual(
    r.last()?.personalHours?.map((h) => [h.userId, h.hour, h.heardMs, h.togetherMs]),
    [["u1", 10 * HOUR, 40_000, 30_000]],
  );
});

test("곡 도중에 들어온 사람의 개인 기록은 들어온 때부터 시작하고 그 뒤에 들은 구간만 적는다", () => {
  const r = rig();
  r.settings.set("u1", ON);
  const res = resourceOf();
  r.recorder.observe("vc1", ["u2"]);
  r.recorder.handed({ track: trackOf("ttttttttttt"), startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  r.pass(20_000);
  res.playbackDuration = 20_000;
  r.recorder.observe("vc1", ["u1", "u2"]);
  const joined = 10 * HOUR + 20_000;
  r.pass(5000);
  res.playbackDuration = 25_000;
  r.recorder.end("idle");
  const [row] = r.mine("u1");
  assert.equal(row?.recordedFrom, joined);
  assert.equal(row?.heardMs, 5000);
  assert.deepEqual(row?.extra.heard, [[20_000, 25_000]]);
});

test("서버 기록이 꺼져 있어도 개인 기록은 쌓는다", () => {
  const r = rig({ server: false });
  r.settings.set("u1", ON);
  const res = resourceOf();
  r.recorder.observe("vc1", ["u1"]);
  r.recorder.handed({ track: trackOf("uuuuuuuuuuu"), startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  r.pass(10_000);
  res.playbackDuration = 10_000;
  r.recorder.end("idle");
  assert.equal(r.last()?.plays?.length, 0, "서버 행은 없다");
  assert.equal(r.mine("u1")[0]?.heardMs, 10_000);
  assert.equal(r.last()?.items?.length, 1, "개인 기록이 가리키는 재생 항목은 쓴다");
});

test("곡 도중에 사용 중지하면 그때까지를 써 두고 뒤는 쌓지 않는다. 다시 켜면 새 재생 id로 쌓는다", () => {
  const r = rig();
  r.settings.set("u1", ON);
  const res = resourceOf();
  r.recorder.observe("vc1", ["u1"]);
  r.recorder.handed({ track: trackOf("vvvvvvvvvvv"), startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  r.pass(10_000);
  res.playbackDuration = 10_000;
  r.settings.set("u1", { on: false, deletedAt: null });
  r.recorder.personChanged("u1");
  assert.deepEqual(
    r.mine("u1").map((p) => [p.heardMs, p.endedAt, p.endReason, p.endPositionMs]),
    [[10_000, 10 * HOUR + 10_000, "paused", 10_000]],
    "사용 중지한 때까지를 그 위치에서 닫아 바로 쓴다",
  );

  r.pass(10_000);
  res.playbackDuration = 20_000;
  r.recorder.settle();
  r.settings.set("u1", ON);
  r.recorder.personChanged("u1");
  r.pass(5000);
  res.playbackDuration = 25_000;
  r.recorder.end("idle");
  const rows = r.mine("u1").sort((a, b) => a.recordedFrom - b.recordedFrom);
  assert.deepEqual(
    rows.map((p) => [p.heardMs, p.extra.heard]),
    [
      [10_000, [[0, 10_000]]],
      [5000, [[20_000, 25_000]]],
    ],
  );
  assert.notEqual(rows[0]?.playId, rows[1]?.playId, "다시 켠 뒤는 새 재생 id");
});

test("곡 도중에 비공개 세션을 켜면 그 곡은 처음부터 남기지 않고(이미 쓴 행도 지운다), 끝나면 그 위치부터 새 재생 id로 쌓는다", () => {
  const r = rig();
  r.settings.set("u1", ON);
  const res = resourceOf();
  r.recorder.observe("vc1", ["u1"]);
  r.recorder.handed({ track: trackOf("iiiiiiiiiii"), startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  r.pass(10_000);
  res.playbackDuration = 10_000;
  // 정시 쓰기가 열린 재생의 개인 행을 써 둔 뒤
  writeHour([r.recorder], (batch) => {
    for (const p of batch.personal ?? []) r.personal.set(`${p.userId}|${p.playId}`, structuredClone(p));
  });
  const before = r.mine("u1")[0]?.playId;
  assert.ok(before, "켜기 전까지 쓴 행이 있다");

  r.settings.set("u1", { ...ON, incognitoUntil: 10 * HOUR + 3_600_000 });
  r.recorder.personChanged("u1");
  assert.equal(r.mine("u1").length, 0, "지금 곡의 행은 지운다");
  r.pass(5000);
  res.playbackDuration = 15_000;
  r.recorder.observe("vc1", ["u1"]);
  assert.equal(r.mine("u1").length, 0, "비공개 세션 동안 다시 듣는 사람으로 보여도 쌓지 않는다");

  r.settings.set("u1", ON);
  r.recorder.personChanged("u1");
  r.pass(5000);
  res.playbackDuration = 20_000;
  r.recorder.end("idle");
  const rows = r.mine("u1");
  assert.deepEqual(
    rows.map((p) => [p.heardMs, p.extra.heard]),
    [[5000, [[15_000, 20_000]]]],
  );
  assert.notEqual(rows[0]?.playId, before, "끝난 뒤는 새 재생 id");
});

test("곡 도중에 다시 쌓기 시작하면(비공개 세션 끝, 사용 중지 뒤 다시 켜기) 그 위치부터만 센다. 사이에 채널 변화가 없어도", () => {
  for (const before of [
    { ...ON, incognitoUntil: 10 * HOUR + 3_600_000 },
    { on: false, deletedAt: null },
  ] satisfies UserListening[]) {
    const r = rig();
    r.settings.set("u1", before);
    const res = resourceOf();
    r.recorder.observe("vc1", ["u1"]);
    r.recorder.handed({ track: trackOf("jjjjjjjjjjj"), startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
    r.pass(30_000);
    res.playbackDuration = 30_000;
    r.settings.set("u1", ON);
    r.recorder.personChanged("u1");
    r.pass(10_000);
    res.playbackDuration = 40_000;
    r.recorder.end("idle");
    assert.deepEqual(
      r.mine("u1").map((p) => [p.heardMs, p.extra.heard]),
      [[10_000, [[30_000, 40_000]]]],
      before.on ? "비공개 세션이 끝난 뒤" : "사용 중지 뒤 다시 켠 뒤",
    );
  }
});

test("예전에 삭제한 적이 있는 사람이 사용 중지하면 쓰지 못한 지난 행은 남겨 다음 쓰기에 쓴다(지금 재생에 누적이 없어도)", () => {
  const r = rig({ fail: true });
  r.settings.set("u1", { on: true, deletedAt: 1 });
  const first = resourceOf();
  r.recorder.observe("vc1", ["u1"]);
  r.recorder.handed({ track: trackOf("aaaaaaaaab1"), startOffsetMs: 0, resource: first, lengthMs: null }, { continued: false });
  r.pass(5000);
  first.playbackDuration = 5000;
  r.recorder.observe("vc1", []);
  const next = resourceOf();
  r.recorder.handed({ track: trackOf("aaaaaaaaab2"), startOffsetMs: 0, resource: next, lengthMs: null }, { continued: false });
  r.settings.set("u1", { on: false, deletedAt: 1 });
  r.recorder.personChanged("u1");
  r.setFailing(false);
  r.pass(1000);
  next.playbackDuration = 1000;
  r.recorder.end("idle");
  assert.deepEqual(
    r.mine("u1").map((p) => p.heardMs),
    [5000],
  );
});

test("곡 도중에 기록을 삭제하면 해당 사용자의 누적과 쓰지 못한 행을 쓰지 않고 버린다", () => {
  const r = rig({ fail: true });
  r.settings.set("u1", ON);
  r.recorder.observe("vc1", ["u1"]);
  const first = resourceOf();
  r.recorder.handed({ track: trackOf("wwwwwwwwwww"), startOffsetMs: 0, resource: first, lengthMs: null }, { continued: false });
  r.pass(5000);
  first.playbackDuration = 5000;
  const res = resourceOf();
  r.recorder.handed({ track: trackOf("xxxxxxxxxxx"), startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  r.pass(5000);
  res.playbackDuration = 5000;
  r.setFailing(false);
  r.settings.set("u1", { on: false, deletedAt: 10 * HOUR + 10_000 });
  r.recorder.personChanged("u1");
  r.pass(5000);
  res.playbackDuration = 10_000;
  r.recorder.end("idle");
  assert.equal(r.mine("u1").length, 0);
  assert.ok(r.writes.every((b) => (b.personal ?? []).length === 0));
  assert.equal(r.stored.size, 2, "서버 기록은 그대로 쓴다");
});

test("세션이 가리키던 재생을 이어 틀면 기록이 켜진 사람의 개인 기록을 다시 읽어 이어서 더한다", () => {
  const r = rig();
  r.settings.set("u1", ON);
  const track = trackOf("yyyyyyyyyyy");
  const res = resourceOf();
  r.recorder.observe("vc1", ["u1"]);
  r.recorder.handed({ track, startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  const id = r.recorder.playId ?? "";
  r.pass(30_000);
  res.playbackDuration = 30_000;
  r.recorder.finish({ reason: "shutdown" });

  r.at(11 * HOUR);
  const again = r.make();
  again.expectResume({ playId: id, itemKey: "yt:yyyyyyyyyyy" });
  const resumed = resourceOf();
  again.observe("vc1", ["u1"]);
  again.handed({ track: trackOf("yyyyyyyyyyy"), startOffsetMs: 30_000, resource: resumed, lengthMs: null }, { continued: true });
  r.pass(10_000);
  resumed.playbackDuration = 10_000;
  again.end("idle");
  const rows = r.mine("u1");
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0]?.playId, rows[0]?.heardMs, rows[0]?.endReason, rows[0]?.recordedFrom], [id, 40_000, "finished", 10 * HOUR]);
  assert.deepEqual(rows[0]?.extra.heard, [[0, 40_000]]);
});

test("서버 기록이 꺼져 있던 재생을 켠 뒤 이어 틀면 지금부터 새 서버 행을 연다", () => {
  const r = rig({ server: false });
  r.settings.set("u1", ON);
  const track = trackOf("zzzzzzzzzzz");
  const res = resourceOf();
  r.recorder.observe("vc1", ["u1"]);
  r.recorder.handed({ track, startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  const id = r.recorder.playId ?? "";
  r.pass(30_000);
  res.playbackDuration = 30_000;
  r.recorder.finish({ reason: "shutdown" });

  r.state.on = true;
  const again = r.make();
  again.expectResume({ playId: id, itemKey: "yt:zzzzzzzzzzz" });
  const resumed = resourceOf();
  again.observe("vc1", ["u1"]);
  again.handed({ track: trackOf("zzzzzzzzzzz"), startOffsetMs: 30_000, resource: resumed, lengthMs: null }, { continued: true });
  r.pass(10_000);
  resumed.playbackDuration = 10_000;
  again.end("idle");
  const [play] = r.last()?.plays ?? [];
  assert.equal(play?.playedMs, 10_000);
  assert.notEqual(play?.id, id);
  assert.equal(r.mine("u1")[0]?.heardMs, 40_000);
});

test("다른 플랫폼에서 요청한 곡의 재생 항목은 항목 키의 플랫폼으로 남고, 요청 측의 이름, 앨범 아트, 길이는 항목에 쓰지 않는다(앨범 아트는 재생의 요청 메타데이터에). 유튜브 영상이면 항목의 썸네일은 영상 ID로 만든다", () => {
  const r = rig();
  const res = resourceOf();
  const spotify = { id: "sp2", releaseDate: null, title: "Spotify 곡", artists: ["Spotify 가수"], album: null };
  r.recorder.handed({ track: trackOf("sssssssssss", { platform: "spotify", title: "Spotify 곡", artist: "Spotify 가수", thumbnail: "https://i.scdn.co/x", duration: 180, requestMeta: { spotify } }), startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  r.pass(1000);
  res.playbackDuration = 1000;
  r.recorder.end("idle");
  const item = r.last()?.items?.find((i) => i.key === "yt:sssssssssss");
  assert.deepEqual([item?.platform, item?.title, item?.uploader, item?.thumbnail, item?.lengthMs], ["youtube", null, null, "https://i.ytimg.com/vi/sssssssssss/mqdefault.jpg", null]);
  assert.deepEqual(r.last()?.plays?.[0]?.extra.request, { art: "https://i.scdn.co/x", spotify }, "재생 중 패널에 표시된 앨범 아트를 요청 메타데이터에 남긴다");

  const own = rig();
  const res2 = resourceOf();
  own.recorder.handed({ track: trackOf("ttttttttttt", { artist: "채널" }), startOffsetMs: 0, resource: res2, lengthMs: null }, { continued: false });
  own.pass(1000);
  res2.playbackDuration = 1000;
  own.recorder.end("idle");
  const mine = own.last()?.items?.[0];
  assert.deepEqual([mine?.platform, mine?.title, mine?.uploader, mine?.lengthMs], ["youtube", "곡 ttttttttttt", "채널", 200_000], "같은 플랫폼이면 곡 객체의 이름을 쓴다");
});

test("곡을 넣을 때 출처가 준 요청 메타데이터(requestMeta)는 재생의 extra.request로 남긴다", () => {
  const r = rig();
  const res = resourceOf();
  r.recorder.handed({ track: trackOf("rrrrrrrrrrr", { requestMeta: { spotify: { id: "sp1", releaseDate: "2003-06-02" } } }), startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  r.pass(1000);
  res.playbackDuration = 1000;
  r.recorder.end("idle");
  assert.deepEqual(r.last()?.plays?.[0]?.extra.request, { spotify: { id: "sp1", releaseDate: "2003-06-02" } });
});

const radioOf = () => trackOf("radio", { platform: "direct", pageUrl: "https://radio.test/stream", audioUrl: "https://radio.test/stream", requestKey: "https://radio.test/stream", isLive: true, duration: 0 });
const titleOf = (text: string, raw: Buffer | null = null) => ({ text, raw });

test("라디오: 제목이 바뀔 때마다 곡 구간을 열어 서버와 개인 기록에 청취 시간을 적고, 빈 제목은 구간을 닫는다", () => {
  const r = rig();
  r.settings.set("u1", ON);
  const track = radioOf();
  const res = resourceOf();
  r.recorder.observe("vc1", ["u1"]);
  // 리소스를 넘기기 전에 받은 제목은 넘길 때 함께 온다
  r.recorder.handed({ track, startOffsetMs: 0, resource: res, lengthMs: null, title: titleOf("가수 A - 곡 1") }, { continued: false });
  r.pass(40_000);
  res.playbackDuration = 40_000;
  r.recorder.titled(track, titleOf("가수 B - 곡 2"));
  r.recorder.titled(trackOf("other"), titleOf("다른 곡의 제목")); // 열린 재생의 곡이 아니다
  r.pass(50_000);
  res.playbackDuration = 90_000;
  r.recorder.titled(track, titleOf(""));
  r.pass(20_000);
  res.playbackDuration = 110_000;
  r.recorder.titled(track, titleOf("가수 B - 곡 2", Buffer.from("가수 B - 곡 2")));
  r.pass(10_000);
  res.playbackDuration = 120_000;
  // 끊겨 다시 연 라이브는 같은 재생이고, 같은 제목이면 구간을 잇는다
  const again = resourceOf();
  r.recorder.handed({ track, startOffsetMs: 0, resource: again, lengthMs: null, title: titleOf("가수 B - 곡 2") }, { continued: false, liveReopen: true });
  r.pass(5_000);
  again.playbackDuration = 5_000;
  r.recorder.end("stopped");

  const start = 10 * HOUR;
  const expected = [
    { title: "가수 A - 곡 1", at: start, heardMs: 40_000 },
    { title: "가수 B - 곡 2", at: start + 40_000, heardMs: 50_000 },
    { title: "가수 B - 곡 2", raw: Buffer.from("가수 B - 곡 2").toString("base64"), at: start + 110_000, heardMs: 15_000 },
  ];
  const batch = r.last();
  assert.deepEqual(batch?.plays?.[0]?.extra.segments, expected);
  assert.deepEqual(batch?.personal?.[0]?.extra.segments, expected);
  assert.deepEqual(
    (batch?.titles ?? []).map((t) => [t.target, t.text, t.source, t.itemKey === batch?.plays?.[0]?.itemKey]),
    [
      ["seg:가수 a - 곡 1", "가수 A - 곡 1", "radio", true],
      ["seg:가수 b - 곡 2", "가수 B - 곡 2", "radio", true],
    ],
  );
});

test("라디오: 아무도 듣지 않는 동안은 서버 구간을 만들지 않고, 개인 구간은 해당 사용자의 청취 시간만", () => {
  const r = rig();
  r.settings.set("u1", ON);
  const track = radioOf();
  const res = resourceOf();
  r.recorder.observe("vc1", []);
  r.recorder.handed({ track, startOffsetMs: 0, resource: res, lengthMs: null, title: titleOf("가수 - 곡") }, { continued: false });
  r.pass(30_000);
  res.playbackDuration = 30_000;
  r.recorder.observe("vc1", ["u1"]);
  r.pass(20_000);
  res.playbackDuration = 50_000;
  r.recorder.end("stopped");
  const batch = r.last();
  assert.deepEqual(batch?.plays?.[0]?.extra.segments, [{ title: "가수 - 곡", at: 10 * HOUR + 30_000, heardMs: 20_000 }]);
  assert.deepEqual(batch?.personal?.[0]?.extra.segments, [{ title: "가수 - 곡", at: 10 * HOUR + 30_000, heardMs: 20_000 }]);
});

test("라디오: 정시마다 쓸 때 이미 쓴 구간 제목은 다시 넣지 않는다", () => {
  const r = rig();
  const track = radioOf();
  const res = resourceOf();
  r.at(10 * HOUR + 50 * 60_000);
  r.recorder.observe("vc1", ["u1"]);
  r.recorder.handed({ track, startOffsetMs: 0, resource: res, lengthMs: null, title: titleOf("가수 - 곡") }, { continued: false });
  r.pass(20 * 60_000);
  res.playbackDuration = 20 * 60_000;
  writeHour([r.recorder], (batch) => r.writes.push(structuredClone(batch)));
  r.recorder.titled(track, titleOf("다음 가수 - 다음 곡"));
  r.pass(60_000);
  res.playbackDuration = 21 * 60_000;
  writeHour([r.recorder], (batch) => r.writes.push(structuredClone(batch)));
  assert.deepEqual(
    r.writes.map((w) => (w.titles ?? []).map((t) => t.text)),
    [["가수 - 곡"], ["다음 가수 - 다음 곡"]],
  );
});
