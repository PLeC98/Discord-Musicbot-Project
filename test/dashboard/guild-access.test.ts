// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/guild-access.ts: 대시보드 요청이 서버 하나를 여는 법.
// 세션에 캐시된 서버 목록이 아니라 지금의 멤버십으로 판단하는지, 운영자는 멤버가 아니어도 지나가는지, 실패마다 알맞은 상태로 끝내는지.

import { useLoggedIn, _resetIntents } from "../../src/infra/gateway-intents.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Request, Response } from "express";
import { fake, fakeBot } from "../helpers/fake.ts";
import { withConfig } from "../helpers/config.ts";
import { memberOf, openGuild } from "../../src/dashboard/guild-access.ts";

type Member = { id: string; permissions?: unknown };
// 멤버의 실제 권한은 서버 관리자다(그래야 권한 수준 오버라이드로 낮출 수 있다)
const REAL_PERMISSIONS = { has: () => true };

function setup({ ready = true, guild = true, member = true, viewAs }: { ready?: boolean; guild?: boolean; member?: boolean; viewAs?: string } = {}) {
  const fetched: string[] = [];
  const g = {
    members: {
      fetch: async (id: string) => {
        fetched.push(id);
        if (!member) throw new Error("Unknown Member");
        return { id, permissions: REAL_PERMISSIONS } satisfies Member;
      },
    },
  };
  const player = { guildId: "g1" };
  const client = { isReady: () => ready, guilds: { cache: new Map(guild ? [["g1", g]] : []) } };
  const bot = fakeBot({ client, players: new Map([["g1", player]]) });
  const req = fake<Request<{ guildId: string }>>({ app: { locals: { bot } }, params: { guildId: "g1" }, session: { user: { id: "u1" }, viewAs } });
  const sent: { status?: number; body?: unknown } = {};
  const res = fake<Response>({
    status(code: number) {
      sent.status = code;
      const chain = { type: () => chain, json: (body: unknown) => (sent.body = body) };
      return chain;
    },
  });
  return { req, res, sent, fetched, bot, g, player };
}

const codeOf = (sent: { status?: number; body?: unknown }) => [sent.status, (sent.body as { code: string }).code];

test("봇이 준비되지 않았으면 503", async () => {
  const { req, res, sent, fetched } = setup({ ready: false });
  assert.equal(await openGuild(req, res, "g1"), null);
  assert.deepEqual(codeOf(sent), [503, "bot-not-ready"]);
  assert.deepEqual(fetched, []);
});

test("Server Members Intent가 꺼진 채 로그인했으면 멤버 캐시가 갱신되지 않아 서버를 열지 않는다(409, 멤버를 묻지도 않는다)", async (t) => {
  t.after(() => _resetIntents());
  useLoggedIn({ messageContent: true, guildMembers: false });
  const { req, res, sent, fetched } = setup();
  assert.equal(await openGuild(req, res, "g1"), null);
  assert.deepEqual(codeOf(sent), [409, "members-intent-off"]);
  assert.deepEqual(fetched, []);
});

test("봇이 없는 서버면 404", async () => {
  const { req, res, sent } = setup({ guild: false });
  assert.equal(await openGuild(req, res, "g1"), null);
  assert.deepEqual(codeOf(sent), [404, "guild-not-found"]);
});

test("세션 사용자가 지금 그 서버 멤버가 아니면 403", async () => {
  const { req, res, sent, fetched } = setup({ member: false });
  assert.equal(await openGuild(req, res, "g1"), null);
  assert.deepEqual(codeOf(sent), [403, "no-guild-access"]);
  assert.deepEqual(fetched, ["u1"], "세션 사용자 ID로 서버에 묻는다");
});

test("멤버면 응답을 쓰지 않고 서버, 플레이어, 멤버를 돌려준다. 조작하는 사람은 그 멤버다", async () => {
  const { req, res, sent, bot, g, player } = setup();
  const got = await openGuild(req, res, "g1");
  assert.deepEqual(sent, {});
  assert.equal(got?.bot, bot);
  assert.equal(got?.guild, g);
  assert.equal(got?.player, player);
  assert.equal((got?.member as unknown as Member).id, "u1");
  assert.equal(got?.actor.member, got?.member);
});

test("운영자도 그 서버 멤버가 아니면 열지 못하고, 멤버면 그 멤버로 조작한다(서버 안 우대 없음)", async () => {
  const outside = setup({ member: false });
  assert.equal(await withConfig({ dashboard: { ownerId: "u1" } }, () => openGuild(outside.req, outside.res, "g1")), null);
  assert.deepEqual(codeOf(outside.sent), [403, "no-guild-access"]);

  const inside = setup();
  const got = await withConfig({ dashboard: { ownerId: "u1" } }, () => openGuild(inside.req, inside.res, "g1"));
  assert.deepEqual(inside.sent, {});
  assert.equal(got?.actor.member, got?.member);
});

test("권한 수준 오버라이드(viewAs)가 걸려 있으면 권한만 바꾼 멤버로 판정한다(운영자도 그 계층으로 낮아진다)", async () => {
  const { req, res } = setup({ viewAs: "user" });
  const got = await withConfig({ dashboard: { ownerId: "u1" } }, () => openGuild(req, res, "g1"));
  const member = got?.actor.member as unknown as Member;
  assert.equal(member.id, "u1");
  assert.notEqual(member.permissions, REAL_PERMISSIONS);
});

test("memberOf: 캐시 → REST, 응답은 캐시하지 않는다(멤버 아님도 다음에 다시 묻는다), 사용 불가(unavailable) 서버는 캐시를 건너뛴다", async () => {
  const asked: unknown[] = [];
  const cache = new Map<string, Member>([["cached", { id: "cached" }]]);
  const g = {
    id: "g1",
    available: true,
    members: {
      fetch: async (options: string | { user: string; force: boolean }) => {
        const id = typeof options === "string" ? options : options.user;
        if (typeof options === "string" && cache.has(id)) return cache.get(id);
        asked.push(options);
        if (id === "stranger") throw Object.assign(new Error("Unknown Member"), { code: 10007 });
        return { id };
      },
    },
  };
  const guild = fake<Parameters<typeof memberOf>[0]>(g);
  assert.deepEqual(await memberOf(guild, "cached"), { id: "cached" });
  assert.equal(await memberOf(guild, "stranger"), null);
  assert.equal(await memberOf(guild, "stranger"), null);
  assert.equal(asked.length, 2, "멤버 아님을 기억하지 않는다");
  g.available = false;
  assert.deepEqual(await memberOf(guild, "cached"), { id: "cached" });
  assert.deepEqual(asked.at(-1), { user: "cached", force: true }, "사용 불가 서버는 캐시에 있어도 묻는다");
});
