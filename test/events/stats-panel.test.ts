// src/discord/commands/stats.ts, interactions/stats-handler.ts, src/ui/stats-panel.ts: /stats 패널. 본인에게만, DM에서도(DM은 내 통계만).
// 응답을 미뤄 두고 조회한 뒤 고친다. 기간과 목록은 메뉴로, 서버 통계와 내 통계는 버튼으로 바꾼다. 저장은 임시 DB, 조회는 실제 워커

import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { StringSelectMenuInteraction } from "discord.js";
import { openTempStore } from "../helpers/temp-store.ts";
import { interactionKind } from "../helpers/interaction-kind.ts";
import { textOf } from "../helpers/cv2.ts";
import { command, run } from "../helpers/commands.ts";

const temp = openTempStore("stats-panel-");
const { closeStatsWorker } = await import("../../src/store/listening-query.ts");
after(async () => {
  await closeStatsWorker();
  temp.close();
});
const listening = await import("../../src/store/listening.ts");
const userSettings = await import("../../src/store/user-settings.ts");
const { fakeWith, fakeBot } = await import("../helpers/fake.ts");
const interactionCreate = (await import("../../src/discord/events/interaction-create.ts")).default;
const stats = await command("stats");

const NOW = Date.now();
const item = (key: string, title: string) => ({ key, platform: "youtube", title, uploader: "채널 *별*", uploaderId: "UC1", thumbnail: null, lengthMs: 200_000, kind: "track" as const, seenAt: NOW });
const playOf = (id: string, itemKey: string) => ({
  id,
  guildId: "g1",
  itemKey,
  requestKey: null,
  kind: "track" as const,
  startedAt: NOW - 3_600_000,
  endedAt: NOW - 3_400_000,
  recordedFrom: NOW - 3_600_000,
  playedMs: 200_000,
  heardMs: 200_000,
  audioLengthMs: 200_000,
  displayLengthMs: null,
  displayLengthSource: null,
  endPositionMs: 200_000,
  endReason: "finished" as const,
  addedVia: "link",
  autoplayGenre: null,
  autoplaySource: null,
  loopMode: null,
  replayed: false,
  listeners: { start: 1, end: 1, over30s: 1, max: 1, joins: 0, leaves: 0, undetermined: 0 },
  extra: { heard: [[0, 200_000]] as Array<[number, number]> },
});
const hour = (playId: string) => ({ playId, hour: Math.floor((NOW - 3_600_000) / 3_600_000) * 3_600_000, channelId: "vc1", guildId: "g1", channelPublic: true, playedMs: 200_000, heardMs: 200_000, listenerMs: 200_000, togetherMs: 0 });
listening.write({ items: [item("yt:a", "곡 A"), item("yt:b", "곡 B")], plays: [playOf("p1", "yt:a"), playOf("p2", "yt:a"), playOf("p3", "yt:b")], hours: [hour("p1"), hour("p2"), hour("p3")] });

type Payload = { components: Array<{ toJSON(): unknown }> };
type Node = { type: number; custom_id?: string; url?: string; components?: Node[]; options?: Array<{ value: string; default?: boolean }> };
function controlsOf(payload: Payload) {
  const out: Node[] = [];
  const walk = (n: Node) => {
    if (n.type === 2 || n.type === 3) out.push(n);
    for (const c of n.components ?? []) walk(c);
  };
  for (const c of payload.components) walk(c.toJSON() as Node);
  return out;
}

const guild = { id: "g1", name: "서버", channels: { cache: new Map([["vc1", { id: "vc1", isVoiceBased: () => true }]]) } };
const member = { permissionsIn: () => ({ has: () => true }), permissions: { has: () => false } };

function slash({ inGuild = true } = {}) {
  const ix = {
    user: { id: "u1" },
    locale: "ko",
    guildId: inGuild ? "g1" : null,
    guild: inGuild ? guild : null,
    member: inGuild ? member : null,
    inGuild: () => inGuild,
    inCachedGuild: () => inGuild,
    replied: false,
    deferred: false,
    editedWith: null as Payload | null,
    async deferReply() {
      ix.deferred = true;
    },
    async editReply(payload: Payload) {
      ix.editedWith = payload;
    },
  };
  return ix;
}

async function pick(kind: "select" | "button", customId: string, value?: string, { inGuild = true } = {}) {
  const ix = fakeWith<StringSelectMenuInteraction>()({
    ...interactionKind(kind),
    customId,
    values: value ? [value] : [],
    user: { id: "u1" },
    locale: "ko",
    guildId: inGuild ? "g1" : null,
    guild: inGuild ? guild : null,
    member: inGuild ? member : null,
    message: { id: "m1", interactionMetadata: null },
    inGuild: () => inGuild,
    inCachedGuild: () => inGuild,
    replied: false,
    deferred: false,
    editedWith: null as Payload | null,
    async deferUpdate() {
      ix.deferred = true;
    },
    async editReply(payload: Payload) {
      ix.editedWith = payload;
    },
    async reply() {},
    async followUp() {
      return { id: "f1" };
    },
    async deleteReply() {},
  });
  await interactionCreate.execute(fakeBot(), ix);
  assert.ok(ix.editedWith, customId);
  return ix.editedWith;
}

test("서버 안에서는 서버 통계부터: 요약, 많이 들은 곡 Top, 기간과 목록 메뉴, 내 통계 버튼. 제목과 채널의 마크다운은 이스케이프한다", async () => {
  const ix = slash();
  await run(stats, ix);
  const text = textOf(ix.editedWith!);
  assert.match(text, /서버 통계/);
  assert.match(text, /재생 \*\*3번\*\*/);
  assert.ok(text.includes(String.raw`1. 곡 A (채널 \*별\*) (2번, 6분)`), text);
  assert.match(text, /최근 4주 \| 시간대 /);
  const ids = controlsOf(ix.editedWith!).map((c) => c.custom_id);
  assert.deepEqual(ids, ["stats:period:guild:songs", "stats:list:guild:weeks4", "stats:scope:me:weeks4:songs"]);
});

test("메뉴로 목록과 기간을 바꾸고, 버튼으로 내 통계로 간다. 내 기록을 켜지 않았으면 그 안내", async () => {
  const channels = textOf(await pick("select", "stats:list:guild:weeks4", "channels"));
  assert.match(channels, /많이 들은 채널/);
  assert.ok(channels.includes(String.raw`1. 채널 \*별\* (10분, 1일)`), channels);
  const year = await pick("select", "stats:period:guild:channels", "year");
  assert.match(textOf(year), /올해 \|/);
  assert.equal(controlsOf(year)[0]?.options?.find((o) => o.default)?.value, "year");
  const mine = await pick("button", "stats:scope:me:year:channels");
  assert.match(textOf(mine), /내 청취 기록이 꺼져 있어요/);
  assert.deepEqual(
    controlsOf(mine).map((c) => c.custom_id),
    ["stats:scope:guild:year:channels"],
    "기록이 꺼져 있으면 메뉴 없이 서버 통계 버튼만",
  );
});

test("DM에서는 내 통계만, 서버 통계 버튼이 없다", async () => {
  userSettings.setListening("u1", { on: true, deletedAt: null });
  const ix = slash({ inGuild: false });
  await run(stats, ix);
  assert.match(textOf(ix.editedWith!), /내 통계/);
  assert.match(textOf(ix.editedWith!), /이 기간에 들은 기록이 없어요/);
  assert.ok(!controlsOf(ix.editedWith!).some((c) => c.custom_id?.startsWith("stats:scope")));
  const changed = await pick("select", "stats:period:guild:songs", "all", { inGuild: false });
  assert.match(textOf(changed), /내 통계/, "DM의 메뉴는 서버 통계를 가리켜도 내 통계");
});
