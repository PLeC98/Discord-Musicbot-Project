// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/discord/commands/recap.ts, src/discord/interactions/recap-handler.ts: /recap 의 선택 항목(대상, 보기)과 버튼 경로. 패널이 단 custom_id를 처리기가 같은 상태로 되읽고,
// 기간 종류 버튼은 그 종류의 가장 최근에 끝난 기간으로 가며, 화면을 바꿀 때 이전 이미지 첨부를 비운다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { ButtonInteraction } from "discord.js";
import { command, run } from "../helpers/commands.ts";
import { openTempStore } from "../helpers/temp-store.ts";
import { fakeBot } from "../helpers/fake.ts";
import * as userSettings from "../../src/store/user-settings.ts";
import { textFor } from "../../src/ui/text/index.ts";
import { recapPanel, type RecapView } from "../../src/ui/recap-panel.ts";
import { routes, _internals } from "../../src/discord/interactions/recap-handler.ts";
import { clockOf, recapAt, recapBefore, recapKey } from "../../src/rules/local-clock.ts";
import type { Recap } from "../../src/rules/listening-recap.ts";

const store = openTempStore("commands-recap-");
after(() => store.close());

const HOUR = 3_600_000;
const total = { kind: "total" as const, heardMs: 5 * HOUR, plays: 90, days: 10, longestStreak: 4, before: null, first: null };
const recap: Recap = {
  opened: true,
  heardMs: 5 * HOUR,
  needMs: 0,
  chapters: [
    { kind: "intro", cards: [total] },
    { kind: "habits", cards: [{ kind: "personality", type: "night", value: 0.5, metrics: { night: 0.5 } }] },
    { kind: "together", cards: [{ kind: "together", togetherMs: HOUR, share: 0.2 }] },
  ],
};
const view = (over: Partial<RecapView>): RecapView => ({ scope: "guild", mode: "image", period: { kind: "quarter", y: 2026, q: 3 }, choices: [{ kind: "quarter", y: 2026, q: 3 }], chapter: null, guildId: "g1", name: "음악 감상실", canSwitch: true, canShare: true, shared: false, recording: true, ongoing: false, timeZone: "UTC", recap, images: [Buffer.from("a")], ...over });
function customIds(node: unknown, out: string[] = []): string[] {
  if (!node || typeof node !== "object") return out;
  const one = node as { custom_id?: string; components?: unknown[] };
  if (one.custom_id) out.push(one.custom_id);
  for (const c of one.components ?? []) customIds(c, out);
  return out;
}

test("패널이 단 custom_id를 처리기가 같은 범위, 보기, 기간, 장으로 되읽는다(이미지 보기, 상세 보기의 가운데 장, 내 리캡)", () => {
  const ids = (v: RecapView) => customIds(recapPanel(textFor("ko"), v).view.toJSON());
  const quarter = { kind: "quarter", y: 2026, q: 3 };
  const image = ids(view({}));
  assert.deepEqual(_internals.stateOf(image.find((id) => id.startsWith("recap:kind:") && id.includes(":month:")) as string, undefined), { scope: "guild", mode: "image", period: quarter, kind: "month" });
  assert.deepEqual(_internals.stateOf(image.find((id) => id.startsWith("recap:period:")) as string, "quarter:2026-2"), { scope: "guild", mode: "image", period: { kind: "quarter", y: 2026, q: 2 } });
  assert.deepEqual(_internals.stateOf(image.find((id) => id.startsWith("recap:mode:")) as string, undefined), { scope: "guild", mode: "detail", period: quarter });
  assert.deepEqual(_internals.stateOf(image.find((id) => id.startsWith("recap:scope:")) as string, undefined), { scope: "me", mode: "image", period: quarter });
  assert.deepEqual(_internals.stateOf(image.find((id) => id.startsWith("recap:share:")) as string, undefined), { scope: "guild", mode: "image", period: quarter, shared: true });
  const middle = ids(view({ mode: "detail", chapter: "habits" }));
  assert.deepEqual(_internals.stateOf(middle.find((id) => id.startsWith("recap:prev:")) as string, undefined), { scope: "guild", mode: "detail", period: quarter, chapter: "intro" });
  assert.deepEqual(_internals.stateOf(middle.find((id) => id.startsWith("recap:next:")) as string, undefined), { scope: "guild", mode: "detail", period: quarter, chapter: "together" });
  assert.deepEqual(_internals.stateOf(middle.find((id) => id.startsWith("recap:chapter:")) as string, "together"), { scope: "guild", mode: "detail", period: quarter, chapter: "together" });
  assert.deepEqual(_internals.stateOf("recap:open:guild:year:2026", undefined), { scope: "guild", mode: "image", period: { kind: "year", y: 2026 } }, "연간 리캡 공지의 리캡 보기");
  const mine = ids(view({ scope: "me" }));
  assert.deepEqual(_internals.stateOf(mine.find((id) => id.startsWith("recap:share:")) as string, undefined), { scope: "me", mode: "image", period: quarter, shared: true }, "내 리캡도 올린다");
  assert.equal(_internals.stateOf("recap:what:guild", undefined), null);
});

// DM의 가짜 상호작용(서버 밖이라 내 리캡, 개인 기록이 꺼져 있어 조회 워커를 띄우지 않는다)
function dm(extra: object = {}) {
  const sent: Array<Record<string, unknown>> = [];
  const it = {
    id: "i1",
    guildId: null,
    guild: null,
    user: { id: "u1" },
    locale: "ko",
    client: { user: { displayName: "음악봇", displayAvatarURL: () => "https://cdn.discordapp.com/avatars/1/a.png" } },
    inCachedGuild: () => false,
    deferred: false,
    replied: false,
    deferReply: async () => {
      it.deferred = true;
    },
    deferUpdate: async () => {
      it.deferred = true;
    },
    editReply: async (payload: Record<string, unknown>) => (sent.push(payload), { id: "m1" }),
    deleteReply: async () => {},
    followUp: async (payload: Record<string, unknown>) => (sent.push(payload), { id: "m2" }),
    ...extra,
  };
  return { it, sent };
}

test("/recap 을 DM에서 실행하면 내 리캡으로 열고, 기록이 꺼져 있으면 켜는 법을 알린다", async () => {
  const { it, sent } = dm({ options: { getString: (name: string) => (name === "view" ? "detail" : null) } });
  await run(await command("recap"), it, fakeBot());
  assert.equal(sent.length, 1);
  assert.match(JSON.stringify(sent[0]), /내 청취 기록이 꺼져 있어요/);
});

test("/recap을 서버에서 대상 없이 실행하면 내 리캡을 서버 표시 이름이 들어간 제목으로 연다", async () => {
  const { it, sent } = dm({ guildId: "g1", guild: { id: "g1", name: "음악 감상실" }, member: { displayName: "철수" }, inCachedGuild: () => true, options: { getString: () => null } });
  await run(await command("recap"), it, fakeBot());
  assert.equal(sent.length, 1);
  const shown = JSON.stringify(sent[0]);
  assert.match(shown, /### \S+ 철수 - /);
  assert.match(shown, /내 청취 기록이 꺼져 있어요/);
});

test("내 기록이 꺼진 리캡을 본 뒤 기록을 켜고 /recap을 다시 열면 바로 기록이 켜진 리캡을 보여 준다", async () => {
  const open = async () => {
    const { it, sent } = dm({ user: { id: "u-later" }, options: { getString: () => null } });
    await run(await command("recap"), it, fakeBot());
    return JSON.stringify(sent[0]);
  };
  assert.match(await open(), /내 청취 기록이 꺼져 있어요/);
  userSettings.setListening("u-later", { on: true, deletedAt: null });
  // 정리 경계를 지금으로 두면 끝난 기간은 조회하지 않는다(조회 워커를 띄우지 않게)
  userSettings.raiseKeptSince("u-later", Date.now());
  const after = await open();
  assert.doesNotMatch(after, /꺼져 있어요/);
  assert.match(after, /아직 리캡을 만들 만큼 듣지 않았어요/);
});

test("분기 버튼은 그 리캡 시간대의 가장 최근에 끝난 분기로 가고, 이전 화면의 이미지 첨부를 비운다", async () => {
  const route = routes.find((r) => r.kind === "dmButton");
  assert.ok(route);
  const { it, sent } = dm({ customId: "recap:kind:me:image:quarter:month:2026-10", message: { interactionMetadata: null, flags: { has: () => true } }, isButton: () => true, isStringSelectMenu: () => false });
  await route.handle(it as unknown as ButtonInteraction, fakeBot());
  const last = recapBefore(recapAt("quarter", Date.now(), clockOf("UTC")));
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0]?.attachments, [], "첨부 비우기");
  const shown = JSON.stringify(sent[0]);
  assert.ok(last.kind === "quarter" && shown.includes(`${last.y}년 ${last.q}분기`), `${recapKey(last)} 를 보인다`);
});
