// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/routes/guild-layout.ts: 서버 배치 저장. 자기 배치만, rev 가 맞을 때만 쓰고 그 사용자의 연결에만 알린다.
// 나간 것이 디스코드 목록으로 확인된 서버만 빼고(묵은 목록에 없다고 빼지 않는다), 목록을 기다리는 사이 세션이 끝나면 저장하지 않는다

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { fake } from "../helpers/fake.ts";
import { openTempStore } from "../helpers/temp-store.ts";
import { realSessionApp, endOnce, type Device } from "../helpers/real-session.ts";
import type { DiscordHttp } from "../../src/dashboard/discord-api.ts";
import type { PlayerStream } from "../../src/dashboard/player-stream.ts";
import type { GuildLayout } from "../../src/rules/guild-layout.ts";

const temp = openTempStore("guild-layout-");
const userSettings = await import("../../src/store/user-settings.ts");
const { createGuildLayoutRouter } = await import("../../src/dashboard/routes/guild-layout.ts");
const { _resetUserGuilds, FRESH_GAP_MS } = await import("../../src/dashboard/user-guilds.ts");
const { LAYOUT_LIMITS } = await import("../../src/rules/guild-layout.ts");

const g = (n: number) => `1000000000000000${String(n).padStart(3, "0")}`;
const folder = (id: string, guilds: string[]) => ({ folder: id.padEnd(12, "x"), name: "폴더", color: "blue" as const, guilds });

// 디스코드의 사용자 서버 목록(토큰 tok-<사용자>). asked: 받은 횟수, ending: 받는 순간 세션을 끝낼 자리
const discord = { guilds: new Map<string, string[]>(), asked: 0, ending: endOnce() };
const http = fake<DiscordHttp>({
  get: async (_url: string, init: { headers: { Authorization: string } }) => {
    discord.asked++;
    discord.ending.now();
    const ids = discord.guilds.get(init.headers.Authorization.replace(/^Bearer tok-/, "")) ?? [];
    return { data: ids.map((id) => ({ id, name: id, icon: null, owner: false, permissions: "0" })) };
  },
});
const notified: string[] = [];
const stream = fake<PlayerStream>({ notifyUser: (userId: string) => notified.push(userId) });

const real = await realSessionApp("guild-layout-session-", (app) => app.use("/api", express.json(), createGuildLayoutRouter({ stream, http })));
after(() => {
  real.close();
  temp.close();
});

// 디스코드 토큰을 둔 기기(사용자의 서버 목록을 받는다)
async function deviceOf(userId: string, { token = true } = {}): Promise<Device> {
  const who = await real.signedIn(userId);
  if (token) real.store.saveDiscordToken(who.sid(), { access: `tok-${userId}`, refresh: null, expiresAt: null });
  return who;
}
const put = (who: Device, body: unknown) => who.call<{ layout?: GuildLayout; code?: string }>("PUT", "/api/me/guild-layout", body);

beforeEach(() => {
  _resetUserGuilds();
  discord.guilds.clear();
  discord.asked = 0;
  discord.ending.reset();
  notified.length = 0;
  userSettings.removeUser("u1");
  userSettings.removeUser("u2");
});

test("로그인하지 않으면 401, 모양이 틀리면 400 이고 아무것도 쓰지 않는다", async () => {
  const anon = await real.signedIn("u1");
  real.end(anon);
  assert.equal((await put(anon, { rev: 0, items: [] })).status, 401);
  const who = await deviceOf("u1");
  for (const bad of [{ rev: 0 }, { rev: -1, items: [] }, { rev: 0, items: ["x"] }, { rev: 0, items: [folder("a", [g(1)]), folder("a", [g(2)])] }]) {
    const res = await put(who, bad);
    assert.deepEqual([res.status, res.json.code], [400, "bad-request"], JSON.stringify(bad));
  }
  assert.equal(userSettings.guildLayoutOf("u1"), null);
  assert.deepEqual(notified, []);
});

test("rev 가 맞으면 고른 배치를 rev + 1 로 쓰고 그 사용자에게만 알린다", async () => {
  discord.guilds.set("u1", [g(1), g(2), g(3)]);
  const who = await deviceOf("u1");
  const res = await put(who, { rev: 0, items: [g(2), folder("a", [g(1), g(1)]), folder("b", []), g(3)] });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.layout, { rev: 1, items: [g(2), folder("a", [g(1)]), g(3)] });
  assert.deepEqual(userSettings.guildLayoutOf("u1"), res.json.layout);
  assert.deepEqual(notified, ["u1"]);
  assert.equal(userSettings.guildLayoutOf("u2"), null);
});

test("같은 rev 로 보낸 두 저장 중 하나만 되고, 다른 쪽은 409 guild-layout-conflict 와 지금 배치", async () => {
  discord.guilds.set("u1", [g(1), g(2)]);
  const a = await deviceOf("u1");
  const [one, two] = await Promise.all([put(a, { rev: 0, items: [g(1), g(2)] }), put(a, { rev: 0, items: [g(2), g(1)] })]);
  const statuses = [one.status, two.status].sort();
  assert.deepEqual(statuses, [200, 409]);
  const lost = one.status === 409 ? one : two;
  const won = one.status === 200 ? one : two;
  assert.equal(lost.json.code, "guild-layout-conflict");
  assert.deepEqual(lost.json.layout, won.json.layout);
  assert.deepEqual(userSettings.guildLayoutOf("u1"), won.json.layout);
  // 낡은 rev 를 되풀이해도 쓰지 않는다
  assert.equal((await put(a, { rev: 0, items: [] })).status, 409);
  assert.equal((await put(a, { rev: 7, items: [] })).status, 409);
});

test("저장돼 있던 서버가 묵은 목록에 없으면 새 목록으로 다시 보고, 거기에도 없는 것만 뺀다", async () => {
  const who = await deviceOf("u1");
  discord.guilds.set("u1", [g(1), g(2)]);
  assert.equal((await put(who, { rev: 0, items: [g(1), g(2)] })).status, 200);
  // 처음 저장한 배치에는 저장된 ID 가 없어 디스코드에 묻지 않았다
  assert.equal(discord.asked, 0);
  // 다른 기기에서 g(2) 에서 나가고 g(3) 에 들었다. 목록 캐시가 지난 뒤(새로 받는다)
  _resetUserGuilds();
  discord.guilds.set("u1", [g(1), g(3)]);
  const res = await put(who, { rev: 1, items: [g(3), folder("a", [g(1), g(2)])] });
  assert.deepEqual(res.json.layout, { rev: 2, items: [g(3), folder("a", [g(1)])] });
  // 모두 목록에 있으면 디스코드에 다시 묻지 않는다
  const asked = discord.asked;
  assert.equal((await put(who, { rev: 2, items: [g(1), g(3)] })).status, 200);
  assert.equal(discord.asked, asked);
});

test("새 목록이 묵어(10초 안) 방금 든 서버가 없어도 이번에 처음 넣은 서버는 빼지 않는다", async () => {
  const who = await deviceOf("u1");
  discord.guilds.set("u1", [g(1), g(2)]);
  assert.equal((await put(who, { rev: 0, items: [g(1), g(2)] })).status, 200);
  // 목록 캐시를 채운다(g(1), g(2))
  assert.equal((await put(who, { rev: 1, items: [g(2), g(1)] })).status, 200);
  assert.ok(FRESH_GAP_MS > 0);
  // 다른 기기에서 g(3) 에 들었고 그 화면이 g(3) 을 넣어 저장한다. 이 세션의 목록은 아직 g(3) 을 모른다
  discord.guilds.set("u1", [g(1), g(2), g(3)]);
  const res = await put(who, { rev: 2, items: [g(3), g(2), g(1)] });
  assert.deepEqual(res.json.layout, { rev: 3, items: [g(3), g(2), g(1)] });
});

test("목록을 받지 못하면 정리하지 않는다(봇만 없는 서버, 토큰 없는 세션)", async () => {
  const who = await deviceOf("u2", { token: false });
  const res = await put(who, { rev: 0, items: [g(8), g(9)] });
  assert.deepEqual(res.json.layout, { rev: 1, items: [g(8), g(9)] });
  assert.equal(discord.asked, 0);
});

test("디스코드 목록을 기다리는 사이 세션이 끝나면 저장하지 않는다(401)", async () => {
  discord.guilds.set("u1", [g(1), g(2)]);
  const who = await deviceOf("u1");
  assert.equal((await put(who, { rev: 0, items: [g(1), g(2)] })).status, 200);
  notified.length = 0;
  discord.ending.arm(() => real.end(who));
  const res = await put(who, { rev: 1, items: [g(2), g(1)] });
  assert.ok(discord.ending.fired);
  assert.deepEqual([res.status, res.json.code], [401, "login-required"]);
  assert.deepEqual(userSettings.guildLayoutOf("u1"), { rev: 1, items: [g(1), g(2)] });
  assert.deepEqual(notified, []);
});

test("가장 큰 배치(서버 300, 폴더 50)도 본문 기본 상한(32KB) 안에 들고 저장된다", async () => {
  const ids = Array.from({ length: LAYOUT_LIMITS.guilds }, (_, i) => `${10_000_000_000_000_000_000n - BigInt(i)}`.slice(0, 20));
  const items = Array.from({ length: LAYOUT_LIMITS.folders }, (_, i) => ({ folder: `f${String(i).padStart(11, "0")}`, name: "가".repeat(LAYOUT_LIMITS.name), color: "blue", guilds: ids.slice(i * 6, i * 6 + 6) }));
  const body = JSON.stringify({ rev: 0, items });
  assert.ok(Buffer.byteLength(body) < 32 * 1024, `${Buffer.byteLength(body)} bytes`);
  const who = await deviceOf("u2", { token: false });
  const res = await put(who, JSON.parse(body));
  assert.equal(res.status, 200);
  assert.equal(res.json.layout?.items.length, LAYOUT_LIMITS.folders);
});

test("계정 삭제(removeUser)는 서버 배치까지 행째 지운다", async () => {
  const who = await deviceOf("u2", { token: false });
  await put(who, { rev: 0, items: [folder("a", [g(1)])] });
  assert.ok(userSettings.hasSettings("u2"));
  const removed = userSettings.removeUser("u2");
  assert.ok(removed.includes("guildLayout"));
  assert.equal(userSettings.hasSettings("u2"), false);
  assert.equal(userSettings.guildLayoutOf("u2"), null);
});
