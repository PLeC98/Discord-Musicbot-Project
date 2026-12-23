// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/discord/commands/privacy.ts, interactions/privacy-handler.ts: /privacy 패널의 상태별 설정 메뉴와 버튼, 바로 저장, 삭제 확인을 서버와 DM에서 지킨다

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { ButtonInteraction } from "discord.js";
import { openTempStore } from "../helpers/temp-store.ts";
import { closeStatsWorker } from "../../src/store/listening-query.ts";
import { interactionKind } from "../helpers/interaction-kind.ts";
import { textOf } from "../helpers/cv2.ts";
import { command, run } from "../helpers/commands.ts";

const temp = openTempStore("privacy-panel-");
const userSettings = await import("../../src/store/user-settings.ts");
const listening = await import("../../src/store/listening.ts");
const { listeningDb } = await import("../../src/store/listening-db.ts");
const { fakeWith, fakeBot } = await import("../helpers/fake.ts");
const secrets = await import("../../src/store/secrets.ts");
const interactionCreate = (await import("../../src/discord/events/interaction-create.ts")).default;
const privacy = await command("privacy");

after(async () => {
  await closeStatsWorker();
  temp.close();
});
beforeEach(() => {
  userSettings.removeAll();
  listeningDb.get().exec("DELETE FROM personal_plays; DELETE FROM items;");
});

type Payload = { components: Array<{ toJSON(): unknown }> };
type Node = { type: number; custom_id?: string; components?: Node[]; accessory?: Node; options?: Array<{ value: string }> };

// 패널 안의 버튼 custom_id
function buttonsOf(payload: Payload) {
  const out: string[] = [];
  const walk = (n: Node) => {
    if (n.type === 2 && n.custom_id) out.push(n.custom_id);
    for (const c of n.components ?? []) walk(c);
    if (n.accessory) walk(n.accessory);
  };
  for (const c of payload.components) walk(c.toJSON() as Node);
  return out;
}

// 설정 바꾸기 메뉴(privacy:action)의 항목 값. 메뉴가 없으면 빈 목록
function actionsOf(payload: Payload) {
  let out: string[] = [];
  const walk = (n: Node) => {
    if (n.type === 3 && n.custom_id === "privacy:action") out = (n.options ?? []).map((o) => o.value);
    for (const c of n.components ?? []) walk(c);
  };
  for (const c of payload.components) walk(c.toJSON() as Node);
  return out;
}

// 명령. inGuild가 거짓이면 DM
function slash({ inGuild = true } = {}) {
  const ix = {
    user: { id: "u1" },
    locale: "ko",
    guildId: inGuild ? "g1" : null,
    inGuild: () => inGuild,
    inCachedGuild: () => inGuild,
    replied: false,
    deferred: false,
    repliedWith: null as Payload | null,
    async reply(payload: Payload) {
      ix.repliedWith = payload;
    },
  };
  return ix;
}

// 패널의 버튼. inGuild가 거짓이면 DM의 버튼(dmButton). values가 있으면 메뉴
function press(customId: string, { inGuild = false, values, userId = "u1" }: { inGuild?: boolean; values?: string[]; userId?: string } = {}) {
  const ix = fakeWith<ButtonInteraction>()({
    ...interactionKind(values ? "select" : "button"),
    customId,
    values,
    user: { id: userId, displayName: "철수" },
    client: { user: { displayName: "음악봇", displayAvatarURL: () => "https://cdn.discordapp.com/avatars/1/a.png" } },
    locale: "ko",
    guildId: inGuild ? "g1" : null,
    guild: inGuild ? { id: "g1", name: "서버" } : null,
    member: inGuild ? { permissions: { has: () => false } } : null,
    message: { id: "m1", interactionMetadata: null },
    inGuild: () => inGuild,
    inCachedGuild: () => inGuild,
    replied: false,
    deferred: false,
    updatedWith: null as Payload | null,
    repliedWith: null as Payload | null,
    async update(payload: Payload) {
      ix.updatedWith = payload;
    },
    async reply(payload: Payload) {
      ix.repliedWith = payload;
    },
    // 먼저 받아 둔 버튼(오래 걸리는 받기, 계정 삭제)은 응답을 고치고 답은 후속 메시지로 보낸다
    async deferUpdate() {
      ix.deferred = true;
    },
    async editReply(payload: Payload) {
      ix.updatedWith = payload;
    },
    async followUp(payload: Payload) {
      ix.repliedWith = payload;
      return { id: "f1" };
    },
    async deleteReply() {},
  });
  return ix;
}

const clicked = async (customId: string, opts?: { inGuild?: boolean; values?: string[]; userId?: string }) => {
  const ix = press(customId, opts);
  await interactionCreate.execute(fakeBot(), ix);
  assert.ok(ix.updatedWith, customId);
  return ix.updatedWith;
};

// 해당 사용자의 개인 기록 하나(사용 중지 뒤에도 남은 기록이 있는 상태를 만든다)
// 1초 전에 끝난 재생. 지금 시각으로 쓰면 바로 이어 누른 삭제와 같은 밀리초가 되어 삭제 뒤의 기록으로 남는다
const recorded = (userId: string, at = Date.now() - 1000) =>
  listening.write({
    items: [{ key: "yt:aaaaaaaaaaa", platform: "youtube", title: "곡", uploader: null, uploaderId: null, thumbnail: null, lengthMs: null, kind: "track", seenAt: 0 }],
    personal: [{ userId, playId: "p1", guildId: "g1", itemKey: "yt:aaaaaaaaaaa", requestKey: null, kind: "track", startedAt: at, endedAt: at, recordedFrom: at, playedMs: 1000, heardMs: 1000, togetherMs: 0, audioLengthMs: null, displayLengthMs: null, endPositionMs: 1000, endReason: "finished", addedVia: null, mine: false, extra: {} }],
  });

test("켠 적이 없으면 꺼짐과 켜기 버튼. 서버와 DM 모두 같다", async () => {
  for (const inGuild of [true, false]) {
    const ix = slash({ inGuild });
    await run(privacy, ix);
    assert.deepEqual(buttonsOf(ix.repliedWith!), ["privacy:on", "privacy:export", "privacy:erase"]);
    assert.match(textOf(ix.repliedWith!), /현재 설정: \*\*꺼짐\*\*/);
  }
});

test("처음 켜면 만 14세 확인을 거쳐 저장하고(확인 시각), 설정 메뉴에 비공개 세션, 사용 중지, 사용 중지 및 기록 삭제를 둔다. 메뉴로 사용 중지하면 지난 기록이 있을 때 다시 사용과 기록 삭제", async () => {
  const ask = await clicked("privacy:on");
  assert.deepEqual(buttonsOf(ask), ["privacy:on-ok", "privacy:cancel"]);
  assert.match(textOf(ask), /만 14세 이상인가요[?]/);
  assert.doesNotMatch(textOf(ask), /현재 설정/, "청취 기록 패널의 머리말 없이 따로 묻는다");
  assert.equal(userSettings.listeningOf("u1"), null, "확인 화면은 저장하지 않는다");
  const on = await clicked("privacy:on-ok");
  assert.equal(userSettings.listeningOf("u1")?.on, true);
  assert.ok(userSettings.agreedAtOf("u1"), "만 14세 확인 시각");
  assert.deepEqual(actionsOf(on), ["incognito", "pause", "delete"]);
  assert.deepEqual(buttonsOf(on), ["privacy:export", "privacy:erase"], "켜져 있으면 켜기 버튼 대신 메뉴, 아래에 개인 데이터 버튼");
  assert.match(textOf(on), /현재 설정: \*\*사용 중\*\*/);

  const incognito = await clicked("privacy:action", { values: ["incognito"] });
  assert.ok(userSettings.listeningOf("u1")?.incognitoUntil, "메뉴로 비공개 세션을 켠다");
  assert.deepEqual(actionsOf(incognito), ["incognito-off", "pause", "delete"]);
  await clicked("privacy:action", { values: ["incognito-off"] });
  assert.equal(userSettings.listeningOf("u1")?.incognitoUntil, undefined);

  recorded("u1");
  const paused = await clicked("privacy:action", { inGuild: true, values: ["pause"] });
  assert.deepEqual(userSettings.listeningOf("u1"), { on: false, deletedAt: null });
  assert.deepEqual(actionsOf(paused), ["on", "delete"]);
  assert.match(textOf(paused), /사용 중지됨/);
});

test("꺼진 내 리캡에서 켜기를 누르면 만 14세 확인 화면에서 취소했을 때 보던 리캡으로 돌아간다", async () => {
  const ask = await clicked("privacy:on:recap:image:month:2026-10", { userId: "u-recap" });
  assert.deepEqual(buttonsOf(ask), ["privacy:on-ok", "recap:scope:me:image:month:2026-10"]);
  const back = await clicked("recap:scope:me:image:month:2026-10", { userId: "u-recap" });
  assert.match(textOf(back), /2026년 10월 리캡[\s\S]*내 청취 기록이 꺼져 있어요/);
  assert.equal(userSettings.listeningOf("u-recap"), null, "취소하면 저장하지 않는다");
});

test("삭제는 확인 화면을 거친다. 취소하면 그대로이고, 확인하면 삭제 시각을 남기고 꺼짐으로 보인다", async () => {
  await clicked("privacy:on-ok");
  recorded("u1");
  const confirm = await clicked("privacy:action", { values: ["delete"] });
  assert.deepEqual(buttonsOf(confirm), ["privacy:delete-ok", "privacy:cancel"]);
  assert.match(textOf(confirm), /개인 청취 기록을 삭제할까요[?]/);
  assert.doesNotMatch(textOf(confirm), /현재 설정/, "청취 기록 패널의 머리말 없이 따로 묻는다");
  assert.deepEqual(actionsOf(confirm), [], "확인 화면에는 메뉴가 없다");
  assert.equal(userSettings.listeningOf("u1")?.on, true, "확인 화면은 저장하지 않는다");

  const cancelled = await clicked("privacy:cancel");
  assert.deepEqual(actionsOf(cancelled), ["incognito", "pause", "delete"]);

  const deleted = await clicked("privacy:delete-ok");
  const setting = userSettings.listeningOf("u1");
  assert.equal(setting?.on, false);
  assert.ok(setting?.deletedAt);
  assert.deepEqual(buttonsOf(deleted), ["privacy:on", "privacy:export", "privacy:erase"], "남은 기록이 없으면 꺼짐");
});

test("보관 기간을 줄이면 확인 버튼을 거치고(무기한에서 정하는 것도), 늘리면 바로 저장한다. 취소하면 그대로다", async () => {
  await clicked("privacy:on-ok");
  const confirm = await clicked("privacy:retention", { values: ["13"] });
  assert.equal(userSettings.retentionOf("u1"), null, "확인 화면은 저장하지 않는다");
  assert.deepEqual(buttonsOf(confirm), ["privacy:retention-ok:13", "privacy:cancel"]);
  assert.match(textOf(confirm), /13개월로 줄이면/);

  await clicked("privacy:cancel");
  assert.equal(userSettings.retentionOf("u1"), null);

  await clicked("privacy:retention-ok:13");
  assert.equal(userSettings.retentionOf("u1"), 13);
  await clicked("privacy:retention", { values: ["25"] });
  assert.equal(userSettings.retentionOf("u1"), 25, "늘리기는 바로 저장한다");
  await clicked("privacy:retention", { values: ["forever"] });
  assert.equal(userSettings.retentionOf("u1"), null, "무기한은 늘리기라 바로 저장한다");
});

test("확인한 적이 있으면 다시 켤 때는 묻지 않는다", async () => {
  await clicked("privacy:on-ok");
  recorded("u1");
  await clicked("privacy:action", { values: ["pause"] });
  const resumed = await clicked("privacy:action", { values: ["on"] });
  assert.equal(userSettings.listeningOf("u1")?.on, true);
  assert.deepEqual(actionsOf(resumed), ["incognito", "pause", "delete"]);
});

test("개인 데이터 받기는 본인에게만 보이는 새 답에 묶음을 첨부하고, 10분 안에 다시 누르면 남은 시간을 알린다", async () => {
  await clicked("privacy:on-ok");
  const ix = press("privacy:export");
  await interactionCreate.execute(fakeBot(), ix);
  const sent = ix.repliedWith as unknown as { files?: Array<{ name: string; attachment: Buffer }> };
  assert.equal(sent.files?.[0].name, "my-data.zip");
  assert.ok((sent.files?.[0].attachment.length ?? 0) > 0);
  const again = press("privacy:export");
  await interactionCreate.execute(fakeBot(), again);
  assert.match(textOf(again.repliedWith!), /10분에 한 번만 받을 수 있어요. 10분 뒤에/);
});

test("계정 삭제는 따로 그린 확인 화면을 거치고, 확인하면 내 설정이 없어지고 결과를 그린다", async () => {
  secrets._useKey(Buffer.alloc(32, 3).toString("base64"));
  try {
    await clicked("privacy:on-ok");
    const confirm = await clicked("privacy:erase");
    assert.deepEqual(buttonsOf(confirm), ["privacy:erase-ok", "privacy:cancel"]);
    assert.match(textOf(confirm), /계정을 삭제할까요\?/);
    assert.doesNotMatch(textOf(confirm), /현재 설정|내 청취 기록/, "청취 기록 패널의 머리말 없이 따로 묻는다");
    assert.match(textOf(confirm), /[*][*]삭제되는 데이터[*][*]: 개인 청취 기록/);
    assert.match(textOf(confirm), /[*][*]주의[*][*]: 이 동작은 파괴적인 동작이며 [*][*]되돌릴 수 없어요[*][*][.]/);
    assert.equal(userSettings.listeningOf("u1")?.on, true, "확인 화면은 지우지 않는다");
    const done = await clicked("privacy:erase-ok");
    assert.equal(userSettings.listeningOf("u1"), null);
    assert.equal(userSettings.agreedAtOf("u1"), null);
    assert.match(textOf(done), /계정을 삭제했어요/);
  } finally {
    secrets._useKey();
  }
});
