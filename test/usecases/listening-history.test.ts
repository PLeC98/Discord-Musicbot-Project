// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/listening-history.ts: 보는 사람이 볼 수 있는 음성 채널의 재생만, 모자라면 더 읽어 한 페이지를 채운다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";
import * as listening from "../../src/store/listening.ts";
import { recentPlaysFor } from "../../src/usecases/listening-history.ts";
import type { PlayRecord } from "../../src/store/listening.ts";
import type { Guild, GuildMember } from "discord.js";

const store = openTempStore("listening-history-");
after(() => store.close());

const HOUR = 3_600_000;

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

// 재생 하나를 그 채널(공개 여부)에서 쓴다
function put(id: string, startedAt: number, channels: Array<[string, boolean]>) {
  listening.write({ plays: [playOf(id, startedAt)], hours: channels.map(([channelId, channelPublic]) => ({ playId: id, hour: Math.floor(startedAt / HOUR) * HOUR, channelId, guildId: "g1", channelPublic, playedMs: 1000, heardMs: 1000, listenerMs: 1000, togetherMs: 0 })) });
}

// 지금 있는 채널: open(보는 사람이 볼 수 있다), secret(볼 수 없다). gone은 삭제된 채널이다
const guild = {
  id: "g1",
  channels: {
    cache: new Map([
      ["open", { id: "open" }],
      ["secret", { id: "secret" }],
    ]),
  },
} as unknown as Pick<Guild, "id" | "channels">;
const viewer = { permissionsIn: (channel: { id: string }) => ({ has: () => channel.id === "open" }) } as unknown as Pick<GuildMember, "permissionsIn">;

test("볼 수 있는 채널의 재생만, 삭제된 채널은 기록 당시 공개였던 것만 보인다", () => {
  put("a", 1 * HOUR, [["open", false]]);
  put("b", 2 * HOUR, [["secret", true]]);
  put("c", 3 * HOUR, [["gone", true]]);
  put("d", 4 * HOUR, [["gone", false]]);
  put("e", 5 * HOUR, [
    ["open", true],
    ["secret", true],
  ]);
  put("f", 6 * HOUR, []);
  const { plays, more } = recentPlaysFor(guild, viewer);
  assert.deepEqual(
    plays.map((p) => p.id),
    ["c", "a"],
    "지금 볼 수 없는 채널을 하나라도 거친 재생, 채널을 모르는 재생은 빠진다",
  );
  assert.equal(more, false);
});

test("볼 수 없는 재생이 많아도 더 읽어 한 페이지를 채우고, 이어 볼 곳을 알려 준다", () => {
  for (let i = 0; i < 10; i++) put(`s${i}`, 100 * HOUR + i * HOUR, [["secret", false]]);
  for (let i = 0; i < 3; i++) put(`o${i}`, 90 * HOUR + i * HOUR, [["open", false]]);
  const first = recentPlaysFor(guild, viewer, { limit: 2 });
  assert.deepEqual(
    first.plays.map((p) => p.id),
    ["o2", "o1"],
  );
  assert.equal(first.more, true);
  const second = recentPlaysFor(guild, viewer, { limit: 2, before: first.next });
  assert.deepEqual(
    second.plays.map((p) => p.id),
    ["o0", "c"],
  );
  const third = recentPlaysFor(guild, viewer, { limit: 2, before: second.next });
  assert.deepEqual(
    third.plays.map((p) => p.id),
    ["a"],
  );
  assert.equal(third.more, false);
});
