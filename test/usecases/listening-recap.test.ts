// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/listening-recap.ts, src/store/listening-query-worker.ts: 리캡 조회가 기간의 [시작, 끝)과 채널 조건, 작년 비교의 조건을 지키고, 열렸는지만 보는 조회가 리캡 조회와 같은 결과를 낸다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("listening-recap-");
const { closeStatsWorker } = await import("../../src/store/listening-query.ts");
after(async () => {
  await closeStatsWorker();
  store.close();
});
const listening = await import("../../src/store/listening.ts");
const guilds = await import("../../src/store/listening-guilds.ts");
const { guildRecap, guildRecapOpened } = await import("../../src/usecases/listening-recap.ts");
const { useLoggedIn, _resetIntents } = await import("../../src/infra/gateway-intents.ts");
import type { PlayRecord } from "../../src/store/listening.ts";
import { cardOf } from "../../src/rules/listening-recap.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOV = Date.UTC(2026, 10, 1);
const NOW = Date.UTC(2026, 11, 3);
guilds.setTimeZone("g1", "UTC");

const playOf = (id: string, itemKey: string, at: number): PlayRecord => ({
  id,
  guildId: "g1",
  itemKey,
  requestKey: null,
  kind: "track",
  startedAt: at,
  endedAt: at + 200_000,
  recordedFrom: at,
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
});
const itemOf = (key: string) => ({ key, platform: "youtube", title: `영상 ${key}`, uploader: "채널", uploaderId: "UC1", thumbnail: null, lengthMs: 200_000, kind: "track" as const, seenAt: NOV });

// at부터 하루 count번씩 days일. channel: 그 재생의 음성 채널(공개 여부를 함께 적는다)
function put(prefix: string, at: number, days: number, count: number, channel: "vc-pub" | "vc-gated" | "vc-secret" | "vc-gone") {
  const plays: PlayRecord[] = [];
  const hours = [];
  for (let d = 0; d < days; d++) {
    for (let n = 0; n < count; n++) {
      const start = at + d * DAY + 18 * HOUR + n * 5 * 60_000;
      const id = `${prefix}-${d}-${n}`;
      plays.push(playOf(id, `yt:${prefix}${n % 4}`, start));
      hours.push({ playId: id, hour: Math.floor(start / HOUR) * HOUR, channelId: channel, guildId: "g1", channelPublic: channel === "vc-pub" || channel === "vc-gone", playedMs: 200_000, heardMs: 200_000, listenerMs: 400_000, togetherMs: 200_000 });
    }
  }
  listening.write({ items: [0, 1, 2, 3].map((n) => itemOf(`yt:${prefix}${n}`)), plays, hours });
}

const voice = (id: string) => ({ id, isVoiceBased: () => true });
const guild = {
  id: "g1",
  channels: {
    cache: new Map<string, object>([
      ["vc-pub", voice("vc-pub")],
      ["vc-secret", voice("vc-secret")],
    ]),
  },
};
const everyone = { permissionsIn: () => ({ has: () => true }) };

put("pub", NOV, 10, 8, "vc-pub");
put("sec", NOV, 10, 4, "vc-secret");
put("dec", Date.UTC(2026, 11, 1), 2, 8, "vc-pub");

test("기간을 주지 않으면 가장 최근에 끝난 월이고, 다음 달의 재생은 집계하지 않는다", async () => {
  const r = await guildRecap(guild as never, everyone as never, null, { now: NOW });
  assert.ok(r.ok);
  assert.deepEqual([r.period, r.from, r.to, r.ongoing], [{ kind: "month", y: 2026, m: 11 }, NOV, Date.UTC(2026, 11, 1), false]);
  assert.deepEqual([r.recap.opened, cardOf(r.recap, "total")?.plays], [true, 120]);
});

test("열렸는지만 보는 조회는 같은 기간, 같은 보는 사람의 리캡 조회와 열림 여부가 같다(채널 조건, 기간 종류별 기준)", async () => {
  const sees = (ids: string[]) => ({ permissionsIn: (c: { id: string }) => ({ has: () => ids.includes(c.id) }) });
  const seen: boolean[] = [];
  for (const viewer of [everyone, sees(["vc-pub"]), sees(["vc-secret"]), sees([])]) {
    for (const period of [
      { kind: "month", y: 2026, m: 11 },
      { kind: "month", y: 2026, m: 12 },
      { kind: "quarter", y: 2026, q: 4 },
      { kind: "year", y: 2026 },
    ] as const) {
      const full = await guildRecap(guild as never, viewer as never, period, { now: NOW });
      const light = await guildRecapOpened(guild as never, viewer as never, period, NOW);
      assert.ok(full.ok && light.ok);
      assert.deepEqual([light.recording, light.opened], [full.recording, full.recap.opened], JSON.stringify(period));
      seen.push(light.opened);
    }
  }
  assert.ok(seen.includes(true) && seen.includes(false), "열린 경우와 열리지 않은 경우를 모두 견준다");
  // 끄면 삭제 시각이 남아 g1을 쓰는 다른 테스트에 영향을 주므로 다른 서버로 확인한다
  guilds.setEnabled("g-off", false);
  assert.deepEqual(await guildRecapOpened({ ...guild, id: "g-off" } as never, everyone as never, { kind: "month", y: 2026, m: 11 }, NOW), { ok: true, recording: false, opened: false });
});

test("기록이 있는 기간: 들은 재생이 있는 달과 그 달이 든 분기, 해만 알려 준다(기간 메뉴와 선택 칸)", async () => {
  const r = await guildRecap(guild as never, everyone as never, null, { now: NOW });
  assert.ok(r.ok);
  const has = new Set(r.available);
  for (const key of ["month:2026-10", "month:2026-11", "month:2026-12", "quarter:2026-4", "year:2026"]) assert.ok(has.has(key), key);
  for (const key of ["month:2026-09", "quarter:2026-3", "year:2025"]) assert.ok(!has.has(key), key);
});

// 역할로 채널을 열어 주는 서버: @everyone은 아무것도 못 보고 멤버 역할이 글 채널과 vc-gated를 본다. vc-secret은 운영진만, vc-gone은 지운 채널
const OCT = Date.UTC(2026, 9, 1);
put("opn", OCT, 10, 8, "vc-pub");
put("gat", OCT, 10, 8, "vc-gated");
put("hid", OCT, 10, 4, "vc-secret");
put("gon", OCT, 10, 2, "vc-gone");
type Who = { id: string; roles: string[]; bot?: boolean };
function gatedGuild(people: Who[], sees: Record<string, string[]>, { blocked = {} as Record<string, string[]>, fetchFails = false } = {}) {
  const asMember = (w: Who) => ({ id: w.id, user: { bot: Boolean(w.bot) }, roles: { cache: new Map(w.roles.map((r) => [r, r])) } });
  const channel = (id: string, voiceBased: boolean) => ({
    id,
    isVoiceBased: () => voiceBased,
    isThread: () => false,
    permissionsFor: (m: ReturnType<typeof asMember>) => ({ has: () => !(blocked[id] ?? []).includes(m.id) && [...m.roles.cache.keys()].some((r) => sees[id]?.includes(r)) }),
    permissionOverwrites: { cache: new Map((blocked[id] ?? []).map((who) => [who, { id: who, type: 1, allow: { has: () => false } }])) },
  });
  const guild = {
    id: "g1",
    ownerId: "owner",
    members: { fetch: async () => (fetchFails ? Promise.reject(new Error("timeout")) : new Map(people.map((w) => [w.id, asMember(w)]))) },
    channels: { cache: new Map(["vc-pub", "vc-gated", "vc-secret"].map((id) => [id, channel(id, true)])) },
  };
  return { guild, text: (id: string) => channel(id, false) };
}
const ROLES = { "vc-pub": ["g1", "r-member", "r-staff", "r-booster"], "vc-gated": ["r-member", "r-staff"], "vc-secret": ["r-staff"] };
const posted = async (g: ReturnType<typeof gatedGuild>, text: string) => {
  const r = await guildRecap(g.guild as never, everyone as never, { kind: "month", y: 2026, m: 10 }, { postTo: g.text(text) as never, now: NOW });
  assert.ok(r.ok);
  return cardOf(r.recap, "total")?.plays ?? 0;
};

test("채널에 올리는 리캡은 올리는 채널을 보는 사람이 모두 볼 수 있는 음성 채널의 재생만 집계한다(@everyone이 못 보는 채널도, 지운 채널은 빼고)", async () => {
  const people: Who[] = [
    { id: "a", roles: ["g1", "r-member"] },
    { id: "b", roles: ["g1", "r-member", "r-staff"] },
    { id: "bot", roles: ["g1", "r-bot"], bot: true },
  ];
  const g = gatedGuild(people, { ...ROLES, "tx-members": ["r-member", "r-staff", "r-bot"] });
  assert.equal(await posted(g, "tx-members"), 160, "vc-pub, vc-gated는 집계하고 운영진만 보는 vc-secret과 지운 vc-gone은 뺀다. 봇은 보는 사람이 아니다");
  const staffOnly = gatedGuild([...people, { id: "c", roles: ["g1", "r-staff"] }], { ...ROLES, "tx-staff": ["r-staff"] });
  assert.equal(await posted(staffOnly, "tx-staff"), 200, "운영진 채널에 올리면 운영진이 보는 세 채널을 모두 집계한다");
});

test("채널에 올리는 리캡: 그 채널을 보는 누군가가 못 보는 음성 채널은 빼고, 멤버 목록을 받지 못하면 빈 리캡이 아니라 실패로 답한다", async () => {
  const people: Who[] = [
    { id: "a", roles: ["g1", "r-member"] },
    { id: "muted", roles: ["g1", "r-member"] },
  ];
  const blocked = gatedGuild(people, { ...ROLES, "tx-members": ["r-member"] }, { blocked: { "vc-gated": ["muted"] } });
  assert.equal(await posted(blocked, "tx-members"), 80, "vc-gated에서 개인 차단된 사람이 있으면 vc-gated를 뺀다");
  const boosters = gatedGuild([{ id: "x", roles: ["g1", "r-booster"] }], { ...ROLES, "tx-boost": ["r-booster"] });
  assert.equal(await posted(boosters, "tx-boost"), 80, "부스터 전용 채널은 부스터가 보는 vc-pub만");
  const failed = gatedGuild(people, { ...ROLES, "tx-members": ["r-member"] }, { fetchFails: true });
  const reply = await guildRecap(failed.guild as never, everyone as never, { kind: "month", y: 2026, m: 10 }, { postTo: failed.text("tx-members") as never, now: NOW });
  assert.deepEqual(reply, { ok: false, code: "recap-audience-failed" });
  useLoggedIn({ messageContent: true, guildMembers: false });
  try {
    const off = gatedGuild(people, { ...ROLES, "tx-members": ["r-member"] });
    assert.equal((await guildRecap(off.guild as never, everyone as never, { kind: "month", y: 2026, m: 10 }, { postTo: off.text("tx-members") as never, now: NOW })).ok, false, "Server Members Intent가 꺼져 있다");
  } finally {
    _resetIntents();
  }
});

test("끝나지 않은 기간은 지금까지로 표시하고 작년의 같은 날까지와 견주며, 연간 리캡의 작년 비교는 작년 1월 1일부터 기록이 있을 때만 낸다", async () => {
  const now = await guildRecap(guild as never, everyone as never, { kind: "month", y: 2026, m: 12 }, { now: NOW });
  assert.ok(now.ok);
  assert.equal(now.ongoing, true);
  // 연간 리캡이 열리게(10시간) 올해 1월에 더 듣는다
  put("jan", Date.UTC(2026, 0, 5), 10, 8, "vc-pub");
  const year = await guildRecap(guild as never, everyone as never, { kind: "year", y: 2026 }, { now: NOW });
  assert.ok(year.ok);
  assert.deepEqual([year.recap.opened, cardOf(year.recap, "total")?.before], [true, null], "기록이 올해 시작했다");
  put("old", Date.UTC(2024, 11, 30), 1, 1, "vc-pub");
  put("last", Date.UTC(2025, 5, 1), 3, 8, "vc-pub");
  // 지금(12월 3일)보다 늦은 작년 12월 20일은 비교하지 않는다
  put("late", Date.UTC(2025, 11, 20), 1, 8, "vc-pub");
  const compared = await guildRecap(guild as never, everyone as never, { kind: "year", y: 2026 }, { now: NOW });
  assert.ok(compared.ok);
  assert.deepEqual(cardOf(compared.recap, "total")?.before?.plays, 24);
});

test("조회 워커: 기간 전에 라디오 구간으로 들은 곡과 가수는 새로 들은 곡, 새로 만난 가수가 아니고, 지난달 순위에도 든다", async () => {
  const { listeningDb } = await import("../../src/store/listening-db.ts");
  guilds.setTimeZone("g7", "UTC");
  const TITLES = ["Aimer - 残響散歌", "LiSA - 紅蓮華", "Ado - 唱", "YOASOBI - アイドル", "Eve - 廻廻奇譚"];
  const radioPlay = (id: string, at: number, titles: string[]): PlayRecord => ({
    ...playOf(id, "dl:radio7", at),
    guildId: "g7",
    kind: "radio",
    endedAt: at + 4 * HOUR,
    playedMs: 4 * HOUR,
    heardMs: 4 * HOUR,
    audioLengthMs: null,
    extra: { segments: titles.map((title, i) => ({ title, at: at + i * 600_000, heardMs: 240_000 })) },
  });
  const hourOf = (p: PlayRecord) => ({ playId: p.id, hour: Math.floor(p.startedAt / HOUR) * HOUR, channelId: "vc-pub", guildId: "g7", channelPublic: true, playedMs: p.playedMs, heardMs: p.heardMs, listenerMs: 2 * p.heardMs, togetherMs: p.heardMs });
  // 6월부터 기록이 있어 11월의 새로 들은 곡을 따진다. 10월에는 앞의 두 곡과 다른 영상 하나를 들었다(곡이 셋이라 10월 순위표가 나온다)
  const other = Array.from({ length: 3 }, (_, n) => ({ ...playOf(`g7-octx${n}`, "yt:g7x", OCT + 5 * DAY + n * HOUR), guildId: "g7" }));
  const plays = [radioPlay("g7-jun", Date.UTC(2026, 5, 10), []), ...Array.from({ length: 3 }, (_, d) => radioPlay(`g7-oct${d}`, OCT + d * DAY, TITLES.slice(0, 2))), ...other, ...Array.from({ length: 10 }, (_, d) => radioPlay(`g7-nov${d}`, NOV + d * DAY, [...TITLES, ...TITLES]))];
  listening.write({ items: [{ ...itemOf("dl:radio7"), platform: "direct", title: "Radio 7", lengthMs: null, kind: "radio" as never }, itemOf("yt:g7x")], plays, hours: plays.map(hourOf) });
  const put = listeningDb.get().prepare("INSERT OR REPLACE INTO track_info (target, kind, artists, title, evidence, evidence_source, song_key, rule_version, judged_at) VALUES (?, 'song', ?, ?, 'confirmed', 'radio-title', ?, 7, 0)");
  const targets = TITLES.map((t) => `seg:${t.toLowerCase()}`);
  TITLES.forEach((t, i) => {
    const [artist = "", title = ""] = t.split(" - ");
    put.run(targets[i], JSON.stringify([artist]), title, `${artist.toLowerCase()}\u0000${title}`);
  });
  const g7 = { ...guild, id: "g7" };
  try {
    const r = await guildRecap(g7 as never, everyone as never, { kind: "month", y: 2026, m: 11 }, { now: NOW });
    assert.ok(r.ok);
    assert.deepEqual(
      cardOf(r.recap, "newSongs")
        ?.entries.map((e) => e.title)
        .sort(),
      ["アイドル", "唱", "廻廻奇譚"].sort(),
    );
    assert.deepEqual(
      cardOf(r.recap, "newArtists")
        ?.entries.map((e) => e.title)
        .sort(),
      ["Ado", "Eve", "YOASOBI"].sort(),
    );
    const moves = new Map(cardOf(r.recap, "songs")?.entries.map((e) => [e.title, e.move]));
    assert.equal(typeof moves.get("残響散歌"), "number", "지난달에 라디오로 들은 곡은 지난달 순위표에 들었다");
  } finally {
    listeningDb
      .get()
      .prepare(`DELETE FROM track_info WHERE target IN (${targets.map(() => "?").join(", ")})`)
      .run(...targets);
  }
});
