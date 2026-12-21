// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/listening-stats.ts, src/store/listening-query.ts: 서버 통계와 내 통계가 볼 수 있는 기록만, 맞는 시간대로 집계한다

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

test("서버 통계: 볼 수 없는 채널에서 들은 재생과, 그런 채널을 한 번이라도 거친 재생, 채널을 모르는 재생은 빠진다. 없어진 채널은 기록 당시 공개였으면 집계한다. 음성 채널이 아닌 채널의 권한은 보지 않는다", async () => {
  const r = await guildStats(guild as never, viewer as never, "all", NOW);
  assert.ok(r.ok);
  assert.deepEqual(r.stats.songs.map((s) => s.key).sort(), ["item:yt:gone", "item:yt:pub"]);
  assert.deepEqual([r.stats.summary.plays, r.stats.summary.heardMs, r.stats.summary.avgListeners], [2, 400_000, 2]);
  assert.equal(r.recording, true);
});

test("기간 전에 시작한 긴 방송: 기간 안의 시간만 집계하고, 기간 전에 볼 수 없는 채널을 거쳤으면 빠진다", async () => {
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

test("내 통계: 해당 사용자의 기록만, 서버별로 거르고, 들은 서버 목록을 준다. 기록 설정이 없으면 빈 통계", async () => {
  assert.deepEqual(await userStats("u3", "all", null, NOW).then((r) => r.ok && [r.recording, r.stats.summary.plays]), [false, 0], "기록 설정이 없으면 남은 행이 있어도 집계하지 않는다");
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
  assert.deepEqual([deleted.recording, deleted.stats.summary.plays], [false, 0], "삭제 시각보다 앞서 기록을 시작한 행은 삭제 대기 중에도 집계하지 않고, /privacy처럼 꺼짐 상태다");
});

test("내 통계: 곡 도중 기록을 사용 중지했다가 다시 켜 둘로 나뉜 개인 기록은 한 번 들은 것으로 세고 들은 시간은 더한다", async () => {
  userSettings.setListening("u-split", { on: true, deletedAt: null });
  const piece = (playId: string, recordedFrom: number, heardMs: number, endReason: PersonalRecord["endReason"], heard: Array<[number, number]>) => personalOf("u-split", playId, "g1", { itemKey: "yt:split", recordedFrom, playedMs: 200_000, heardMs, endReason, extra: { heard } });
  listening.write({
    items: [itemOf("yt:split")],
    personal: [piece("split-a", START, 60_000, "paused", [[0, 60_000]]), piece("split-b", START + 90_000, 110_000, "finished", [[90_000, 200_000]])],
    personalHours: [
      { userId: "u-split", playId: "split-a", hour: START, guildId: "g1", heardMs: 60_000, togetherMs: 0 },
      { userId: "u-split", playId: "split-b", hour: START, guildId: "g1", heardMs: 110_000, togetherMs: 0 },
    ],
  });
  const r = await userStats("u-split", "all", null, NOW);
  assert.ok(r.ok);
  assert.deepEqual([r.stats.summary.plays, r.stats.summary.heardMs], [1, 170_000]);
  assert.deepEqual(
    r.stats.songs.map((s) => [s.key, s.plays]),
    [["item:yt:split", 1]],
  );
});

test("조회 워커가 곡 정보의 장르와 발매 연도를 읽어 분포를 낸다(확인된 곡의 절반 넘게 값이 있을 때)", async () => {
  const { listeningDb } = await import("../../src/store/listening-db.ts");
  const put = listeningDb.get().prepare("INSERT OR REPLACE INTO track_info (target, kind, artists, title, evidence, evidence_source, song_key, genres, release_year, rule_version, judged_at) VALUES (?, 'song', ?, ?, 'confirmed', 'card', ?, ?, ?, 6, 0)");
  put.run("yt:pub", JSON.stringify(["가수 A"]), "곡 A", "가수 a\u0000곡 a", JSON.stringify([{ name: "j-rock", count: 3, source: "musicbrainz" }]), 2016);
  put.run("yt:gone", JSON.stringify(["가수 B"]), "곡 B", "가수 b\u0000곡 b", JSON.stringify([]), null);
  try {
    const r = await guildStats(guild as never, viewer as never, "all", NOW);
    assert.ok(r.ok);
    assert.deepEqual([r.stats.genres?.shares.map((s) => s.key), r.stats.genres?.coverage, r.stats.decades?.shares.map((s) => s.key)], [undefined, undefined, undefined], "확인된 곡 둘 중 하나만 값이 있으면(절반) 숨긴다");
    put.run("yt:gone", JSON.stringify(["가수 B"]), "곡 B", "가수 b\u0000곡 b", JSON.stringify([{ name: "k-pop", count: 1, source: "musicbrainz" }]), 2021);
    const full = await guildStats(guild as never, viewer as never, "all", NOW);
    assert.ok(full.ok);
    assert.deepEqual(
      [full.stats.genres?.shares.map((s) => s.key).sort(), full.stats.decades?.shares.map((s) => s.key)],
      [
        ["jpop", "kpop"],
        ["2010", "2020"],
      ],
    );
  } finally {
    listeningDb.get().prepare("DELETE FROM track_info WHERE target IN ('yt:pub', 'yt:gone')").run();
  }
});

test("조회 워커가 라디오 재생의 곡 구간과 그 제목의 곡 정보를 읽어 곡 목록과 방송 줄에 넣는다", async () => {
  const { listeningDb } = await import("../../src/store/listening-db.ts");
  const segments = [{ title: "Aimer - 残響散歌", at: START, heardMs: 120_000 }];
  listening.write({
    items: [{ ...itemOf("dl:radio"), platform: "direct", title: "Radio X", lengthMs: null }],
    plays: [playOf("station", { itemKey: "dl:radio", kind: "radio", extra: { segments } })],
    hours: [hourOf("station", "vc-pub")],
    titles: [{ target: "seg:aimer - 残響散歌", text: "Aimer - 残響散歌", source: "radio", itemKey: "dl:radio", seenAt: START }],
  });
  listeningDb
    .get()
    .prepare("INSERT OR REPLACE INTO track_info (target, kind, artists, title, evidence, evidence_source, song_key, rule_version, judged_at) VALUES (?, 'song', ?, ?, 'confirmed', 'radio-title', ?, 7, 0)")
    .run("seg:aimer - 残響散歌", JSON.stringify(["Aimer"]), "残響散歌", "aimer\u0000残響散歌");
  try {
    const r = await guildStats(guild as never, viewer as never, "all", NOW);
    assert.ok(r.ok);
    const station = r.stats.broadcasts.find((b) => b.title === "Radio X");
    assert.deepEqual(
      station?.songs?.map((s) => [s.title, s.plays, s.heardMs]),
      [["残響散歌", 1, 120_000]],
    );
    assert.ok(r.stats.artists.some((a) => a.title === "Aimer"));
  } finally {
    listeningDb.get().prepare("DELETE FROM track_info WHERE target = 'seg:aimer - 残響散歌'").run();
  }
});

test("조회 워커가 앨범 통째 영상의 챕터를 영상의 열쇠로 찾아 그 가수의 곡으로 넣고, 같은 곡의 다른 영상과 합친다", async () => {
  const { listeningDb } = await import("../../src/store/listening-db.ts");
  const chapters = [
    { start: 0, end: 100, title: "01. 새벽" },
    { start: 100, end: 200, title: "02. 바람" },
  ];
  listening.write({
    items: [{ ...itemOf("yt:album"), title: "하늘빛 - 새벽 (Full Album)", lengthMs: 200_000 }, itemOf("yt:dawn")],
    plays: [playOf("album", { itemKey: "yt:album" }), playOf("dawn", { itemKey: "yt:dawn" })],
    hours: [hourOf("album", "vc-pub"), hourOf("dawn", "vc-pub")],
  });
  listening.putAudioMeta({ ...itemOf("yt:album"), title: "하늘빛 - 새벽 (Full Album)" }, { v: 3, title: "하늘빛 - 새벽 (Full Album)", chapters }, "yt-dlp", START);
  const put = listeningDb.get().prepare("INSERT OR REPLACE INTO track_info (target, kind, artists, title, evidence, evidence_source, song_key, album, rule_version, judged_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 7, 0)");
  const targets = ["yt:album", "yt:dawn", "seg:album:yt:album:새벽", "seg:album:yt:album:바람"];
  put.run("yt:album", "mix", JSON.stringify(["하늘빛"]), null, "none", null, null, "새벽");
  put.run("yt:dawn", "song", JSON.stringify(["하늘빛"]), "새벽", "confirmed", "title-channel", "하늘빛\u0000새벽", null);
  put.run("seg:album:yt:album:새벽", "song", JSON.stringify(["하늘빛"]), "새벽", "confirmed", "album", "하늘빛\u0000새벽", null);
  put.run("seg:album:yt:album:바람", "song", JSON.stringify(["하늘빛"]), "바람", "confirmed", "album", "하늘빛\u0000바람", null);
  try {
    const r = await guildStats(guild as never, viewer as never, "all", NOW);
    assert.ok(r.ok);
    const song = (title: string) => r.stats.songs.find((s) => s.title === title && s.artists.includes("하늘빛"));
    assert.equal(song("새벽")?.plays, 2, "앨범의 챕터와 따로 올린 같은 곡이 한 줄로 합쳐진다");
    assert.equal(song("바람")?.plays, 1);
    assert.ok(
      r.stats.broadcasts.some((b) => b.title === "하늘빛 - 새벽 (Full Album)"),
      "앨범 영상 자체는 방송 목록",
    );
  } finally {
    for (const target of targets) listeningDb.get().prepare("DELETE FROM track_info WHERE target = ?").run(target);
  }
});

test("정해진 월의 통계: 그 달의 재생만 집계하고, 끝나지 않은 달은 지금까지(to 없음), 기록이 있는 기간을 알려 준다", async () => {
  const november = await guildStats(guild as never, viewer as never, { kind: "month", y: 2026, m: 11 }, NOW);
  assert.ok(november.ok);
  assert.equal(november.period, "month:2026-11");
  assert.equal(november.to, null, "11월은 아직 끝나지 않았다");
  assert.ok(november.stats.summary.plays > 0);
  assert.ok(november.available.includes("month:2026-11"));
  const october = await guildStats(guild as never, viewer as never, { kind: "month", y: 2026, m: 10 }, NOW);
  assert.ok(october.ok);
  assert.equal(october.stats.summary.plays, 0, "10월에는 재생이 없다");
  assert.ok(october.to !== null && october.to <= NOW, "끝난 달은 끝이 있다");
});
