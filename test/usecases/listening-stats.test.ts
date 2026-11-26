// src/usecases/listening-stats.ts, src/store/listening-query.ts(조회 워커): 서버 통계는 볼 수 있는 채널의 재생만, 서버의 시간대로.
// 내 통계는 그 사람의 기록만, 본인의 시간대로, 서버별로 거를 수 있다. 기록이 꺼졌거나 삭제를 기다리는 행은 세지 않는다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("listening-stats-");
const { closeStatsWorker } = await import("../../src/store/listening-query.ts");
after(async () => {
  await closeStatsWorker();
  store.close();
});
const listening = await import("../../src/store/listening.ts");
const guilds = await import("../../src/store/listening-guilds.ts");
const userSettings = await import("../../src/store/user-settings.ts");
const { guildStats, userStats } = await import("../../src/usecases/listening-stats.ts");
import type { PlayRecord } from "../../src/store/listening.ts";
import type { PersonalRecord } from "../../src/store/listening-personal.ts";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-11-26T12:00:00Z");
const START = Date.parse("2026-11-24T20:00:00Z"); // UTC 화요일 20시, 서울 수요일 5시

const playOf = (id: string, over: Partial<PlayRecord> = {}): PlayRecord => ({
  id,
  guildId: "g1",
  itemKey: `yt:${id}`,
  requestKey: null,
  kind: "track",
  startedAt: START,
  endedAt: START + 200_000,
  recordedFrom: START,
  playedMs: 200_000,
  heardMs: 200_000,
  audioLengthMs: 200_000,
  displayLengthMs: null,
  displayLengthSource: null,
  endPositionMs: 200_000,
  endReason: "finished",
  addedVia: "link",
  autoplayGenre: null,
  autoplaySource: null,
  loopMode: null,
  replayed: false,
  listeners: { start: 2, end: 2, over30s: 2, max: 2, joins: 0, leaves: 0, undetermined: 0 },
  extra: { heard: [[0, 200_000]] },
  ...over,
});
const hourOf = (playId: string, channelId: string, channelPublic = true) => ({ playId, hour: START, channelId, guildId: "g1", channelPublic, playedMs: 200_000, heardMs: 200_000, listenerMs: 400_000, togetherMs: 200_000 });
const itemOf = (key: string) => ({ key, platform: "youtube", title: `영상 ${key}`, uploader: "채널", uploaderId: "UC1", thumbnail: null, lengthMs: 200_000, kind: "track" as const, seenAt: START });
const personalOf = (userId: string, playId: string, guildId: string, over: Partial<PersonalRecord> = {}): PersonalRecord => ({ userId, playId, guildId, itemKey: `yt:${playId}`, requestKey: null, kind: "track", startedAt: START, endedAt: START + 200_000, recordedFrom: START, playedMs: 200_000, heardMs: 200_000, togetherMs: 100_000, audioLengthMs: 200_000, displayLengthMs: null, endPositionMs: 200_000, endReason: "finished", addedVia: null, mine: true, extra: { heard: [[0, 200_000]] }, ...over });

// 개인 기록은 기록 설정이 있는 사람의 것만 쓰인다. u3은 쓴 뒤에 설정이 없어진 사람(정리를 기다리는 행)
for (const user of ["u1", "u2", "u3"]) userSettings.setListening(user, { on: true, deletedAt: null });
listening.write({
  items: ["yt:pub", "yt:secret", "yt:gone", "yt:mixed", "yt:other", "yt:unplaced"].map(itemOf),
  plays: [playOf("pub"), playOf("secret"), playOf("gone"), playOf("mixed"), playOf("unplaced")],
  hours: [hourOf("pub", "vc-pub"), hourOf("secret", "vc-secret", false), hourOf("gone", "vc-gone"), hourOf("mixed", "vc-pub"), { ...hourOf("mixed", "vc-secret", false), hour: START + HOUR }],
  personal: [personalOf("u1", "pub", "g1"), personalOf("u1", "other", "g2", { startedAt: START - 10 * 24 * HOUR, recordedFrom: START - 10 * 24 * HOUR }), personalOf("u2", "secret", "g1"), personalOf("u3", "pub", "g1")],
  personalHours: [
    { userId: "u1", playId: "pub", hour: START, guildId: "g1", heardMs: 200_000, togetherMs: 100_000 },
    { userId: "u1", playId: "other", hour: START - 10 * 24 * HOUR, guildId: "g2", heardMs: 200_000, togetherMs: 0 },
    { userId: "u2", playId: "secret", hour: START, guildId: "g1", heardMs: 200_000, togetherMs: 0 },
    { userId: "u3", playId: "pub", hour: START, guildId: "g1", heardMs: 200_000, togetherMs: 0 },
  ],
});
userSettings.update("u3", { listening: null });

// 보는 사람: vc-secret을 볼 수 없다. vc-gone은 없어진 채널(기록 당시 공개)
const voice = (id: string) => ({ id, isVoiceBased: () => true });
const channels = new Map<string, object>([
  ["vc-pub", voice("vc-pub")],
  ["vc-secret", voice("vc-secret")],
  ["text", { id: "text", isVoiceBased: () => false }],
]);
const guild = { id: "g1", channels: { cache: channels } };
const viewer = {
  permissionsIn: (c: { id: string }) => {
    assert.notEqual(c.id, "text", "음성 채널이 아닌 채널");
    return { has: () => c.id !== "vc-secret" };
  },
};

test("서버 통계: 볼 수 없는 채널에서 들은 재생과, 그런 채널을 한 번이라도 거친 재생, 채널을 모르는 재생은 빠진다. 없어진 채널은 기록 당시 공개였으면 센다. 음성 채널이 아닌 채널의 권한은 보지 않는다", async () => {
  const r = await guildStats(guild as never, viewer as never, "all", NOW);
  assert.ok(r.ok);
  assert.deepEqual(r.stats.songs.map((s) => s.key).sort(), ["item:yt:gone", "item:yt:pub"]);
  assert.deepEqual([r.stats.summary.plays, r.stats.summary.heardMs, r.stats.summary.avgListeners], [2, 400_000, 2]);
  assert.equal(r.recording, true);
});

test("기간 전에 시작한 긴 방송: 기간 안의 시간만 세고, 기간 전에 볼 수 없는 채널을 거쳤으면 빠진다", async () => {
  const early = START - 3 * 24 * HOUR;
  listening.write({
    items: [itemOf("yt:radio"), itemOf("yt:radio2")],
    plays: [playOf("radio", { kind: "live", startedAt: early, recordedFrom: early, audioLengthMs: null }), playOf("radio2", { kind: "live", startedAt: early, recordedFrom: early, audioLengthMs: null })],
    hours: [
      { ...hourOf("radio", "vc-pub"), hour: early },
      { ...hourOf("radio", "vc-pub"), hour: START + 2 * HOUR },
      { ...hourOf("radio2", "vc-secret", false), hour: early },
      { ...hourOf("radio2", "vc-pub"), hour: START + 2 * HOUR },
    ],
  });
  const r = await guildStats(guild as never, viewer as never, "week", NOW);
  assert.ok(r.ok);
  assert.deepEqual(
    r.stats.broadcasts.map((b) => [b.key, b.plays, b.heardMs]),
    [["live:youtube:UC1:영상ytradio", 0, 200_000]],
  );
});

test("서버 통계는 서버의 시간대로 기간과 분포를 낸다", async () => {
  guilds.setTimeZone("g1", "Asia/Seoul");
  try {
    const r = await guildStats(guild as never, viewer as never, "week", NOW);
    assert.ok(r.ok);
    assert.equal(r.timeZone, "Asia/Seoul");
    assert.equal(r.from, Date.parse("2026-11-22T15:00:00Z"));
    assert.equal(r.stats.weekHours[2 * 24 + 5], 400_000, "서울 수요일 5시");
  } finally {
    guilds.setTimeZone("g1", null);
  }
});

test("서버 기록을 끄면 삭제가 끝나기 전에도 빈 통계", async () => {
  guilds.setEnabled("g9", false);
  const r = await guildStats({ id: "g9", channels: { cache: new Map() } } as never, viewer as never, "all", NOW);
  assert.ok(r.ok);
  assert.deepEqual([r.recording, r.stats.summary.plays], [false, 0]);
});

test("내 통계: 그 사람의 기록만, 서버별로 거르고, 들은 서버 목록을 준다. 기록 설정이 없으면 빈 통계", async () => {
  assert.deepEqual(await userStats("u3", "all", null, NOW).then((r) => r.ok && [r.recording, r.stats.summary.plays]), [false, 0], "기록 설정이 없으면 남은 행이 있어도 세지 않는다");
  const all = await userStats("u1", "all", null, NOW);
  assert.ok(all.ok);
  assert.deepEqual([all.stats.summary.plays, all.stats.summary.days, all.stats.mine.length, all.guilds.sort()], [2, 2, 2, ["g1", "g2"]]);
  const one = await userStats("u1", "all", "g2", NOW);
  assert.ok(one.ok);
  assert.deepEqual(
    one.stats.songs.map((s) => s.key),
    ["item:yt:other"],
  );
  const week = await userStats("u1", "week", null, NOW);
  assert.ok(week.ok);
  assert.equal(week.stats.summary.plays, 1, "이번 주 밖의 재생은 빠진다");
  userSettings.setListening("u1", { on: false, deletedAt: START + 1 });
  const deleted = await userStats("u1", "all", null, NOW);
  assert.ok(deleted.ok);
  assert.deepEqual([deleted.recording, deleted.stats.summary.plays], [false, 0], "삭제 시각보다 앞서 기록을 시작한 행은 삭제를 기다리는 동안에도 세지 않고, /privacy처럼 꺼짐이다");
});
