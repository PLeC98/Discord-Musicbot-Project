// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/listening-history.ts, src/usecases/listening-settings.ts: 청취 기록 찾기, 지우기(권한, 볼 수 있는 채널, 끝난 재생, 서버와 개인은 따로)와 비공개 세션

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";
import * as listening from "../../src/store/listening.ts";
import * as userSettings from "../../src/store/user-settings.ts";
import { countGuildHistory, countMyHistory, deleteGuildHistory, deleteMyHistory, myPlaysFor, recentPlaysFor } from "../../src/usecases/listening-history.ts";
import { personalState, setIncognito, watchPersonal } from "../../src/usecases/listening-settings.ts";
import type { PlayRecord } from "../../src/store/listening.ts";
import type { PersonalRecord } from "../../src/store/listening-personal.ts";
import type { Guild, GuildMember } from "discord.js";

const store = openTempStore("listening-history-delete-");
after(() => store.close());

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 2, 12);

const playOf = (id: string, startedAt: number, ended = true): PlayRecord => ({
  id,
  guildId: "g1",
  itemKey: `yt:${id}`,
  requestKey: null,
  kind: "track",
  startedAt,
  endedAt: ended ? startedAt + 1000 : null,
  recordedFrom: startedAt,
  playedMs: 1000,
  heardMs: 1000,
  audioLengthMs: null,
  displayLengthMs: null,
  displayLengthSource: null,
  endPositionMs: 1000,
  endReason: ended ? "finished" : null,
  addedVia: null,
  autoplayGenre: null,
  autoplaySource: null,
  loopMode: null,
  replayed: false,
  listeners: { start: 1, end: 1, over30s: 0, max: 1, joins: 0, leaves: 0, undetermined: 0 },
  extra: {},
});
const itemOf = (id: string, title: string) => ({ key: `yt:${id}`, platform: "youtube", title, uploader: "채널", uploaderId: null, thumbnail: null, lengthMs: null, kind: "track" as const, seenAt: 0 });

// 서버 재생 하나(그 채널에서)
function put(id: string, title: string, startedAt: number, channel = "open", ended = true) {
  listening.write({ items: [itemOf(id, title)], plays: [playOf(id, startedAt, ended)], hours: [{ playId: id, hour: Math.floor(startedAt / HOUR) * HOUR, channelId: channel, guildId: "g1", channelPublic: false, playedMs: 1000, heardMs: 1000, listenerMs: 1000, togetherMs: 0 }] });
}

// 개인 기록 하나(서버 재생과 같은 id를 쓴다)
function mine(userId: string, id: string, title: string, startedAt: number, guildId = "g1") {
  const row: PersonalRecord = { userId, playId: id, guildId, itemKey: `yt:${id}`, requestKey: null, kind: "track", startedAt, endedAt: startedAt + 1000, recordedFrom: startedAt, playedMs: 1000, heardMs: 1000, togetherMs: 0, audioLengthMs: null, displayLengthMs: null, endPositionMs: 1000, endReason: "finished", addedVia: null, mine: false, extra: {} };
  listening.write({ items: [itemOf(id, title)], personal: [row], personalHours: [{ userId, playId: id, hour: Math.floor(startedAt / HOUR) * HOUR, guildId, heardMs: 1000, togetherMs: 0 }] });
}

const guild = {
  id: "g1",
  name: "서버",
  channels: {
    cache: new Map([
      ["open", { id: "open" }],
      ["secret", { id: "secret" }],
    ]),
  },
} as unknown as Pick<Guild, "id" | "name" | "channels">;
const viewer = { permissionsIn: (channel: { id: string }) => ({ has: () => channel.id === "open" }) } as unknown as Pick<GuildMember, "permissionsIn">;
const member = (manager: boolean) => ({ permissions: { has: () => manager }, user: { tag: "관리자" } }) as unknown as GuildMember;
const ALL = { q: null, range: null };

test("서버 기록 찾기: 제목, 올린 사람에 든 글(영문 대소문자 무시)과 기간으로 거른다", () => {
  put("s1", "Aimer - 残響散歌", NOW - 2 * HOUR);
  put("s2", "YOASOBI - アイドル", NOW - 30 * 60_000);
  put("s3", "aimer - Ref:rain", NOW - 10 * 24 * HOUR);
  const ids = (q: string | null, range: "hour" | "week" | null) => recentPlaysFor(guild, viewer, { query: { q, range }, now: NOW }).plays.map((p) => p.id);
  assert.deepEqual(ids("AIMER", null), ["s1", "s3"]);
  assert.deepEqual(ids(null, "hour"), ["s2"]);
  assert.deepEqual(ids("aimer", "week"), ["s1"]);
  assert.deepEqual(ids("없는 곡", null), []);
});

test("서버 기록 지우기: 서버 관리자만, 볼 수 있는 채널의 끝난 재생만 지우고 개인 기록은 그대로다", async () => {
  put("g-a", "지울 곡", NOW - 3 * HOUR);
  put("g-b", "지울 곡", NOW - 4 * HOUR, "secret");
  put("g-c", "지울 곡", NOW - 1000, "open", false);
  userSettings.setListening("u1", { on: true, deletedAt: null });
  mine("u1", "g-a", "지울 곡", NOW - 3 * HOUR);
  assert.deepEqual(await deleteGuildHistory({ guild, member: member(false), viewer }, { ids: ["g-a"] }, NOW), { ok: false, code: "must-server-manager" });
  assert.equal(await countGuildHistory(guild, viewer, { q: "지울 곡", range: null }, NOW), 1, "볼 수 없는 채널, 재생 중인 것은 세지 않는다");
  assert.deepEqual(await deleteGuildHistory({ guild, member: member(true), viewer }, { query: { q: "지울 곡", range: null } }, NOW), { ok: true, deleted: 1 });
  const left = listening.recent("g1", { limit: 50 }).map((p) => p.id);
  assert.ok(!left.includes("g-a"));
  assert.ok(left.includes("g-b") && left.includes("g-c"), "볼 수 없는 채널의 재생, 재생 중인 재생은 남는다");
  assert.deepEqual(
    myPlaysFor("u1", { now: NOW }).plays.map((p) => p.playId),
    ["g-a"],
    "멤버의 개인 기록은 각자의 것이다",
  );
});

test("내 기록 지우기: 고른 것, 찾기 결과(서버 거르기 포함)만 지운다", async () => {
  userSettings.setListening("u2", { on: true, deletedAt: null });
  mine("u2", "m1", "Lemon", NOW - 2 * HOUR, "g1");
  mine("u2", "m2", "Lemon", NOW - 3 * HOUR, "g2");
  mine("u2", "m3", "Flamingo", NOW - 4 * HOUR, "g1");
  assert.deepEqual(await deleteMyHistory("u2", { ids: ["m3"] }, NOW), { ok: true, deleted: 1 });
  assert.equal(await countMyHistory("u2", { q: "lemon", range: null }, "g2", NOW), 1);
  assert.deepEqual(await deleteMyHistory("u2", { query: { q: "lemon", range: null }, guildId: "g2" }, NOW), { ok: true, deleted: 1 });
  assert.deepEqual(
    myPlaysFor("u2", { now: NOW }).plays.map((p) => p.playId),
    ["m1"],
  );
  assert.deepEqual(await deleteMyHistory("nobody", { query: ALL }, NOW), { ok: true, deleted: 0 }, "설정이 없으면 지울 것이 없다");
});

test("비공개 세션: 기록이 켜져 있을 때만 켜고, 끄면 켜짐이다. 끝나는 때가 지나면 설정에서 지운다", () => {
  assert.deepEqual(setIncognito("u4", 60, NOW), { ok: false, code: "personal-listening-off" });
  assert.deepEqual(setIncognito("u4", 0, NOW), { ok: false, code: "incognito-time-invalid" }, "1분 ~ 24시간 밖");
  assert.deepEqual(setIncognito("u4", 1441, NOW), { ok: false, code: "incognito-time-invalid" });
  userSettings.setListening("u4", { on: true, deletedAt: null });
  const on = setIncognito("u4", 60, NOW);
  assert.ok(on.ok);
  assert.deepEqual(personalState("u4", NOW + 1000), { kind: "incognito", until: NOW + HOUR });
  assert.deepEqual(personalState("u4", NOW + HOUR), { kind: "on" }, "끝나는 때부터는 켜짐");
  assert.ok(setIncognito("u4", null, NOW).ok);
  assert.equal(userSettings.listeningOf("u4")?.incognitoUntil, undefined);

  userSettings.setListening("u4", { on: true, deletedAt: null, incognitoUntil: Date.now() - 1000 });
  const stop = watchPersonal();
  stop();
  assert.equal(userSettings.listeningOf("u4")?.incognitoUntil, undefined, "기동 때 지난 비공개 세션을 지운다");
});
