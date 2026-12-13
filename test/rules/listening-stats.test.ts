// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/listening-stats.ts: 통계의 집계. 시간은 재생 시간 행의 날에, 횟수는 시작한 날에 집계한다. 유효 재생, 재생 완료, 목록 넷, 분포, 내 통계의 필드

import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregate, completed, heardKeysOf, type StatHour, type StatInfo, type StatItem, type StatPlay } from "../../src/rules/listening-stats.ts";
import { clockOf } from "../../src/rules/local-clock.ts";

const HOUR = 3_600_000;
const T0 = Date.parse("2026-11-23T00:00:00Z"); // 월요일 0시(UTC)

const play = (id: string, over: Partial<StatPlay> = {}): StatPlay => ({
  id,
  itemKey: `yt:${id}`,
  kind: "track",
  startedAt: T0,
  playedMs: 200_000,
  heardMs: 200_000,
  lengthMs: 200_000,
  endReason: "finished",
  addedVia: "link",
  requestKey: null,
  mine: false,
  heard: [[0, 200_000]],
  skipped: [],
  request: null,
  ...over,
});
const hour = (playId: string, over: Partial<StatHour> = {}): StatHour => ({ playId, hour: T0, heardMs: 200_000, listenerMs: 400_000, togetherMs: 200_000, ...over });
const item = (key: string, over: Partial<StatItem> = {}): StatItem => ({ key, platform: "youtube", title: `영상 ${key}`, uploader: "채널", uploaderId: "UC1", thumbnail: `https://i/${key}`, info: null, ...over });
const song = (artists: string[], title: string) => ({ kind: "song", artists, title, songKey: `${artists.join("|").toLowerCase()}\u0000${title.toLowerCase()}`, confirmed: true });
const run = (plays: StatPlay[], hours: StatHour[], items: StatItem[], { from = null as number | null, zone = "UTC", personal = false } = {}) => aggregate({ plays, hours, items: new Map(items.map((i) => [i.key, i])), from, clock: clockOf(zone), personal });

test("재생 완료: 들은 위치 구간이 건너뛴 구간을 뺀 길이의 90%를 덮어야 한다. 라이브와 라디오, 길이를 모르는 재생은 판정하지 않는다", () => {
  assert.equal(completed(play("a", { heard: [[0, 180_000]] })), true);
  assert.equal(completed(play("a", { heard: [[0, 170_000]] })), false);
  assert.equal(completed(play("a", { heard: [[0, 150_000]], skipped: [[150_000, 200_000]] })), true, "SponsorBlock으로 건너뛴 끝은 빼고 본다");
  assert.equal(
    completed(
      play("a", {
        heard: [
          [150_000, 200_000],
          [150_000, 200_000],
          [150_000, 200_000],
          [150_000, 200_000],
        ],
      }),
    ),
    false,
    "같은 구간을 되풀이해 들어도 한 번만 집계한다",
  );
  for (const p of [play("a", { kind: "live" }), play("a", { kind: "radio" }), play("a", { lengthMs: null })]) assert.equal(completed(p), null);
});

test("요약: 시간은 한 명 이상 듣던 시간, 횟수는 30초 넘게 듣거나 끝까지 들은 재생, 평균 동시 청취자는 듣던 사람 시간 합 / 청취 시간", () => {
  const plays = [play("a"), play("b", { heardMs: 20_000, heard: [[0, 20_000]], endReason: "skipped" }), play("c", { lengthMs: 25_000, playedMs: 25_000, heardMs: 25_000, heard: [[0, 25_000]] })];
  const hours = [hour("a"), hour("b", { heardMs: 20_000, listenerMs: 20_000, togetherMs: 0 }), hour("c", { heardMs: 25_000, listenerMs: 25_000, togetherMs: 0 })];
  const s = run(plays, hours, [item("yt:a"), item("yt:b"), item("yt:c")]);
  assert.deepEqual([s.summary.heardMs, s.summary.plays, s.summary.togetherMs], [245_000, 2, 200_000], "20초 듣고 넘긴 재생은 집계하지 않고, 25초짜리 곡을 끝까지 들은 것은 집계한다");
  assert.equal(s.summary.avgListeners, 445_000 / 245_000);
});

test("아무도 듣지 않는 채로 끝까지 재생된 곡은 집계하지 않는다(서버의 위치 구간은 듣는 사람이 없어도 늘어난다)", () => {
  const s = run([play("alone", { heardMs: 0 }), play("short", { lengthMs: 25_000, playedMs: 25_000, heardMs: 10_000, heard: [[0, 25_000]] })], [hour("alone", { heardMs: 0 }), hour("short", { heardMs: 10_000 })], [item("yt:alone"), item("yt:short")]);
  assert.equal(s.summary.plays, 0, "짧은 곡도 재생 시간의 90% 이상을 누군가 들어야 끝까지 들은 것");
});

test("기간: 기간 전에 시작한 재생은 시간만, 기간 안의 재생 시간 행만 집계한다", () => {
  const from = T0 + 2 * HOUR;
  const plays = [play("long", { startedAt: T0 + HOUR, kind: "live", lengthMs: null }), play("in", { startedAt: T0 + 3 * HOUR })];
  const hours = [hour("long", { hour: T0 + HOUR, heardMs: 3_600_000 }), hour("long", { hour: T0 + 2 * HOUR, heardMs: 3_600_000 }), hour("in", { hour: T0 + 3 * HOUR })];
  const s = run(plays, hours, [item("yt:long"), item("yt:in")], { from });
  assert.deepEqual([s.summary.heardMs, s.summary.plays], [3_800_000, 1]);
  assert.deepEqual(
    s.broadcasts.map((e) => [e.key, e.plays, e.heardMs]),
    [["live:youtube:UC1:영상ytlong", 0, 3_600_000]],
  );
});

test("요일과 시 분포, 들은 날은 받은 시간대로 낸다", () => {
  const plays = [play("a", { startedAt: T0 + 20 * HOUR })];
  const hours = [hour("a", { hour: T0 + 20 * HOUR })];
  const utc = run(plays, hours, [item("yt:a")]);
  const seoul = run(plays, hours, [item("yt:a")], { zone: "Asia/Seoul" });
  assert.equal(utc.weekHours[0 * 24 + 20], 200_000, "UTC 월요일 20시");
  assert.equal(seoul.weekHours[1 * 24 + 5], 200_000, "서울 화요일 5시");
});

test("목록: 가수가 확인된 곡은 같은 곡끼리 합치고 가수 목록에 넣는다. 확인되지 않은 것은 영상 하나씩, 올린 사람의 채널 목록에 넣는다", () => {
  const plays = [play("a"), play("b"), play("c"), play("d")];
  const hours = plays.map((p) => hour(p.id));
  const items = [item("yt:a", { info: song(["Aimer"], "残響散歌") }), item("yt:b", { uploader: "다른 채널", uploaderId: "UC2", info: song(["Aimer"], "残響散歌") }), item("yt:c"), item("yt:d")];
  const s = run(plays, hours, items);
  assert.deepEqual(
    s.songs.map((e) => [e.key, e.plays, e.title, e.confirmed]),
    [
      ["song:aimer\u0000残響散歌", 2, "残響散歌", true],
      ["item:yt:c", 1, "영상 yt:c", false],
      ["item:yt:d", 1, "영상 yt:d", false],
    ],
  );
  assert.deepEqual(
    s.artists.map((e) => [e.title, e.plays]),
    [["Aimer", 2]],
  );
  assert.deepEqual(
    s.channels.map((e) => [e.title, e.plays, e.days]),
    [["채널", 2, 1]],
    "확인된 곡을 올린 채널은 채널 목록에 들어가지 않는다",
  );
});

test("방송: 라이브와 라디오는 곡 목록에 들어가지 않는다. 다시 시작한 유튜브 라이브는 날짜를 뗀 제목과 채널로 합친다", () => {
  const plays = [play("l1", { kind: "live", lengthMs: null }), play("l2", { kind: "live", lengthMs: null, startedAt: T0 + 24 * HOUR }), play("r", { kind: "radio", lengthMs: null, itemKey: "dl:r" })];
  const hours = [hour("l1"), hour("l2", { hour: T0 + 24 * HOUR }), hour("r", { heardMs: 50_000 })];
  const s = run(plays, hours, [item("yt:l1", { title: "DECO*27 - MV STATION 2026-11-23 06:34" }), item("yt:l2", { title: "DECO*27 - MV STATION 2026-11-24 07:00" }), item("dl:r", { platform: "direct", title: "라디오", uploader: null, uploaderId: null })]);
  assert.deepEqual([s.songs.length, s.broadcasts.length], [0, 2]);
  assert.deepEqual([s.broadcasts[0]?.heardMs, s.broadcasts[0]?.days], [400_000, 2]);
  assert.deepEqual(
    s.sources.map((x) => x.key),
    ["youtube", "radio"],
  );
});

test("출처: Spotify 링크로 넣어 유튜브에서 재생한 것은 따로 집계한다. 자동재생 곡의 청취 시간", () => {
  const plays = [play("a", { requestKey: "https://open.spotify.com/track/x" }), play("b", { addedVia: "autoplay" })];
  const s = run(plays, [hour("a"), hour("b", { heardMs: 100_000 })], [item("yt:a"), item("yt:b")]);
  assert.deepEqual(
    s.sources.map((x) => [x.key, x.heardMs, x.plays]),
    [
      ["spotify", 200_000, 1],
      ["youtube", 100_000, 1],
    ],
  );
  assert.equal(s.autoplayMs, 100_000);
});

test("끝까지 들은 비율은 유효 재생이 5번 넘는 곡만", () => {
  const plays = Array.from({ length: 6 }, (_, i) => play(`a${i}`, { itemKey: "yt:a", heard: i === 0 ? [[0, 10_000]] : [[0, 200_000]], heardMs: i === 0 ? 40_000 : 200_000 }));
  const five = plays.slice(1);
  const items = [item("yt:a")];
  assert.equal(
    run(
      five,
      five.map((p) => hour(p.id)),
      items,
    ).completed.length,
    0,
  );
  const s = run(
    plays,
    plays.map((p) => hour(p.id)),
    items,
  );
  assert.deepEqual(
    s.completed.map((e) => [e.key, e.completedPlays, e.rate]),
    [["item:yt:a", 5, 5 / 6]],
  );
});

test("내 통계: 들은 날 수, 가장 길게 연속으로 들은 날, 내가 넣은 곡, 재생 전체를 함께 들었으면 30초 미만이어도 한 번", () => {
  const plays = [play("d1", { mine: true }), play("d2", { startedAt: T0 + 24 * HOUR, heardMs: 10_000, playedMs: 10_000, heard: [[0, 10_000]], endReason: "skipped" }), play("d4", { startedAt: T0 + 72 * HOUR, mine: true, heardMs: 20_000, heard: [[0, 20_000]], endReason: "skipped" })];
  const hours = [hour("d1", { listenerMs: 0, togetherMs: 50_000 }), hour("d2", { hour: T0 + 24 * HOUR, heardMs: 10_000 }), hour("d4", { hour: T0 + 72 * HOUR, heardMs: 20_000, togetherMs: 0 })];
  const s = run(
    plays,
    hours,
    plays.map((p) => item(p.itemKey)),
    { personal: true },
  );
  assert.deepEqual([s.summary.days, s.summary.longestStreak, s.summary.plays, s.summary.avgListeners], [3, 2, 2, null]);
  assert.deepEqual(
    s.mine.map((e) => [e.key, e.plays]),
    [
      ["item:yt:d1", 1],
      ["item:yt:d4", 0],
    ],
  );
});

test("장르, 연대 분포: 가수가 확인된 곡의 청취 시간 중 값이 있는 것이 절반을 넘을 때만 보이고, 장르는 크기순(기타는 끝), 연대는 시간순이다", () => {
  const tagged = (key: string, genre: string | null, year: number | null) => item(key, { info: { ...song([key], key), genre, year } });
  const plays = [play("a"), play("b"), play("c"), play("d"), play("e")];
  const hours = [hour("a", { heardMs: 300_000 }), hour("b"), hour("c"), hour("d"), hour("e", { heardMs: 100_000 })];
  // a(기타, 1985), b(rock, 2003), c(rock, 1999), d(값 없음), e: 확인되지 않은 영상(분모에 들지 않는다)
  const items = [tagged("yt:a", "other", 1985), tagged("yt:b", "rock", 2003), tagged("yt:c", "rock", 1999), tagged("yt:d", null, null), item("yt:e")];
  const s = run(plays, hours, items);
  assert.deepEqual(
    s.genres?.shares.map((x) => [x.key, x.heardMs, x.plays]),
    [
      ["rock", 400_000, 2],
      ["other", 300_000, 1],
    ],
  );
  assert.equal(s.genres?.coverage, 700_000 / 900_000);
  assert.deepEqual(
    s.decades?.shares.map((x) => x.key),
    ["1980", "1990", "2000"],
  );
  // 값이 있는 것이 절반 이하면 숨긴다
  const sparse = run([play("a"), play("d")], [hour("a"), hour("d")], [tagged("yt:a", "rock", 2003), tagged("yt:d", null, null)]);
  assert.deepEqual([sparse.genres, sparse.decades], [null, null]);
});

test("곡 구간: 라디오에서 30초 넘게 들은 구간을 곡 한 번으로 집계한다. 확인된 곡은 곡과 가수, 분포에, 후보는 받은 제목과 방송 이름으로. 방송 줄에 그 안에서 들은 곡", () => {
  const radio = item("dl:radio", { platform: "direct", title: "Radio X", uploader: null, uploaderId: null, thumbnail: null, info: { kind: "broadcast", artists: [], title: null, songKey: null, confirmed: false } });
  const segments = [
    { title: "Aimer - 残響散歌", at: T0, heardMs: 180_000 },
    { title: "Aimer - 残響散歌", at: T0 + 400_000, heardMs: 20_000 },
    { title: "Radio X", at: T0 + 500_000, heardMs: 60_000 },
    { title: "Someone - Unknown Song", at: T0 + 600_000, heardMs: 90_000 },
    { title: "광고 시간", at: T0 + 700_000, heardMs: 60_000 },
    { title: "Aimer - 残響散歌", at: T0 + 800_000, heardMs: 100_000 },
  ];
  const infos = new Map([
    ["Aimer - 残響散歌", { ...song(["Aimer"], "残響散歌"), genre: "jpop", year: 2022 }],
    ["Someone - Unknown Song", { kind: "song", artists: ["Someone"], title: "Unknown Song", songKey: "someone|unknown song", confirmed: false }],
    ["광고 시간", { kind: "unknown", artists: [], title: "광고 시간", songKey: null, confirmed: false }],
  ]);
  const p = play("r", { itemKey: "dl:radio", kind: "radio", lengthMs: null, playedMs: 1_000_000, heardMs: 1_000_000, heard: [], segments });
  const s = aggregate({ plays: [p], hours: [hour("r", { heardMs: 1_000_000 })], items: new Map([[radio.key, radio]]), segments: infos, from: null, clock: clockOf("UTC"), personal: false });
  const aimer = s.songs.find((e) => e.title === "残響散歌");
  assert.deepEqual([aimer?.plays, aimer?.heardMs, aimer?.confirmed], [2, 280_000, true], "20초 구간은 집계하지 않는다");
  assert.deepEqual(
    s.artists.map((a) => [a.title, a.plays]),
    [["Aimer", 2]],
  );
  const candidate = s.songs.find((e) => !e.confirmed);
  assert.deepEqual([candidate?.title, candidate?.uploader, candidate?.plays], ["Someone - Unknown Song", "Radio X", 1], "후보는 받은 제목과 방송 이름");
  assert.equal(s.songs.length, 2, "방송 이름과 같은 제목, 곡으로 읽지 못한 제목은 집계하지 않는다");
  assert.deepEqual(
    s.broadcasts[0]?.songs?.map((e) => [e.title, e.plays]),
    [
      ["残響散歌", 2],
      ["Someone - Unknown Song", 1],
    ],
  );
  assert.deepEqual(
    s.genres?.shares.map((g) => [g.key, g.heardMs]),
    [["jpop", 280_000]],
    "확인된 구간의 곡은 장르 분포에도 들어간다",
  );
  assert.equal(s.completed.length, 0);

  const later = aggregate({ plays: [p], hours: [hour("r", { heardMs: 1_000_000 })], items: new Map([[radio.key, radio]]), segments: infos, from: T0 + 300_000, clock: clockOf("UTC"), personal: false });
  assert.equal(later.songs.find((e) => e.title === "残響散歌")?.plays, 1, "기간 앞에 들은 구간은 집계하지 않는다");
});

test("곡 구간: 믹스는 들은 위치 구간과 챕터가 겹친 시간으로 챕터마다 집계하고, 믹스 자체는 방송 목록에 들어간다", () => {
  const chapters = [
    { start: 0, end: 200_000, title: "Ado - 唱" },
    { start: 200_000, end: 400_000, title: "Eve - 廻廻奇譚" },
    { start: 400_000, end: 600_000, title: "LiSA - 紅蓮華" },
  ];
  const mix = item("yt:mix", { title: "애니 노래 모음", info: { kind: "mix", artists: [], title: null, songKey: null, confirmed: false }, chapters });
  const infos = new Map(chapters.map((c) => [c.title, song([c.title.split(" - ")[0] ?? ""], c.title.split(" - ")[1] ?? "")]));
  // 첫 챕터는 다 듣고, 둘째는 20초, 셋째는 위치를 옮겨 40초
  const p = play("m", {
    itemKey: "yt:mix",
    lengthMs: 600_000,
    playedMs: 260_000,
    heardMs: 260_000,
    heard: [
      [0, 220_000],
      [500_000, 540_000],
    ],
  });
  const s = aggregate({ plays: [p], hours: [hour("m", { heardMs: 260_000 })], items: new Map([[mix.key, mix]]), segments: infos, from: null, clock: clockOf("UTC"), personal: false });
  assert.deepEqual(
    s.songs.map((e) => [e.title, e.heardMs]),
    [
      ["唱", 200_000],
      ["紅蓮華", 40_000],
    ],
  );
  assert.deepEqual([s.broadcasts[0]?.title, s.broadcasts[0]?.songs?.length, s.channels.length], ["애니 노래 모음", 2, 0]);
});

test("들은 곡과 가수의 열쇠: 곡 줄과 방송 줄, 확인된 가수에 더해 30초 넘게 들은 곡 구간의 곡과 가수를 집계와 같은 열쇠로 낸다", () => {
  const chapters = [
    { start: 0, end: 200_000, title: "Ado - 唱" },
    { start: 200_000, end: 400_000, title: "Eve - 廻廻奇譚" },
  ];
  const mix = item("yt:mix", { title: "애니 노래 모음", info: { kind: "mix", artists: [], title: null, songKey: null, confirmed: false }, chapters });
  const radio = item("dl:radio", { platform: "direct", title: "Radio X" });
  const items = new Map([item("yt:a", { info: song(["Aimer"], "残響散歌") }), item("yt:v"), mix, radio].map((i) => [i.key, i]));
  const infos = new Map<string, StatInfo>([
    ["Ado - 唱", song(["Ado"], "唱")],
    ["Eve - 廻廻奇譚", song(["Eve"], "廻廻奇譚")],
    ["LiSA - 紅蓮華", song(["LiSA"], "紅蓮華")],
    ["Unknown - Song", { kind: "song", artists: ["Unknown"], title: "Song", songKey: null, confirmed: false }],
  ]);
  const plays = [
    play("a", { itemKey: "yt:a" }),
    play("v", { itemKey: "yt:v" }),
    // 첫 챕터만 30초 넘게 들었다
    play("m", { itemKey: "yt:mix", heard: [[0, 220_000]] }),
    play("r", {
      itemKey: "dl:radio",
      kind: "radio",
      lengthMs: null,
      heard: [],
      segments: [
        { title: "LiSA - 紅蓮華", at: T0, heardMs: 120_000 },
        { title: "Unknown - Song", at: T0 + 120_000, heardMs: 100_000 },
        { title: "Ado - 唱", at: T0 + 220_000, heardMs: 20_000 },
      ],
    }),
  ];
  const keys = heardKeysOf(plays, items, infos);
  assert.deepEqual([...keys.songs].sort(), ["item:dl:radio", "item:yt:mix", "item:yt:v", "seg:unknownsong", "song:ado\u0000唱", "song:aimer\u0000残響散歌", "song:lisa\u0000紅蓮華"].sort());
  assert.deepEqual([...keys.artists].sort(), ["artist:ado", "artist:aimer", "artist:lisa"], "확인되지 않은 구간의 이름은 가수 줄이 아니다");
  const s = aggregate({ plays, hours: plays.map((p) => hour(p.id)), items, segments: infos, from: null, clock: clockOf("UTC"), personal: false });
  for (const e of [...s.songs, ...s.broadcasts]) assert.ok(keys.songs.has(e.key), `집계의 줄 ${e.key}`);
  for (const e of s.artists) assert.ok(keys.artists.has(e.key), `집계의 가수 ${e.key}`);
});

test("곡 구간이 먼저 만든 곡, 가수 줄에도 뒤에 오는 일반 재생의 썸네일이 붙는다", () => {
  const radio = item("dl:radio", { platform: "direct", title: "Radio X", thumbnail: null, info: { kind: "broadcast", artists: [], title: null, songKey: null, confirmed: false } });
  const video = item("yt:v", { info: song(["Aimer"], "残響散歌") });
  const r = play("r", { itemKey: "dl:radio", kind: "radio", lengthMs: null, heard: [], segments: [{ title: "Aimer - 残響散歌", at: T0, heardMs: 120_000 }] });
  const s = aggregate({ plays: [r, play("v", { itemKey: "yt:v" })], hours: [hour("r"), hour("v")], items: new Map([radio, video].map((i) => [i.key, i])), segments: new Map([["Aimer - 残響散歌", song(["Aimer"], "残響散歌")]]), from: null, clock: clockOf("UTC"), personal: false });
  assert.deepEqual([s.songs[0]?.thumbnail, s.artists[0]?.thumbnail], ["https://i/yt:v", "https://i/yt:v"]);
});

test("곡 줄의 앨범 아트는 재생 중 패널에 표시된 앨범 아트(요청 메타데이터의 art)가 먼저, 확인되지 않은 곡은 이름도 요청 측의 것", () => {
  const spotify = { id: "sp1", releaseDate: null, title: "Spotify 곡", artists: ["가수"] };
  const confirmed = run([play("c", { itemKey: "yt:c", request: { art: "https://i.scdn.co/c", spotify } })], [hour("c")], [item("yt:c", { info: song(["가수"], "곡") })]);
  assert.equal(confirmed.songs[0]?.thumbnail, "https://i.scdn.co/c");
  const loose = run([play("u", { itemKey: "yt:u", request: { art: "https://i.scdn.co/u", spotify } })], [hour("u")], [item("yt:u")]);
  assert.deepEqual([loose.songs[0]?.title, loose.songs[0]?.uploader, loose.songs[0]?.thumbnail], ["Spotify 곡", "가수", "https://i.scdn.co/u"]);
});

test("종류 분포는 음악(곡, 커버, 파생, 믹스), 방송(라이브, 라디오), 영상, 알 수 없음(판정 전)", () => {
  const info = (kind: string) => ({ info: { kind, artists: [], title: null, songKey: null, confirmed: false } });
  const items = [item("yt:s", { info: song(["가수"], "곡") }), item("yt:c", info("cover")), item("yt:o", info("derivative")), item("yt:v", info("not-music")), item("yt:m", info("mix")), item("yt:u")];
  const plays = [play("s", { itemKey: "yt:s" }), play("c", { itemKey: "yt:c" }), play("o", { itemKey: "yt:o" }), play("v", { itemKey: "yt:v" }), play("m", { itemKey: "yt:m" }), play("u", { itemKey: "yt:u" }), play("l", { itemKey: "yt:u", kind: "live" })];
  const s = run(
    plays,
    plays.map((p) => hour(p.id)),
    items,
  );
  assert.deepEqual(s.kinds.map((k) => k.key).sort(), ["broadcast", "music", "not-music", "unknown"]);
  assert.equal(s.kinds.find((k) => k.key === "music")?.plays, 4);
});
