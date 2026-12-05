// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/listening-history.ts: 시작 시각이 같은 재생도 더 보기나 "찾은 것 모두 지우기"의 경계에서 빠지지 않는다(자리가 시작 시각과 재생 id의 짝)

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";
import * as listening from "../../src/store/listening.ts";
import * as userSettings from "../../src/store/user-settings.ts";
import { countMyHistory, deleteMyHistory, myPlaysFor, recentPlaysFor } from "../../src/usecases/listening-history.ts";
import type { PlayRecord } from "../../src/store/listening.ts";
import type { PersonalRecord } from "../../src/store/listening-personal.ts";
import type { Guild, GuildMember } from "discord.js";

const store = openTempStore("history-cursor-");
after(() => store.close());
const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 2, 12);

const itemOf = (id: string) => ({ key: `yt:${id}`, platform: "youtube", title: `곡 ${id}`, uploader: "채널", uploaderId: null, thumbnail: null, lengthMs: null, kind: "track" as const, seenAt: 0 });
function mine(userId: string, id: string, startedAt: number, item = id, reason: PersonalRecord["endReason"] = "finished") {
  const row: PersonalRecord = { userId, playId: id, guildId: "g1", itemKey: `yt:${item}`, requestKey: null, kind: "track", startedAt, endedAt: startedAt + 1000, recordedFrom: startedAt, playedMs: 1000, heardMs: 1000, togetherMs: 0, audioLengthMs: null, displayLengthMs: null, endPositionMs: 1000, endReason: reason, addedVia: null, mine: false, extra: {} };
  listening.write({ items: [itemOf(item)], personal: [row], personalHours: [{ userId, playId: id, hour: Math.floor(startedAt / HOUR) * HOUR, guildId: "g1", heardMs: 1000, togetherMs: 0 }] });
}
const playOf = (id: string, startedAt: number): PlayRecord => ({
  id,
  guildId: "g1",
  itemKey: `yt:${id}`,
  requestKey: null,
  kind: "track",
  startedAt,
  endedAt: startedAt + 1000,
  recordedFrom: startedAt,
  playedMs: 1000,
  heardMs: 1000,
  audioLengthMs: null,
  displayLengthMs: null,
  displayLengthSource: null,
  endPositionMs: 1000,
  endReason: "finished",
  addedVia: null,
  autoplayGenre: null,
  autoplaySource: null,
  loopMode: null,
  replayed: false,
  listeners: { start: 1, end: 1, over30s: 0, max: 1, joins: 0, leaves: 0, undetermined: 0 },
  extra: {},
});
function put(id: string, startedAt: number) {
  listening.write({ items: [itemOf(id)], plays: [playOf(id, startedAt)], hours: [{ playId: id, hour: Math.floor(startedAt / HOUR) * HOUR, channelId: "open", guildId: "g1", channelPublic: true, playedMs: 1000, heardMs: 1000, listenerMs: 1000, togetherMs: 0 }] });
}
const guild = { id: "g1", name: "서버", channels: { cache: new Map([["open", { id: "open" }]]) } } as unknown as Pick<Guild, "id" | "name" | "channels">;
const viewer = { permissionsIn: () => ({ has: () => true }) } as unknown as Pick<GuildMember, "permissionsIn">;
const ALL = { q: null, range: null };

test("내 기록: 더 보기 경계에 시작 시각이 같은 두 행이 걸려도 모두 보인다", () => {
  userSettings.setListening("u2", { on: true, deletedAt: null });
  for (let i = 0; i < 29; i++) mine("u2", `p${i}`, NOW - i * HOUR);
  const tie = NOW - 29 * HOUR;
  mine("u2", "tieA", tie, "tie", "paused");
  mine("u2", "tieB", tie, "tie", "finished");
  mine("u2", "p31", NOW - 31 * HOUR);
  const first = myPlaysFor("u2", { now: NOW });
  assert.equal(first.plays.length, 30);
  const second = myPlaysFor("u2", { now: NOW, before: first.next });
  const seen = [...first.plays, ...second.plays].map((p) => p.playId);
  assert.equal(seen.length, 32);
  assert.equal(new Set(seen).size, 32, "겹치는 줄 없이");
});

test("내 기록: 찾은 것 모두 지우기가 500개 경계의 같은 시각 행도 세고 지운다", async () => {
  userSettings.setListening("u3", { on: true, deletedAt: null });
  for (let i = 0; i < 499; i++) mine("u3", `d${i}`, NOW - (i + 1) * 60_000, `d${i}`);
  const tie = NOW - 600 * 60_000;
  mine("u3", "dTieA", tie, "dtie", "paused");
  mine("u3", "dTieB", tie, "dtie");
  mine("u3", "dLast", NOW - 700 * 60_000);
  assert.equal(await countMyHistory("u3", ALL, null, NOW), 502);
  assert.deepEqual(await deleteMyHistory("u3", { query: ALL }, NOW), { ok: true, deleted: 502 });
  assert.deepEqual(myPlaysFor("u3", { now: NOW }).plays, []);
});

test("서버 기록: 더 보기 경계에 시작 시각이 같은 두 재생이 걸려도 모두 보인다", () => {
  for (let i = 0; i < 29; i++) put(`s${i}`, NOW - i * HOUR);
  const tie = NOW - 29 * HOUR;
  put("sTieA", tie);
  put("sTieB", tie);
  put("s31", NOW - 31 * HOUR);
  const first = recentPlaysFor(guild, viewer, { now: NOW });
  const second = recentPlaysFor(guild, viewer, { now: NOW, before: first.next });
  const seen = [...first.plays, ...second.plays].map((p) => p.id);
  assert.equal(new Set(seen).size, 32);
});
