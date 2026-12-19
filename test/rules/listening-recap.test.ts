// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/rules/listening-recap.ts: 리캡의 열림 기준, 장의 순서, 카드마다의 최소 기준, 이전 같은 기간 비교, 마일스톤, 모여서 들은 날, 상

import { test } from "node:test";
import assert from "node:assert/strict";
import { cardOf, cardsOf, chartOf, newSongsSince, previousOf, recapOf, OPEN_MS, type Charts, type Previous, type RecapInput } from "../../src/rules/listening-recap.ts";
import { aggregate, heardKeysOf, type StatHour, type StatInfo, type StatItem, type StatPlay } from "../../src/rules/listening-stats.ts";
import { clockOf, recapRange, type RecapPeriod } from "../../src/rules/local-clock.ts";
import { nameKey } from "../../src/rules/track-info.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const UTC = clockOf("UTC");
const NOV: RecapPeriod = { kind: "month", y: 2026, m: 11 };
const [FROM, TO] = recapRange(NOV, UTC);

const song = (artist: string, title: string): StatItem["info"] => ({ kind: "song", artists: [artist], title, songKey: `${artist}\u0000${title}`.toLowerCase(), confirmed: true });
const item = (key: string, info: StatItem["info"], over: Partial<StatItem> = {}): StatItem => ({ key, platform: "youtube", title: `영상 ${key}`, uploader: `채널 ${key}`, uploaderId: `UC-${key}`, thumbnail: null, info, ...over });

/** 재생 하나와 그 시간 행. at: 시작, ms: 청취 시간 */
function played(id: string, itemKey: string, at: number, ms = 200_000, over: Partial<StatPlay> = {}): { play: StatPlay; hour: StatHour } {
  const play: StatPlay = { id, itemKey, kind: "track", startedAt: at, playedMs: ms, heardMs: ms, lengthMs: ms, endReason: "finished", addedVia: "link", requestKey: null, mine: false, heard: [[0, ms]], skipped: [], request: null, ...over };
  return { play, hour: { playId: id, hour: Math.floor(at / HOUR) * HOUR, heardMs: ms, listenerMs: ms * 2, togetherMs: ms } };
}

/** 곡 네 개(가수 네 명)를 days일 동안 하루 perDay번씩 돌려 듣는다. 첫 곡이 가장 많이 나오게 하루의 마지막 재생은 늘 곡 0이다 */
function month({ days = 10, perDay = 8, start = FROM, prefix = "p", ms = 200_000 } = {}) {
  const items = ["a", "b", "c", "d"].map((k, i) => item(`yt:${k}`, song(`가수 ${i}`, `곡 ${i}`)));
  const rows = Array.from({ length: days * perDay }, (_, n) => {
    const k = n % perDay === perDay - 1 ? 0 : n % items.length;
    return played(`${prefix}${n}`, items[k]?.key ?? "", start + Math.floor(n / perDay) * DAY + (n % perDay) * 15 * 60_000 + 20 * HOUR, ms);
  });
  return { items, rows };
}

function input(rows: Array<{ play: StatPlay; hour: StatHour }>, items: StatItem[], over: Partial<RecapInput> = {}): RecapInput {
  return { plays: rows.map((r) => r.play), hours: rows.map((r) => r.hour), items: new Map(items.map((i) => [i.key, i])), from: FROM, to: TO, clock: UTC, personal: false, period: NOV, songsBefore: null, artistsBefore: null, previous: null, charts: null, ...over };
}

// 기간 전에 들은 곡 줄 열쇠(조회 워커와 같은 셈)
const songsFrom = (rows: Array<{ play: StatPlay }>, items: StatItem[]) =>
  heardKeysOf(
    rows.map((r) => r.play),
    new Map(items.map((i) => [i.key, i])),
    new Map(),
  ).songs;

// 이전 기간 재료를 지금 규칙의 집계로 만든다
function previousFrom(rows: Array<{ play: StatPlay; hour: StatHour }>, items: StatItem[], [from, to]: [number, number]): Previous {
  return previousOf(aggregate({ plays: rows.map((r) => r.play), hours: rows.map((r) => r.hour), items: new Map(items.map((i) => [i.key, i])), from, to, clock: UTC, personal: false }));
}

test("리캡은 기간의 청취 시간이 기준을 넘어야 열리고, 못 열리면 더 들어야 하는 시간을 준다", () => {
  const { items, rows } = month({ days: 2, perDay: 10 });
  const closed = recapOf(input(rows, items));
  assert.deepEqual([closed.opened, closed.heardMs, closed.needMs, closed.chapters.length], [false, 20 * 200_000, OPEN_MS.month - 20 * 200_000, 0]);
  const open = recapOf(input(month().rows, items));
  assert.equal(open.opened, true);
  const total = cardOf(open, "total");
  assert.deepEqual([total?.heardMs, total?.plays, total?.days, total?.longestStreak, total?.before], [80 * 200_000, 80, 10, 10, null]);
  assert.deepEqual([total?.first?.at, total?.first?.entry.title], [FROM + 20 * HOUR, "곡 0"], "기간의 첫 곡은 여는 카드의 한 줄");
});

test("장은 정해진 차례로 나오고 빈 장은 빠지며, 끝은 요약 카드다", () => {
  const { items, rows } = month();
  const r = recapOf(input(rows, items));
  assert.deepEqual(
    r.chapters.map((c) => c.kind),
    ["intro", "songs", "artists", "habits", "together", "outro"],
  );
  const summary = cardOf(r, "summary");
  assert.deepEqual([summary?.topSong?.title, summary?.topArtist?.title, summary?.personality], ["곡 0", "가수 0", "repeat"]);
});

test("기간 밖의 재생은 집계하지 않는다(다음 달에 시작한 재생, 다음 달의 시간 행)", () => {
  const { items, rows } = month();
  const later = played("late", "yt:a", TO + HOUR);
  assert.equal(cardOf(recapOf(input([...rows, later], items)), "total")?.plays, 80);
});

test("1위 곡은 비중과 가장 많이 들은 날, 목록 카드는 2번 넘게 들은 항목이 셋 이상일 때, 가수 카드는 확인된 가수가 셋 이상일 때만", () => {
  const { items, rows } = month();
  const r = recapOf(input(rows, items));
  const top = cardOf(r, "topSong");
  assert.equal(top?.entry.title, "곡 0");
  assert.equal(top?.bestDay?.plays, 3, "하루 8번 중 곡 0은 세 번");
  assert.equal(cardOf(r, "songs")?.entries.length, 4);
  assert.deepEqual(cardOf(r, "songs")?.entries[0]?.keys, ["yt:a"], "줄의 재생 항목 키");
  assert.equal(cardOf(r, "songs")?.entries[0]?.move, null, "지난 순위표를 모르면 null");
  assert.equal(cardOf(r, "artists")?.entries.length, 4);
  assert.equal(cardOf(r, "topArtist")?.entry.title, "가수 0");
  const two = rows.filter((x) => x.play.itemKey === "yt:a" || x.play.itemKey === "yt:b");
  const fewer = recapOf(input([...two, ...two.map((x, i) => played(`x${i}`, x.play.itemKey, x.play.startedAt + 60_000))], items));
  assert.equal(cardOf(fewer, "songs"), undefined);
  assert.equal(cardOf(fewer, "artists"), undefined);
});

test("이전 같은 기간과 견준다: 합계, 새로 만난 가수, 멀어진 가수", () => {
  const { items, rows } = month();
  const OCT = recapRange({ kind: "month", y: 2026, m: 10 }, UTC);
  // 지난달: 가수 4가 1위, 가수 1이 2위. 이번 달에 가수 4는 한 번도 안 나온다
  const gone = item("yt:z", song("가수 4", "곡 4"));
  const before = [...Array.from({ length: 20 }, (_, i) => played(`o${i}`, "yt:z", OCT[0] + i * HOUR)), ...Array.from({ length: 10 }, (_, i) => played(`ob${i}`, "yt:b", OCT[0] + DAY + i * HOUR))];
  const previous = previousFrom(before, [...items, gone], OCT);
  const r = recapOf(input(rows, items, { previous, songsBefore: songsFrom(before, [...items, gone]), artistsBefore: new Set([`artist:${nameKey("가수 4")}`, `artist:${nameKey("가수 1")}`]) }));
  assert.deepEqual(cardOf(r, "total")?.before, { heardMs: 30 * 200_000, plays: 30, days: 2 });
  assert.deepEqual(
    cardOf(r, "newArtists")?.entries.map((e) => e.title),
    ["가수 0", "가수 2", "가수 3"],
  );
  assert.deepEqual(cardOf(r, "faded")?.entries, [{ title: "가수 4", rank: 1 }]);
});

test("순위표: 리캡이 열리고 순위 카드가 나온 기간만 순위표가 있고, 곡과 가수를 따로 정한다", () => {
  const stats = (rows: Array<{ play: StatPlay; hour: StatHour }>, items: StatItem[]) => aggregate({ plays: rows.map((r) => r.play), hours: rows.map((r) => r.hour), items: new Map(items.map((i) => [i.key, i])), from: FROM, to: TO, clock: UTC, personal: false });
  const { items, rows } = month();
  const keys = cardOf(recapOf(input(rows, items)), "songs")?.entries.map((e) => e.key);
  assert.deepEqual(chartOf(stats(rows, items), "month").songs, keys);
  assert.equal(chartOf(stats(rows, items), "month").artists?.length, 4);
  assert.deepEqual(chartOf(stats(month({ days: 2, perDay: 10 }).rows, items), "month"), { songs: null, artists: null }, "리캡이 열리지 않았다");
  const two = rows.filter((x) => x.play.itemKey === "yt:a" || x.play.itemKey === "yt:b");
  assert.deepEqual(chartOf(stats(two, items), "month"), { songs: null, artists: null }, "두 곡뿐이라 순위 카드가 나오지 않는다");
});

test("순위표 표기: 지난 순위표에 있으면 오른 순위(그대로는 0), 그 앞 순위표에 든 적이 있으면 re, 처음이면 new, 처음인지 모르면 null", () => {
  const { items, rows } = month();
  const plain = recapOf(input(rows, items));
  const [k0 = "", k1 = "", k2 = "", k3 = ""] = cardOf(plain, "songs")?.entries.map((e) => e.key) ?? [];
  const artists = cardOf(plain, "artists")?.entries.map((e) => e.key) ?? [];
  const charts = (over: Partial<Charts>): Charts => ({ last: { songs: [k1, k0, "x", "y", k3], artists: [...artists].reverse() }, earlier: { songs: new Set([k2]), artists: new Set() }, fresh: true, ...over });
  const marks = (c: Charts | null, kind: "songs" | "artists" = "songs") => cardOf(recapOf(input(rows, items, { charts: c })), kind)?.entries.map((e) => e.move);
  assert.deepEqual(marks(charts({})), [1, -1, "re", 1]);
  assert.deepEqual(marks(charts({}), "artists"), [3, 1, -1, -3]);
  assert.deepEqual(marks(charts({ last: { songs: [k0, k1], artists: null }, earlier: { songs: new Set(), artists: new Set() } })), [0, 0, "new", "new"]);
  assert.deepEqual(marks(charts({ last: { songs: [k0, k1], artists: null }, earlier: { songs: new Set(), artists: new Set() }, fresh: false })), [0, 0, null, null]);
  assert.deepEqual(marks(charts({ last: { songs: null, artists: null } })), ["new", "new", "re", "new"], "지난 기간에 순위표가 나오지 않았으면 오르내림 없이 RE와 NEW만");
  assert.deepEqual(marks(null), [null, null, null, null]);
});

test("성향은 들은 날이 기간마다 정한 수(월간 4일) 이상일 때, 기준 대비 가장 크게 넘은 재료로 정하고 그 값을 근거로 준다", () => {
  const { items, rows } = month();
  // 모두 20 ~ 22시에 들었다: 밤 비율 0, 상위 5곡이 전부(반복 1), 같이 들은 비율 1
  const p = cardOf(recapOf(input(rows, items)), "personality");
  assert.deepEqual([p?.type, p?.value, p?.metrics.night], ["repeat", 1, 0]);
  assert.ok(cardOf(recapOf(input(month({ days: 4, perDay: 10 }).rows, items)), "personality"), "적게 듣는 사람도 한 달에 나흘이면");
  assert.equal(cardOf(recapOf(input(month({ days: 3, perDay: 14 }).rows, items)), "personality"), undefined);
});

test("선곡(dj)은 함께 들은 시간 중 내가 넣은 곡의 비율이고, 혼자 들으면 재지 않는다. 혼자 들으면 내가 넣은 곡 카드도 없다", () => {
  const { items, rows } = month({ days: 14 });
  // 모두 내가 넣었고 혼자 들었다
  const alone = rows.map((r) => ({ play: { ...r.play, mine: true }, hour: { ...r.hour, togetherMs: 0, listenerMs: r.hour.heardMs } }));
  const solo = recapOf(input(alone, items, { personal: true }));
  assert.equal(cardOf(solo, "personality")?.metrics.dj, undefined);
  assert.equal(cardOf(solo, "mine"), undefined, "상위 곡 목록과 같다");
  // 함께 들은 시간 중 4분의 3을 내가 넣었다
  const shared = rows.map((r, i) => ({ play: { ...r.play, mine: i % 4 !== 0 }, hour: r.hour }));
  assert.equal(cardOf(recapOf(input(shared, items, { personal: true })), "personality")?.metrics.dj, 0.75);
});

test("새로 들은 곡은 기록이 기간 앞 4달(분기는 2분기, 연간은 1년)부터 있을 때만 따진다", () => {
  assert.equal(newSongsSince(NOV, UTC), Date.UTC(2026, 6, 1));
  assert.equal(newSongsSince({ kind: "quarter", y: 2026, q: 4 }, UTC), Date.UTC(2026, 3, 1));
  assert.equal(newSongsSince({ kind: "year", y: 2026 }, UTC), Date.UTC(2025, 0, 1));
});

test("새로 들은 곡과 가수는 곡 줄과 가수 줄 기준으로 비교한다: 라디오 구간으로 들은 곡도, 다른 영상으로 들은 같은 곡도 새 곡이 아니다", () => {
  const TITLES = ["Aimer - 残響散歌", "LiSA - 紅蓮華", "Ado - 唱", "YOASOBI - アイドル"];
  const infos = new Map(TITLES.map((t) => [t, song(t.split(" - ")[0] ?? "", t.split(" - ")[1] ?? "") as StatInfo]));
  const radio = item("dl:radio", { kind: "radio", artists: [], title: "Radio X", songKey: null, confirmed: false });
  const radioPlay = (id: string, at: number, titles: string[]) => played(id, "dl:radio", at, 4 * HOUR, { kind: "radio", lengthMs: null, heard: [], segments: titles.map((title, i) => ({ title, at: at + i * 600_000, heardMs: 240_000 })) });
  // 지난달에 라디오로 앞의 둘을, 다른 영상으로 셋째 곡을 들었다
  const otherVideo = item("yt:old-ado", song("Ado", "唱"));
  const before = [radioPlay("old", FROM - 20 * DAY, TITLES.slice(0, 2)), played("oldv", "yt:old-ado", FROM - 10 * DAY)];
  const ado = item("yt:ado", song("Ado", "唱"));
  const items = [radio, otherVideo, ado];
  const keys = heardKeysOf(
    before.map((r) => r.play),
    new Map(items.map((i) => [i.key, i])),
    infos,
  );
  // 이번 달: 라디오로 넷을 열흘, 셋째 곡은 새 영상으로도 듣는다
  const rows = Array.from({ length: 10 }, (_, d) => [radioPlay(`r${d}`, FROM + d * DAY + 20 * HOUR, [...TITLES, ...TITLES]), played(`v${d}`, "yt:ado", FROM + d * DAY + 10 * HOUR)]).flat();
  const r = recapOf(input(rows, items, { segments: infos, songsBefore: keys.songs, artistsBefore: keys.artists }));
  assert.deepEqual(cardOf(r, "newSongs"), undefined, "새로 들은 곡이 アイドル 하나뿐이라 카드가 없다");
  assert.deepEqual(
    cardOf(r, "newArtists")?.entries.map((e) => e.title),
    ["YOASOBI"],
  );
  assert.equal(cardOf(r, "personality")?.metrics.discover, 0, "라디오 방송 재생과, 전에 들은 곡의 새 영상은 새로 들은 곡이 아니다");
  assert.equal(cardOf(r, "personality")?.metrics.repeat, 0.9, "상위 다섯 곡 비중의 분모는 라디오 구간까지 센 곡 재생 90번과 방송 재생 10번의 합이다");
});

test("방송 위주로 들으면 반복형이 아니다: 곡 구간이 없는 방송 재생도 상위 다섯 곡 비중의 분모에 포함된다", () => {
  const live = item("yt:live", null);
  const one = item("yt:one", song("Aimer", "残響散歌"));
  const rows = [...Array.from({ length: 20 }, (_, n) => played(`l${n}`, live.key, FROM + n * 12 * HOUR, 2 * HOUR, { kind: "live", lengthMs: null })), played("s0", one.key, FROM + DAY), played("s1", one.key, FROM + 2 * DAY)];
  const card = cardOf(recapOf(input(rows, [live, one])), "personality");
  assert.equal(card?.metrics.repeat, 2 / 22);
  assert.notEqual(card?.type, "repeat");
});

test("마일스톤: 재생 수, 청취 시간, 서로 다른 곡 수마다 그 기간에 넘긴 가장 큰 딱 떨어지는 기준값과 넘긴 때", () => {
  // 10분짜리 112번: 100번째 재생, 60번째 재생에 10시간. 서로 다른 곡은 4개라 50에 못 미친다
  const { items, rows } = month({ days: 14, ms: 600_000 });
  const m = cardOf(recapOf(input(rows, items)), "milestones");
  assert.deepEqual(m?.items, [
    { what: "plays", value: 100, at: rows[99]?.play.startedAt },
    { what: "hours", value: 10, at: rows[59]?.play.startedAt },
  ]);
});

test("서버 카드: 가장 많이 모여서 들은 날과 그날의 곡, 딱 한 번 나온 곡, 자동재생으로 처음 나온 뒤 직접 넣은 곡, 상", () => {
  const { items, rows } = month();
  const once = ["e", "f", "g"].map((k) => item(`yt:${k}`, song(`한 번 ${k}`, k)));
  const extra = once.map((it, i) => played(`once${i}`, it.key, FROM + 3 * DAY + i * HOUR, 200_000, { maxListeners: 9 }));
  extra[0]!.hour.listenerMs = 9 * 200_000 * 20;
  const found = [played("auto", "yt:a", FROM + 1, 200_000, { addedVia: "autoplay" })];
  const dawn = Array.from({ length: 3 }, (_, i) => played(`dawn${i}`, "yt:c", FROM + (4 + i) * DAY + 3 * HOUR));
  const r = recapOf(input([...found, ...rows, ...extra, ...dawn], [...items, ...once]));
  const busiest = cardOf(r, "busiest");
  assert.deepEqual([busiest?.day, busiest?.people, busiest?.hour, busiest?.song?.title], [Math.floor((FROM + 3 * DAY) / DAY), 9, 0, "e"]);
  assert.equal(cardOf(r, "onlyOnce")?.count, 3);
  assert.deepEqual(
    cardOf(r, "autoplayFound")?.entries.map((e) => e.title),
    ["곡 0"],
  );
  assert.deepEqual(
    cardOf(r, "awards")?.awards.map((a) => [a.kind, a.entry.title, a.value]),
    [
      ["crowd", "e", 9],
      ["dawn", "곡 2", 3],
      ["finished", "곡 0", 31],
    ],
  );
  assert.equal(cardOf(recapOf(input(rows, items, { personal: true })), "awards"), undefined, "내 리캡에는 상이 없다");
});

test("가장 많이 모여서 들은 날: 동시 청취자가 가장 많은 날(같으면 듣던 사람들의 시간 합), 시각은 동시 청취자가 가장 많았던 재생의 시작, 곡은 그날 함께 가장 오래 들은 곡", () => {
  const { items, rows } = month();
  const alone = rows.map((r) => ({ ...r, play: { ...r.play, maxListeners: 1 } }));
  assert.equal(cardOf(recapOf(input(alone, items)), "busiest"), undefined, "두 명 이상 모인 적이 없으면 카드를 내지 않는다");
  const crowd = played("crowd", "yt:b", FROM + DAY + 22 * HOUR, 200_000, { maxListeners: 5 });
  const long = played("long", "yt:c", FROM + DAY + 14 * HOUR, 200_000, { maxListeners: 2 });
  long.hour.listenerMs = 10 * HOUR;
  const busy = played("busy", "yt:d", FROM + 2 * DAY + 9 * HOUR, 200_000, { maxListeners: 4 });
  busy.hour.listenerMs = 50 * HOUR;
  const card = cardOf(recapOf(input([...rows, crowd, long, busy], items)), "busiest");
  assert.deepEqual([card?.day, card?.people, card?.hour, card?.song?.title], [Math.floor((FROM + DAY) / DAY), 5, 22, "곡 2"], "함께 들은 시간이 더 긴 날보다 동시 청취자가 더 많은 날을 고른다");
  busy.play.maxListeners = 5;
  const tie = cardOf(recapOf(input([...rows, crowd, long, busy], items)), "busiest");
  assert.deepEqual([tie?.day, tie?.hour, tie?.song?.title], [Math.floor((FROM + 2 * DAY) / DAY), 9, "곡 3"], "모인 사람 수가 같으면 듣던 사람들의 시간 합이 큰 날을 고른다");
});

test("라디오 구간으로 들은 곡과 가수도 달마다 1위, 1위 가수를 들은 날, 1위 곡을 가장 많이 들은 날, 새벽의 곡에 목록과 마찬가지로 센다", () => {
  const YEAR: RecapPeriod = { kind: "year", y: 2026 };
  const [yFrom, yTo] = recapRange(YEAR, UTC);
  const { items, rows } = month({ days: 30, perDay: 8, start: yFrom });
  // 3월: 라디오로만 残響散歌를 열흘 동안 새벽 3시부터 열두 구간씩 듣는다
  const radio = item("dl:radio", { kind: "radio", artists: [], title: "Radio X", songKey: null, confirmed: false });
  const segments = new Map([["Aimer - 残響散歌", song("Aimer", "残響散歌") as StatInfo]]);
  const march = yFrom + 60 * DAY;
  const radios = Array.from({ length: 10 }, (_, d) => {
    const at = march + d * DAY + 3 * HOUR;
    return played(`r${d}`, radio.key, at, 3 * HOUR, { kind: "radio", lengthMs: null, heard: [], segments: Array.from({ length: 12 }, (_, i) => ({ title: "Aimer - 残響散歌", at: at + i * 600_000, heardMs: 240_000 })) });
  });
  const r = recapOf(input([...rows, ...radios], [...items, radio], { period: YEAR, from: yFrom, to: yTo, segments }));
  assert.deepEqual(
    cardOf(r, "artistMonths")
      ?.months.filter((m) => m.artist)
      .map((m) => [m.m, m.artist, m.plays]),
    [
      [1, "가수 0", 90],
      [3, "Aimer", 120],
    ],
  );
  const top = cardOf(r, "topArtist");
  assert.deepEqual([top?.entry.title, top?.topMonths, top?.calendar?.length], ["Aimer", 1, 10]);
  // 달마다 1위는 그달 연 1위 가수 이상으로 재생됐으므로 달마다 1위 재생 수의 합이 연 1위 가수의 재생 수보다 작으면 집계가 어긋난 것이다
  const months = cardOf(r, "artistMonths")?.months ?? [];
  assert.ok(months.reduce((sum, m) => sum + m.plays, 0) >= (top?.entry.plays ?? Infinity), "달마다 1위 재생 수의 합이 연 1위 가수의 재생 수 이상");
  assert.deepEqual(cardOf(r, "topSong")?.bestDay, { day: Math.floor(march / DAY), plays: 12 });
  const dawn = cardOf(r, "awards")?.awards.find((a) => a.kind === "dawn");
  assert.deepEqual([dawn?.entry.title, dawn?.value], ["残響散歌", 120]);
});

test("연간 리캡: 1위 가수가 1위였던 달 수와 들은 날, 달마다 1위 가수, 새로 들은 곡(앞 기록이 온전할 때만), 작년 합계", () => {
  const YEAR: RecapPeriod = { kind: "year", y: 2026 };
  const [yFrom, yTo] = recapRange(YEAR, UTC);
  const { items, rows } = month({ days: 30, perDay: 8, start: yFrom });
  const later = month({ days: 30, perDay: 8, start: yFrom + 60 * DAY, prefix: "q" }).rows;
  const base = input([...rows, ...later], items, { period: YEAR, from: yFrom, to: yTo });
  const r = recapOf({ ...base, songsBefore: songsFrom([played("old", "yt:a", yFrom - DAY)], items), previous: { totals: { heardMs: HOUR, plays: 10, days: 3 }, artistShares: [] } });
  assert.deepEqual(
    cardOf(r, "artistMonths")
      ?.months.filter((m) => m.artist)
      .map((m) => m.m),
    [1, 3],
  );
  const top = cardOf(r, "topArtist");
  assert.deepEqual([top?.topMonths, top?.calendar?.length], [2, 60]);
  assert.deepEqual(
    cardOf(r, "newSongs")?.entries.map((e) => e.title),
    ["곡 1", "곡 2", "곡 3"],
    "앞에 들은 적 있는 곡 0은 빠진다",
  );
  assert.deepEqual(cardOf(r, "total")?.before, { heardMs: HOUR, plays: 10, days: 3 });
  assert.equal(cardOf(r, "songs")?.entries[0]?.move, null, "지난 순위표가 없으면 순위 표기가 없다");
  const unknown = recapOf(base);
  assert.equal(cardOf(unknown, "newSongs"), undefined);
  assert.equal(cardOf(unknown, "total")?.before, null);
});

test("방송 카드는 5시간 넘게 들은 방송이 있을 때 이틀 이상 들은 방송만 담고, 방송을 더 오래 들었으면 방송 장이 곡 장 앞에 온다", () => {
  const { items, rows } = month();
  const radio = item("dl:radio", { kind: "broadcast", artists: [], title: null, songKey: null, confirmed: false });
  const long = [played("r1", "dl:radio", FROM + DAY, 3 * HOUR, { kind: "radio", lengthMs: null, heard: [] }), played("r2", "dl:radio", FROM + 2 * DAY, 3 * HOUR, { kind: "radio", lengthMs: null, heard: [] })];
  const r = recapOf(input([...rows, ...long], [...items, radio]));
  assert.deepEqual(
    cardOf(r, "broadcasts")?.entries.map((e) => e.title),
    ["영상 dl:radio"],
  );
  assert.deepEqual(r.chapters.map((c) => c.kind).slice(0, 3), ["intro", "broadcasts", "songs"]);
  assert.equal(cardOf(recapOf(input([...rows, long[0]!], [...items, radio])), "broadcasts"), undefined);
});

test("곡이 많아도(통계 목록의 상한 100을 넘어) 한 번만 나온 곡과 첫 곡은 목록의 끝까지 본다", () => {
  const { items, rows } = month();
  const many = Array.from({ length: 150 }, (_, i) => item(`yt:x${i}`, song(`가수 x${i}`, `곡 x${i}`)));
  // 첫 재생은 한 번만 나온 곡(상위 100곡 밖)
  const extra = many.map((it, i) => played(`x${i}`, it.key, FROM + i * 60_000));
  const r = recapOf(input([...extra, ...rows], [...items, ...many]));
  assert.equal(cardOf(r, "onlyOnce")?.count, 150);
  assert.equal(cardOf(r, "total")?.first?.entry.title, "곡 x0");
  assert.ok(cardsOf(r).length > 5);
});
