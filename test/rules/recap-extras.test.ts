// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/recap-extras.ts: 리캡 이야기 화면의 더한 집계(줄의 칸별 재생, 처음 들은 때, 1위 곡을 빼는 곳, 날마다, 자동재생이 찾은 곡, 음악 나이, 서버 안의 나)

import { test } from "node:test";
import assert from "node:assert/strict";
import { cardOf, recapOf, type RecapInput } from "../../src/rules/listening-recap.ts";
import { extrasSongKeys, recapExtrasOf, serverFactsOf, SERVER_PLAYS_MIN, SERVER_TOP_MIN } from "../../src/rules/recap-extras.ts";
import { aggregate, type StatHour, type StatItem, type StatPlay } from "../../src/rules/listening-stats.ts";
import { clockOf, recapRange, type RecapPeriod } from "../../src/rules/local-clock.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const UTC = clockOf("UTC");
const NOV: RecapPeriod = { kind: "month", y: 2026, m: 11 };
const [FROM, TO] = recapRange(NOV, UTC);
const OCT = recapRange({ kind: "month", y: 2026, m: 10 }, UTC);

const song = (artist: string, title: string, genre: string | null = null, year: number | null = null): StatItem["info"] => ({ kind: "song", artists: [artist], title, songKey: `${artist}\u0000${title}`.toLowerCase(), confirmed: true, genre, year });
const item = (key: string, info: StatItem["info"]): StatItem => ({ key, platform: "youtube", title: `영상 ${key}`, uploader: `채널 ${key}`, uploaderId: `UC-${key}`, thumbnail: `https://i.ytimg.com/vi/${key}/mqdefault.jpg`, info });
const keyOf = (i: StatItem) => `song:${i.info!.songKey}`;

function played(id: string, itemKey: string, at: number, over: Partial<StatPlay> = {}): { play: StatPlay; hour: StatHour } {
  const ms = 200_000;
  const play: StatPlay = { id, itemKey, kind: "track", startedAt: at, playedMs: ms, heardMs: ms, lengthMs: ms, endReason: "finished", addedVia: "link", requestKey: null, mine: true, heard: [[0, ms]], skipped: [], request: null, ...over };
  return { play, hour: { playId: id, hour: Math.floor(at / HOUR) * HOUR, heardMs: ms, listenerMs: ms, togetherMs: 0 } };
}

// 다섯 곡(가수 다섯 명)을 days일 동안 하루 perDay번씩. 곡 0이 가장 많이 나온다(하루의 마지막 두 번은 곡 0)
const ITEMS = [item("yt:a", song("가수 0", "곡 0", "pop", 2019)), item("yt:b", song("가수 1", "곡 1", "pop", 2011)), item("yt:c", song("가수 2", "곡 2", "rock", 1995)), item("yt:d", song("가수 3", "곡 3", "rock", 1987)), item("yt:e", song("가수 4", "곡 4", "jazz", 1975))];
function month({ days = 20, perDay = 9, start = FROM, prefix = "p", over = {} as Partial<StatPlay> } = {}) {
  return Array.from({ length: days * perDay }, (_, n) => {
    const k = n % perDay >= perDay - 2 ? 0 : n % ITEMS.length;
    return played(`${prefix}${n}`, ITEMS[k]!.key, start + Math.floor(n / perDay) * DAY + (n % perDay) * 20 * 60_000 + 9 * HOUR, over);
  });
}

function base(rows: Array<{ play: StatPlay; hour: StatHour }>, over: Partial<RecapInput> = {}): RecapInput {
  return { plays: rows.map((r) => r.play), hours: rows.map((r) => r.hour), items: new Map(ITEMS.map((i) => [i.key, i])), from: FROM, to: TO, clock: UTC, personal: true, period: NOV, songsBefore: null, artistsBefore: null, previous: null, charts: null, ...over };
}

function extrasOf(rows: Array<{ play: StatPlay; hour: StatHour }>, over: { firstHeard?: Map<string, number> | null; previousRows?: Array<{ play: StatPlay; hour: StatHour }> } & Partial<RecapInput> = {}) {
  const { firstHeard = null, previousRows, ...rest } = over;
  const input = base(rows, rest);
  const recap = recapOf(input);
  const last = previousRows ? { plays: previousRows.map((r) => r.play), hours: previousRows.map((r) => r.hour), items: input.items, from: OCT[0], to: OCT[1], clock: UTC, personal: true } : null;
  return { recap, extras: recapExtrasOf({ ...input, recap, firstHeard, recordedBefore: firstHeard !== null, previousRows: last }) };
}

test("곡 줄의 사실: 기간 안 첫 재생과 주마다 재생 수, 처음 들은 때는 기간 전 기록이 있을 때만", () => {
  const rows = month();
  const top = keyOf(ITEMS[0]!);
  const { extras } = extrasOf(rows, { firstHeard: new Map([[top, FROM - 100 * DAY]]) });
  const facts = extras.entries[top]!;
  assert.equal(facts.first, rows.find((r) => r.play.itemKey === "yt:a")!.play.startedAt);
  assert.equal(facts.bucketKind, "week");
  assert.equal(facts.buckets.length, 5);
  assert.equal(
    facts.buckets.reduce((a, b) => a + b, 0),
    rows.filter((r) => r.play.itemKey === "yt:a").length,
  );
  assert.equal(facts.firstEver, FROM - 100 * DAY);
  // 기간 전에 들은 적 없는 곡은 기간 안 첫 재생
  assert.equal(extras.entries[keyOf(ITEMS[1]!)]!.firstEver, extras.entries[keyOf(ITEMS[1]!)]!.first);
  // 기간 전 기록이 온전하지 않으면 모른다
  assert.equal(extrasOf(rows).extras.entries[top]!.firstEver, null);
});

test("1위 곡은 그림 벽, 장르와 연대의 대표 곡에서 빠지고, 마일스톤 순간이 1위 곡이면 곡 없이 표시만 한다", () => {
  const { recap, extras } = extrasOf(month());
  const top = cardOf(recap, "topSong")!.entry.key;
  assert.equal(top, keyOf(ITEMS[0]!));
  assert.ok(!extras.wall.some((s) => s.key === top));
  assert.ok(extras.wall.length >= 3);
  // pop의 1위 곡이 빠져 다른 pop 곡이, 2010년대도 1위 곡이 빠져 곡 1이 대표다. 시상대(2, 3위) 곡도 빠진다
  const podium = new Set(
    cardOf(recap, "songs")!
      .entries.slice(0, 3)
      .map((e) => e.key),
  );
  for (const s of [...Object.values(extras.genreSongs), ...Object.values(extras.decadeSongs)]) assert.ok(!podium.has(s.key));
  const moments = Object.values(extras.moments);
  assert.ok(moments.length > 0);
  for (const m of moments) assert.ok(m.top ? m.song === null : m.song?.key !== top);
});

test("더 보기의 가수 줄은 시상대 곡도 건너뛰지 않는다(가수 장면은 순위 공개 뒤다)", () => {
  const { recap, extras } = extrasOf(month());
  const top = cardOf(recap, "topSong")!.entry.key;
  const row = extras.more.artists.find((r) => r.title === "가수 0")!;
  assert.equal(row.song, top, "1위 곡뿐인 가수도 그 곡을 들려준다");
  assert.equal(row.thumbnail, ITEMS[0]!.thumbnail);
});

test("날마다 들은 시간은 재생 시간 행으로, 1위 곡 횟수는 곡 재생으로 센다", () => {
  const rows = month({ days: 5 });
  const { extras } = extrasOf(rows);
  const topByDay = [0, 1, 2, 3, 4, 5].map((d) => rows.filter((r) => r.play.itemKey === "yt:a" && Math.floor((r.play.startedAt - FROM) / DAY) === d).length);
  assert.equal(extras.daily.start, Math.floor(FROM / DAY));
  assert.equal(extras.daily.heardMs.length, 30);
  assert.deepEqual(
    extras.daily.heardMs.slice(0, 6),
    [1, 1, 1, 1, 1, 0].map((n) => n * 9 * 200_000),
  );
  assert.deepEqual(extras.daily.topPlays.slice(0, 6), topByDay);
  assert.equal(topByDay[5], 0);
});

test("자동재생이 찾아 준 곡: 자동재생으로 처음 들은 때와 그 뒤 내가 직접 넣은 횟수(내 리캡만)", () => {
  const rows = month();
  const extra = item("yt:z", song("가수 9", "찾은 곡"));
  ITEMS.push(extra);
  try {
    const at = FROM + 2 * DAY;
    const found = [played("z0", "yt:z", at, { addedVia: "autoplay", mine: false }), ...[1, 2, 3, 4].map((n) => played(`z${n}`, "yt:z", at + n * DAY, { mine: true })), played("z5", "yt:z", at + 6 * DAY, { mine: false, addedVia: "search" })];
    const { extras } = extrasOf([...rows, ...found]);
    assert.deepEqual(extras.found && { key: extras.found.key, at: extras.found.at, mine: extras.found.mine }, { key: keyOf(extra), at, mine: 4 });
    assert.equal(extrasOf([...rows, ...found], { personal: false }).extras.found, null);
  } finally {
    ITEMS.pop();
  }
});

test("가수 뒷면과 음악 나이: 가수마다 들은 곡 수와 대표 곡, 발매 연도 가운데값과 이전 기간의 값", () => {
  const { extras } = extrasOf(month(), { previousRows: month({ start: OCT[0], prefix: "q", days: 5 }) });
  const artist = extras.artists["artist:가수0"]!;
  assert.equal(artist.songs, 1);
  assert.equal(artist.top?.key, keyOf(ITEMS[0]!));
  assert.deepEqual(artist.arts, [ITEMS[0]!.thumbnail]);
  assert.equal(extras.era.median, 2011);
  assert.equal(extras.era.before, 2011);
  assert.equal(extrasOf(month()).extras.era.before, null);
  assert.deepEqual(extras.counts, { songs: 5, artists: 5 });
});

test("더한 집계의 소리 키는 곡 줄만(가수, 채널 줄은 넣지 않는다)", () => {
  const { extras } = extrasOf(month());
  const keys = extrasSongKeys({ ...extras, server: null });
  assert.ok(keys.size > 0);
  for (const k of keys) assert.ok(k.startsWith("song:") || k.startsWith("item:"));
});

test("서버 안의 나: 서버에서 많이 나온 곡이 모자라면 장면을 빼고, 안 들은 곡은 내가 기간에 듣지 않은 곡만", () => {
  const server = (n: number, plays: number) => Array.from({ length: n }, (_, i) => item(`yt:s${i}`, song(`밴드 ${i}`, `서버 곡 ${i}`))).flatMap((it, i) => Array.from({ length: plays + (n - i) }, (_, k) => ({ it, ...played(`s${i}-${k}`, it.key, FROM + k * DAY + i * HOUR) })));
  const mine = aggregate({ ...base(month()), personal: true });
  const absent = (rows: ReturnType<typeof server>) => ({ plays: rows.map((r) => r.play), hours: rows.map((r) => r.hour), items: new Map(rows.map((r) => [r.it.key, r.it])), from: FROM, to: TO, clock: UTC });
  assert.equal(serverFactsOf(absent(server(SERVER_TOP_MIN - 1, SERVER_PLAYS_MIN)), mine), null);
  // 한두 번 나온 곡은 서버 상위 곡으로 치지 않는다
  assert.equal(serverFactsOf(absent(server(SERVER_TOP_MIN, SERVER_PLAYS_MIN - 1 - SERVER_TOP_MIN)), mine), null);
  const facts = serverFactsOf(absent(server(8, SERVER_PLAYS_MIN)), mine)!;
  assert.deepEqual([facts.of, facts.overlap, facts.missed.length], [8, 0, 3]);
  assert.equal(facts.missed[0]!.title, "서버 곡 0");
  // 내가 기간에 들은 곡은 안 들은 곡이 아니다
  const heard = aggregate({ ...base([...month(), played("m0", "yt:s0", FROM + HOUR)]), items: new Map([...ITEMS, item("yt:s0", song("밴드 0", "서버 곡 0"))].map((i) => [i.key, i])), personal: true });
  const again = serverFactsOf(absent(server(8, SERVER_PLAYS_MIN)), heard)!;
  assert.deepEqual([again.overlap, again.missed[0]!.title], [1, "서버 곡 1"]);
  // 서버 상위 가수에 없는 내 상위 가수
  assert.deepEqual(
    facts.onlyMine.map((a) => a.key),
    ["artist:가수0", "artist:가수1"],
  );
});
