// src/rules/listening-recap.ts: 리캡의 열림 기준과 카드마다의 최소 기준, 뺄 항목, 연 리캡의 카드

import { test } from "node:test";
import assert from "node:assert/strict";
import { recapOf, OPEN_MS, type RecapCard, type RecapInput } from "../../src/rules/listening-recap.ts";
import type { StatHour, StatItem, StatPlay } from "../../src/rules/listening-stats.ts";
import { clockOf, recapRange, type RecapPeriod } from "../../src/rules/local-clock.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const UTC = clockOf("UTC");
const NOV: RecapPeriod = { kind: "month", y: 2026, m: 11 };
const [FROM, TO] = recapRange(NOV, UTC);

const song = (artist: string, title: string): StatItem["info"] => ({ kind: "song", artists: [artist], title, songKey: `${artist}\u0000${title}`.toLowerCase(), confirmed: true });
const item = (key: string, info: StatItem["info"], over: Partial<StatItem> = {}): StatItem => ({ key, platform: "youtube", title: `영상 ${key}`, uploader: `채널 ${key}`, uploaderId: `UC-${key}`, thumbnail: null, info, ...over });

/** 재생 하나와 그 시간 행. at: 시작, ms: 들은 시간 */
function played(id: string, itemKey: string, at: number, ms = 200_000, over: Partial<StatPlay> = {}): { play: StatPlay; hour: StatHour } {
  const play: StatPlay = { id, itemKey, kind: "track", startedAt: at, playedMs: ms, heardMs: ms, lengthMs: ms, endReason: "finished", addedVia: "link", requestKey: null, mine: false, heard: [[0, ms]], skipped: [], request: null, ...over };
  return { play, hour: { playId: id, hour: Math.floor(at / HOUR) * HOUR, heardMs: ms, listenerMs: ms * 2, togetherMs: ms } };
}

/** 곡 네 개(가수 네 명)를 days일 동안 하루 perDay번씩 돌려 듣는다 */
function month({ days = 10, perDay = 8, start = FROM } = {}) {
  const items = ["a", "b", "c", "d"].map((k, i) => item(`yt:${k}`, song(`가수 ${i}`, `곡 ${i}`)));
  const rows = Array.from({ length: days * perDay }, (_, n) => played(`p${n}`, items[n % items.length]?.key ?? "", start + Math.floor(n / perDay) * DAY + (n % perDay) * 15 * 60_000 + 20 * HOUR));
  return { items, rows };
}

function input(rows: Array<{ play: StatPlay; hour: StatHour }>, items: StatItem[], over: Partial<RecapInput> = {}): RecapInput {
  return { plays: rows.map((r) => r.play), hours: rows.map((r) => r.hour), items: new Map(items.map((i) => [i.key, i])), from: FROM, to: TO, clock: UTC, personal: false, period: NOV, excluded: new Set(), heardBefore: null, lastYear: null, ...over };
}

// 카드 하나. 목록 카드는 여러 종류가 한 형식이라 Extract로 좁혀지지 않아 목록 카드의 형식으로 둔다
type CardOf<K> = [Extract<RecapCard, { kind: K }>] extends [never] ? Extract<RecapCard, { entries: unknown }> : Extract<RecapCard, { kind: K }>;
const card = <K extends RecapCard["kind"]>(cards: RecapCard[], kind: K) => cards.find((c) => c.kind === kind) as CardOf<K> | undefined;

test("리캡은 기간에 들은 시간이 기준을 넘어야 열리고, 못 열리면 더 들어야 하는 시간을 준다", () => {
  const { items, rows } = month({ days: 2, perDay: 10 });
  const closed = recapOf(input(rows, items));
  assert.deepEqual([closed.opened, closed.heardMs, closed.needMs, closed.cards.length], [false, 20 * 200_000, OPEN_MS.month - 20 * 200_000, 0]);
  const open = recapOf(input(month().rows, items));
  assert.equal(open.opened, true);
  assert.deepEqual(card(open.cards, "total"), { kind: "total", heardMs: 80 * 200_000, plays: 80, days: 10, longestStreak: 10 });
});

test("기간 밖의 재생은 세지 않는다(다음 달에 시작한 재생, 다음 달의 시간 행)", () => {
  const { items, rows } = month();
  const later = played("late", "yt:a", TO + HOUR);
  const r = recapOf(input([...rows, later], items));
  assert.equal(card(r.cards, "total")?.plays, 80);
});

test("목록 카드는 2번 넘게 들은 항목이 셋 이상일 때, 가수 카드는 확인된 가수가 셋 이상일 때만", () => {
  const { items, rows } = month();
  const r = recapOf(input(rows, items));
  assert.equal(card(r.cards, "songs")?.entries.length, 4);
  assert.deepEqual(card(r.cards, "songs")?.entries[0]?.keys, ["yt:a"], "뺄 때 저장할 재생 항목 키");
  assert.equal(card(r.cards, "artists")?.entries.length, 4);
  const two = rows.filter((x) => x.play.itemKey === "yt:a" || x.play.itemKey === "yt:b");
  const fewer = recapOf(input([...two, ...two.map((x, i) => played(`x${i}`, x.play.itemKey, x.play.startedAt + 60_000))], items));
  assert.equal(card(fewer.cards, "songs"), undefined);
  assert.equal(card(fewer.cards, "artists"), undefined);
});

test("뺀 항목(재생 항목, 올린 사람)의 재생은 총 시간과 열림 기준에서도 빠진다", () => {
  const { items, rows } = month();
  const r = recapOf(input(rows, items, { excluded: new Set(["yt:a", "channel:youtube:UC-yt:b"]) }));
  assert.equal(card(r.cards, "total")?.plays, 40);
  assert.ok(!card(r.cards, "songs")?.entries.some((e) => e.keys.includes("yt:a") || e.keys.includes("yt:b")));
});

test("성향은 들은 날이 7일 이상일 때, 기준 대비 가장 크게 넘은 재료로 정한다", () => {
  const { items, rows } = month();
  // 모두 20 ~ 22시에 들었다: 밤 비율 0, 상위 5곡이 전부(반복 1), 같이 들은 비율 1
  const r = recapOf(input(rows, items));
  const p = card(r.cards, "personality");
  assert.equal(p?.type, "repeat");
  assert.equal(p?.metrics.night, 0);
  assert.equal(card(recapOf(input(month({ days: 6, perDay: 10 }).rows, items)).cards, "personality"), undefined);
});

test("이정표: 그 기간의 첫 곡과 100번째 곡(유효 재생, 시작 순)", () => {
  const { items, rows } = month({ days: 14 });
  const m = card(recapOf(input(rows, items)).cards, "milestones");
  assert.deepEqual([m?.first.at, m?.first.entry.title, m?.hundredth?.at], [FROM + 20 * HOUR, "곡 0", rows[99]?.play.startedAt]);
});

test("서버 카드: 가장 붐빈 날과 그날 가장 많은 사람이 함께 들은 곡, 딱 한 번 나온 곡, 자동재생으로 처음 나온 뒤 직접 넣은 곡", () => {
  const { items, rows } = month();
  const once = ["e", "f", "g"].map((k) => item(`yt:${k}`, song(`한 번 ${k}`, k)));
  const extra = once.map((it, i) => played(`once${i}`, it.key, FROM + 3 * DAY + i * HOUR, 200_000, { maxListeners: 9 }));
  extra[0]!.hour.listenerMs = 9 * 200_000 * 20;
  const found = [played("auto", "yt:a", FROM - 1, 200_000, { addedVia: "autoplay" })].map((x) => ({ ...x, play: { ...x.play, startedAt: FROM + 1 } }));
  const r = recapOf(input([...found, ...rows, ...extra], [...items, ...once]));
  const busiest = card(r.cards, "busiest");
  assert.deepEqual([busiest?.day, busiest?.song?.title], [Math.floor((FROM + 3 * DAY) / DAY), "e"]);
  assert.deepEqual(card(r.cards, "onlyOnce")?.count, 3);
  assert.deepEqual(
    card(r.cards, "autoplayFound")?.entries.map((e) => e.title),
    ["곡 0"],
  );
});

test("연 리캡: 월별 1위 가수, 1위 가수를 들은 날, 새로 들은 곡(앞 기록이 온전할 때만), 작년 비교", () => {
  const YEAR: RecapPeriod = { kind: "year", y: 2026 };
  const [yFrom, yTo] = recapRange(YEAR, UTC);
  const { items, rows } = month({ days: 30, perDay: 8, start: yFrom });
  const later = month({ days: 30, perDay: 8, start: yFrom + 60 * DAY }).rows.map((x, i) => ({ ...x, play: { ...x.play, id: `q${i}` }, hour: { ...x.hour, playId: `q${i}` } }));
  const base = input([...rows, ...later], items, { period: YEAR, from: yFrom, to: yTo });
  const r = recapOf({ ...base, heardBefore: new Set(["yt:a"]), lastYear: { heardMs: HOUR, plays: 10, days: 3 } });
  assert.deepEqual(
    card(r.cards, "artistMonths")
      ?.months.filter((m) => m.artist)
      .map((m) => m.m),
    [1, 3],
  );
  assert.equal(card(r.cards, "calendar")?.days.length, 60);
  assert.deepEqual(
    card(r.cards, "newSongs")?.entries.map((e) => e.title),
    ["곡 1", "곡 2", "곡 3"],
    "앞에 들은 적 있는 곡 0은 빠진다",
  );
  assert.deepEqual(card(r.cards, "vsLastYear")?.before, { heardMs: HOUR, plays: 10, days: 3 });
  const unknown = recapOf(base);
  assert.equal(card(unknown.cards, "newSongs"), undefined);
  assert.equal(card(unknown.cards, "vsLastYear"), undefined);
});

test("방송 카드는 5시간 넘게 들은 방송이 있을 때 이틀 이상 들은 방송만 담는다", () => {
  const { items, rows } = month();
  const radio = item("dl:radio", { kind: "broadcast", artists: [], title: null, songKey: null, confirmed: false });
  const long = [played("r1", "dl:radio", FROM + DAY, 3 * HOUR, { kind: "radio", lengthMs: null, heard: [] }), played("r2", "dl:radio", FROM + 2 * DAY, 3 * HOUR, { kind: "radio", lengthMs: null, heard: [] })];
  assert.deepEqual(
    card(recapOf(input([...rows, ...long], [...items, radio])).cards, "broadcasts")?.entries.map((e) => e.title),
    ["영상 dl:radio"],
  );
  assert.equal(card(recapOf(input([...rows, long[0]!], [...items, radio])).cards, "broadcasts"), undefined);
});

test("곡이 많아도(통계 목록의 상한 100을 넘어) 한 번만 나온 곡과 이정표는 목록의 끝까지 본다", () => {
  const { items, rows } = month();
  const many = Array.from({ length: 150 }, (_, i) => item(`yt:x${i}`, song(`가수 x${i}`, `곡 x${i}`)));
  // 첫 재생은 한 번만 나온 곡(상위 100곡 밖)
  const extra = many.map((it, i) => played(`x${i}`, it.key, FROM + i * 60_000));
  const r = recapOf(input([...extra, ...rows], [...items, ...many]));
  assert.equal(card(r.cards, "onlyOnce")?.count, 150);
  assert.equal(card(r.cards, "milestones")?.first.entry.title, "곡 x0");
});
