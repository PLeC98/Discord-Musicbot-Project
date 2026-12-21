// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/discord/interactions/settings-panel-handler.ts, commands/setting: /setting 한 화면(DJ 역할, SponsorBlock, 연령 제한 콘텐츠).
// 선택하거나 누르면 바로 저장하고 화면을 현재 값으로 다시 그린다. 봇 전체에서 끈 기능의 부분은 없다. 서버 설정은 진짜를 임시 DB로 쓴다.

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { PermissionFlagsBits, type ButtonInteraction, type RoleSelectMenuInteraction, type StringSelectMenuInteraction } from "discord.js";

import { openTempStore, whenSettingsBroken } from "../helpers/temp-store.ts";
import { interactionKind, type InteractionKind } from "../helpers/interaction-kind.ts";
import { screenOf, textOf, selectOf } from "../helpers/cv2.ts";
import { listeningOn } from "../../src/usecases/listening-settings.ts";
import { guildRetention } from "../../src/usecases/listening-retention.ts";
import { textFor } from "../../src/ui/text/index.ts";
const KO = textFor("ko");
const temp = openTempStore("settings-panel-");
const settings = await import("../../src/store/guild-settings.ts");
const documents = await import("../../src/config/documents.ts");
const config = (await import("../../src/config/index.ts")).default;
const { fakeWith, fakeBot } = await import("../helpers/fake.ts");
const interactionCreate = (await import("../../src/discord/events/interaction-create.ts")).default;
const { panel } = await import("../../src/discord/interactions/settings-panel-handler.ts");
const sponsorOn = config.sponsorblock.enabled;
after(() => {
  config.sponsorblock.enabled = sponsorOn;
  documents._use("age-content");
  temp.close();
});
beforeEach(() => {
  temp.settings().exec("DELETE FROM guild_settings");
  settings.forgetCache();
  config.sponsorblock.enabled = true;
  documents._use("age-content", { enabled: true, changedAt: 1 });
});

// rbot은 봇 역할(사람에게 줄 수 없어 DJ 역할로 받지 않는다)
const guild = {
  id: "g1",
  roles: {
    cache: new Map([
      ["r1", { id: "r1" }],
      ["r2", { id: "r2" }],
      ["rbot", { id: "rbot", tags: { botId: "bot" } }],
    ]),
  },
} as unknown as Parameters<typeof panel>[1];

type Payload = { components: Array<{ toJSON(): unknown }> };
type Node = { type: number; custom_id?: string; label?: string; style?: number; disabled?: boolean; components?: Node[]; accessory?: Node };

// 버튼 전부(섹션 옆 버튼 포함)
function buttonsOf(payload: Payload) {
  const out: Node[] = [];
  const walk = (n: Node) => {
    if (n.type === 2) out.push(n);
    for (const c of n.components ?? []) walk(c);
    if (n.accessory) walk(n.accessory);
  };
  for (const c of payload.components) walk(c.toJSON() as Node);
  return out;
}
// 컴포넌트 수(디스코드가 세는 대로: 안에 든 것, 섹션 옆 것까지)
function countOf(payload: Payload) {
  let count = 0;
  const walk = (n: Node) => {
    count++;
    for (const c of n.components ?? []) walk(c);
    if (n.accessory) walk(n.accessory);
  };
  for (const c of payload.components) walk(c.toJSON() as Node);
  return count;
}

function fakeInteraction(kind: InteractionKind, customId: string, { values = [] as string[], canManage = true } = {}) {
  const ix = fakeWith<ButtonInteraction | RoleSelectMenuInteraction | StringSelectMenuInteraction>()({
    customId,
    values,
    guild,
    message: { id: "m1" },
    member: { user: { tag: "관리자" }, permissions: { has: (p: bigint) => canManage && p === PermissionFlagsBits.ManageGuild } },
    ...interactionKind(kind),
    replied: false,
    deferred: false,
    repliedWith: null as unknown,
    updatedWith: null as Payload | null,
    followedWith: null as unknown,
    deleted: false,
    async deferUpdate() {
      ix.deferred = true;
    },
    async deleteReply() {
      ix.deleted = true;
    },
    async reply(payload: unknown) {
      ix.repliedWith = payload;
    },
    async update(payload: Payload) {
      ix.updatedWith = payload;
    },
    async followUp(payload: unknown) {
      ix.followedWith = payload;
      return { id: "m2" };
    },
  });
  return ix;
}

const run = async (ix: ReturnType<typeof fakeInteraction>) => {
  await interactionCreate.execute(fakeBot(), ix);
  return ix;
};
const render = async () => ({ components: [await panel(KO, guild)] });

test("한 화면에 다섯 부분(DJ, SponsorBlock, 연령 제한, 청취 기록, 리캡 공지). 컴포넌트 40, 글자 4000 한도 안", async () => {
  const shown = await render();
  const text = textOf(shown);
  assert.match(text, /### .*서버 설정/);
  assert.match(text, /DJ 역할이 없어 \*\*모두\*\*/);
  assert.match(text, /SponsorBlock 자동 건너뛰기\*\*\n현재 설정: \*\*켬\*\*/);
  assert.match(text, /연령 제한 콘텐츠/);
  assert.deepEqual(
    buttonsOf(shown).map((b) => b.custom_id),
    ["setting:sb-toggle", "setting:age-channel", "setting:age-all", "setting:listen-toggle", "setting:close"],
  );
  assert.ok(countOf(shown) <= 40, `컴포넌트 ${countOf(shown)}`);
  assert.ok([...text].length <= 4000);
});

test("봇 전체에서 SponsorBlock, 연령 제한 콘텐츠를 껐으면 그 부분이 없다", async () => {
  config.sponsorblock.enabled = false;
  documents._use("age-content", { enabled: false, changedAt: 2 });
  const shown = await render();
  assert.doesNotMatch(textOf(shown), /SponsorBlock|연령 제한/);
  assert.deepEqual(
    buttonsOf(shown).map((b) => b.custom_id),
    ["setting:listen-toggle", "setting:close"],
  );
  assert.equal(screenOf(shown).rows, 4, "역할 메뉴 줄, 서버 기록 보관 기간 메뉴 줄, 리캡 공지 주기 메뉴 줄, 닫기 줄");
});

test("역할 메뉴: 고르면 바로 저장하고 화면을 다시 그린다. 서버에 없는 역할, 봇 역할은 빼고, 비우면 푼다", async () => {
  const picked = await run(fakeInteraction("roleSelect", "setting:dj", { values: ["r1", "gone", "rbot"] }));
  assert.deepEqual(settings.table.getDjRoles("g1"), ["r1"]);
  assert.deepEqual(screenOf(picked.updatedWith).roles, ["r1"]);
  assert.match(textOf(picked.updatedWith), /현재 DJ 역할: <@&r1>/);

  await run(fakeInteraction("roleSelect", "setting:dj", { values: [] }));
  assert.deepEqual(settings.table.getDjRoles("g1"), []);
});

test("SponsorBlock: 켜기, 끄기 버튼과 구간 메뉴가 바로 저장한다. 끄면 구간 메뉴는 고를 수 없다", async () => {
  const off = await run(fakeInteraction("button", "setting:sb-toggle"));
  assert.equal(settings.resolveSponsorBlock("g1").enabled, false);
  assert.match(textOf(off.updatedWith), /현재 설정: \*\*끔\*\*/);
  assert.equal((selectOf(off.updatedWith!) as { disabled?: boolean } | undefined)?.disabled, true);

  await run(fakeInteraction("button", "setting:sb-toggle"));
  const cats = await run(fakeInteraction("select", "setting:sb-cats", { values: ["intro", "nope"] }));
  assert.deepEqual(settings.resolveSponsorBlock("g1"), { enabled: true, categories: ["intro"] });
  assert.deepEqual(
    selectOf(cats.updatedWith!)
      ?.options?.filter((o) => (o as { default?: boolean }).default)
      .map((o) => o.value),
    ["intro"],
  );
});

test("연령 제한 콘텐츠: 고른 쪽이 색 버튼, 모든 채널이면 경고 줄. 화면을 띄운 뒤 운영자가 껐으면 저장하지 않고 그 부분 없이 다시 그린다", async () => {
  const all = await run(fakeInteraction("button", "setting:age-all"));
  assert.equal(settings.resolveAgePlace("g1"), "all");
  const styles = Object.fromEntries(buttonsOf(all.updatedWith!).map((b) => [b.custom_id, b.style]));
  assert.deepEqual([styles["setting:age-all"], styles["setting:age-channel"]], [1, 2], "Primary, Secondary");
  assert.match(textOf(all.updatedWith), /모든 음성 채널에서 연령 제한이 걸린 곡을 재생할 수 있어요/);

  documents._use("age-content", { enabled: false, changedAt: 3 });
  const late = await run(fakeInteraction("button", "setting:age-channel"));
  assert.equal(settings.resolveAgePlace("g1"), "all", "저장하지 않는다");
  assert.doesNotMatch(textOf(late.updatedWith), /연령 제한/);
});

test("저장에 실패하면 화면을 다시 그리지 않고 실패를 알린다(DJ 역할은 넣기, 비우기 모두)", async () => {
  settings.table.setDjRoles("g1", ["r2"]);
  const cases: Array<[InteractionKind, string, string[], RegExp]> = [
    ["roleSelect", "setting:dj", ["r1"], /DJ 역할 저장 중에 오류/],
    ["roleSelect", "setting:dj", [], /DJ 역할 저장 중에 오류/],
    ["button", "setting:sb-toggle", [], /설정을 저장하지 못했어요/],
    ["select", "setting:sb-cats", ["intro"], /설정을 저장하지 못했어요/],
    ["button", "setting:age-all", [], /설정을 저장하지 못했어요/],
  ];
  for (const [kind, id, values, text] of cases) {
    const ix = await whenSettingsBroken(() => run(fakeInteraction(kind, id, { values })));
    assert.equal(ix.updatedWith, null, id);
    assert.match(textOf(ix.followedWith), text, id);
  }
  assert.deepEqual(settings.table.getDjRoles("g1"), ["r2"]);
});

test("서버 관리 권한이 없으면 거절하고 저장하지 않는다", async () => {
  const ix = await run(fakeInteraction("button", "setting:age-all", { canManage: false }));
  assert.match(textOf(ix.repliedWith), /서버 관리 권한/);
  assert.equal(settings.resolveAgePlace("g1"), "channel");
});

test("청취 기록: 끄기는 확인 버튼을 그리고, 확인을 눌러야 끄고 삭제한다. 취소하면 그대로, 켜기는 바로", async () => {
  const asking = await run(fakeInteraction("button", "setting:listen-toggle"));
  assert.ok(asking.updatedWith);
  assert.deepEqual(
    buttonsOf(asking.updatedWith)
      .map((b) => b.custom_id)
      .filter((id) => id?.startsWith("setting:listen")),
    ["setting:listen-off", "setting:listen-cancel"],
  );
  assert.equal(listeningOn(guild.id), true, "확인 전에는 그대로");
  await run(fakeInteraction("button", "setting:listen-cancel"));
  assert.equal(listeningOn(guild.id), true);
  const off = await run(fakeInteraction("button", "setting:listen-off"));
  assert.equal(listeningOn(guild.id), false);
  assert.match(textOf(off.updatedWith ?? { components: [] }), /청취 기록\*\*\n[^\n]+\n현재 설정: \*\*끔\*\*/);
  await run(fakeInteraction("button", "setting:listen-toggle"));
  assert.equal(listeningOn(guild.id), true, "켜기는 확인 없이");
});

test("리캡 공지 주기: 메뉴에서 고르면 바로 바꾸고 다시 그린다. 모르는 값은 바꾸지 않고, 청취 기록을 끄면 그 부분이 없다", async () => {
  assert.equal(settings.resolveRecapAnnounce(guild.id), "month", "기본은 매달");
  const quarter = await run(fakeInteraction("select", "setting:recap-announce", { values: ["quarter"] }));
  assert.equal(settings.resolveRecapAnnounce(guild.id), "quarter");
  assert.match(textOf(quarter.updatedWith ?? { components: [] }), /리캡 공지\*\*/);
  await run(fakeInteraction("select", "setting:recap-announce", { values: ["weekly"] }));
  assert.equal(settings.resolveRecapAnnounce(guild.id), "quarter", "모르는 값");
  await run(fakeInteraction("select", "setting:recap-announce", { values: ["off"] }));
  assert.equal(settings.resolveRecapAnnounce(guild.id), "off");
  await run(fakeInteraction("select", "setting:recap-announce", { values: ["month"] }));
  await run(fakeInteraction("button", "setting:listen-off"));
  assert.doesNotMatch(textOf(await render()), /리캡 공지/);
  await run(fakeInteraction("button", "setting:listen-toggle"));
});

test("기록 보관 기간: 줄이면 확인 버튼을 거치고(무기한에서 정하는 것도), 늘리면 바로 저장한다. 취소하면 그대로다", async () => {
  const listenIds = (ix: Awaited<ReturnType<typeof run>>) =>
    buttonsOf(ix.updatedWith ?? { components: [] })
      .map((b) => b.custom_id)
      .filter((id) => id?.startsWith("setting:listen"));
  const asking = await run(fakeInteraction("select", "setting:listen-retention", { values: ["13"] }));
  assert.deepEqual(listenIds(asking), ["setting:listen-retention-ok:13", "setting:listen-cancel"]);
  assert.match(textOf(asking.updatedWith ?? { components: [] }), /13개월로 줄이면/);
  assert.equal(guildRetention(guild.id), null, "확인 전에는 그대로");
  await run(fakeInteraction("button", "setting:listen-cancel"));
  assert.equal(guildRetention(guild.id), null);
  await run(fakeInteraction("button", "setting:listen-retention-ok:13"));
  assert.equal(guildRetention(guild.id), 13);
  await run(fakeInteraction("select", "setting:listen-retention", { values: ["forever"] }));
  assert.equal(guildRetention(guild.id), null, "늘리기는 바로 저장한다");
});

test("닫기: 본인에게만 표시된 화면을 바로 지운다", async () => {
  const ix = await run(fakeInteraction("button", "setting:close"));
  assert.deepEqual([ix.deleted, ix.updatedWith], [true, null]);
});
