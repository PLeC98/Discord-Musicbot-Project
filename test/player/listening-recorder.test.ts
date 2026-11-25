// src/player/listening-recorder.ts: 넘긴 리소스의 playbackDuration을 따라 재생 하나의 시간, 듣는 사람, 정시 행, 끝을 적는다

import { test } from "node:test";
import assert from "node:assert/strict";
import { ListeningRecorder, writeHour } from "../../src/player/listening-recorder.ts";
import type { Batch, PlayRecord, HourRecord } from "../../src/store/listening.ts";
import type { QueuedTrack } from "../../src/player/track.ts";

const HOUR = 3_600_000;

function rig({ fail = false }: { fail?: number | boolean } = {}) {
  let now = 10 * HOUR;
  const writes: Batch[] = [];
  const stored = new Map<string, PlayRecord>();
  const storedHours = new Map<string, HourRecord[]>();
  let failing = fail;
  const recorder = new ListeningRecorder({
    guildId: "g1",
    isPublic: (id) => id !== "secret",
    recording: () => true,
    now: () => now,
    write: (batch) => {
      if (failing) throw new Error("잠김");
      writes.push(structuredClone(batch));
      for (const p of batch.plays ?? []) stored.set(p.id, structuredClone(p));
      for (const h of batch.hours ?? []) storedHours.set(h.playId, [...(storedHours.get(h.playId) ?? []).filter((o) => o.hour !== h.hour || o.channelId !== h.channelId), structuredClone(h)]);
    },
    readPlay: (id) => structuredClone(stored.get(id) ?? null),
    readHours: (id) => structuredClone(storedHours.get(id) ?? []),
  });
  return {
    recorder,
    writes,
    stored,
    at: (ms: number) => (now = ms),
    pass: (ms: number) => (now += ms),
    setFailing: (v: boolean) => (failing = v),
    last: () => writes.at(-1),
  };
}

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

test("아무도 없는 동안은 재생 시간만 늘고 들은 시간은 늘지 않는다", () => {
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
  const again = new ListeningRecorder({ guildId: "g1", isPublic: () => true, recording: () => true, now: () => 11 * HOUR, write: (b) => r.writes.push(structuredClone(b)), readPlay: (pid) => structuredClone(r.stored.get(pid) ?? null), readHours: () => [] });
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

test("서버 기록을 끄면 열린 재생과 쓰지 못한 행을 버리고, 꺼진 동안은 재생을 열지 않는다. 다시 켜면 지금 위치부터 새 재생을 연다", () => {
  let on = true;
  const writes: Batch[] = [];
  const recorder = new ListeningRecorder({ guildId: "g1", isPublic: () => true, recording: () => on, now: () => 10 * HOUR, write: (b) => writes.push(structuredClone(b)) });
  const track = trackOf("ppppppppppp");
  const res = resourceOf();
  recorder.observe("vc1", ["u1"]);
  recorder.handed({ track, startOffsetMs: 0, resource: res, lengthMs: null }, { continued: false });
  res.playbackDuration = 20_000;
  recorder.settle();

  on = false;
  recorder.discard();
  assert.equal(recorder.playId, null);
  res.playbackDuration = 50_000;
  recorder.handed({ track: trackOf("qqqqqqqqqqq"), startOffsetMs: 0, resource: resourceOf(), lengthMs: null }, { continued: false });
  assert.equal(recorder.playId, null, "꺼진 동안은 열지 않는다");
  recorder.end("idle");
  assert.equal(writes.length, 0);

  // 꺼진 채 넘긴 곡이 흐르는 중에 다시 켠다
  const next = resourceOf();
  recorder.handed({ track, startOffsetMs: 0, resource: next, lengthMs: null }, { continued: false });
  next.playbackDuration = 30_000;
  on = true;
  recorder.restart();
  assert.ok(recorder.playId);
  next.playbackDuration = 40_000;
  recorder.end("idle");
  const play = writes.at(-1)?.plays?.[0];
  assert.equal(play?.playedMs, 10_000, "켠 뒤의 시간만 센다");
  assert.deepEqual(play?.extra.heard, [[30_000, 40_000]]);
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
