// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/user-guilds.ts, discord-tokens.ts: 문서의 규칙(사용자마다의 요청 한도, 7일 만료, 한 번만 쓰는 갱신 토큰)을 따르는 가짜 디스코드에 가상 시간으로 오래 돌린다.
// 여러 기기가 겹쳐 요청해도 한도에 걸린 것이 화면에 나가지 않고, 만료된 토큰이나 쓴 갱신 토큰을 보내지 않고, 문서에 없는 경우(갱신이 다른 기기의 토큰을 끊음)에도 요청이 되풀이되지 않는다

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { Request } from "express";
import type { SessionData } from "express-session";
import { fake } from "../helpers/fake.ts";
import { userGuildsFixture } from "../helpers/user-guilds.ts";
import { memberGuildIds, _resetUserGuilds } from "../../src/dashboard/user-guilds.ts";
import type { DiscordHttp } from "../../src/dashboard/discord-api.ts";
import type { DiscordTokens } from "../../src/dashboard/session-store.ts";
import { useAppId } from "../../src/infra/app-id.ts";
useAppId("123456789012345678");

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const fixture = userGuildsFixture();
after(() => fixture.close());
beforeEach(() => _resetUserGuilds());

/** 가상 시간. 기다리는 것이 모두 멈추면 가장 이른 시각으로 넘어간다 */
function virtualTime() {
  const timers: Array<{ at: number; go: () => void }> = [];
  const clock = {
    now: 1_800_000_000_000,
    sleep: (ms: number) => new Promise<void>((go) => timers.push({ at: clock.now + ms, go })),
    async run(work: Promise<unknown>) {
      let done = false;
      const finished = work.finally(() => (done = true));
      while (!done) {
        await new Promise((next) => setImmediate(next));
        if (done || !timers.length) continue;
        timers.sort((a, b) => a.at - b.at);
        const next = timers.shift()!;
        clock.now = Math.max(clock.now, next.at);
        next.go();
      }
      return finished;
    },
  };
  return clock;
}
type Clock = ReturnType<typeof virtualTime>;

/** 되풀이해도 같은 무작위(mulberry32) */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** refreshCuts: 갱신이 같은 사람의 다른 기기에서 끊는 것(문서에 없다. none, 접근 토큰, 접근과 갱신 토큰) */
type Rules = { perWindow: number; windowMs: number; refreshCuts: "none" | "access" | "all" };

function fakeDiscord(clock: Clock, { perWindow, windowMs, refreshCuts }: Rules) {
  type Grant = { user: string; access: string; refresh: string; expiresAt: number; accessAlive: boolean; refreshAlive: boolean };
  const grants: Grant[] = [];
  const used = new Set<string>();
  const hits = new Map<string, number[]>();
  const seen = { posts: 0, limited: 0, expired: 0, rejected: 0, reused: 0, refreshed: 0, guilds: 0 };
  // 장애 동안 모든 요청이 503
  const outage = { on: false };
  let n = 0;
  const grant = (user: string): Grant => {
    const one = { user, access: `a${++n}`, refresh: `r${n}`, expiresAt: clock.now + 7 * DAY, accessAlive: true, refreshAlive: true };
    grants.push(one);
    return one;
  };
  const refuse = (status: number, data: unknown = {}) => {
    throw Object.assign(new Error(`HTTP ${status}`), { response: { status, data, scope: status === 429 ? "user" : null } });
  };
  const http = fake<DiscordHttp>({
    get: async (_url: string, init: { headers: { Authorization: string } }) => {
      await clock.sleep(120);
      if (outage.on) return refuse(503);
      const token = init.headers.Authorization.replace("Bearer ", "");
      const one = grants.find((g) => g.access === token);
      if (!one || !one.accessAlive || one.expiresAt <= clock.now) {
        seen.rejected++;
        if (one && one.expiresAt <= clock.now) seen.expired++;
        return refuse(401);
      }
      const recent = (hits.get(one.user) ?? []).filter((at) => clock.now - at < windowMs);
      if (recent.length >= perWindow) {
        seen.limited++;
        return refuse(429, { retry_after: (recent[0] + windowMs - clock.now) / 1000 });
      }
      hits.set(one.user, [...recent, clock.now]);
      seen.guilds++;
      await clock.sleep(80);
      return { data: [{ id: `g-${one.user}`, name: "서버", icon: null, owner: false, permissions: "0" }] };
    },
    post: async (_url: string, body: URLSearchParams) => {
      await clock.sleep(150);
      seen.posts++;
      if (outage.on) return refuse(503);
      const sent = body.get("refresh_token") ?? "";
      const one = grants.find((g) => g.refresh === sent);
      if (used.has(sent)) seen.reused++;
      if (!one || !one.refreshAlive || used.has(sent)) return refuse(400, { error: "invalid_grant" });
      used.add(sent);
      one.accessAlive = one.refreshAlive = false;
      for (const other of grants)
        if (other.user === one.user && refreshCuts !== "none") {
          other.accessAlive = false;
          if (refreshCuts === "all") other.refreshAlive = false;
        }
      const next = grant(one.user);
      seen.refreshed++;
      await clock.sleep(100);
      return { data: { access_token: next.access, refresh_token: next.refresh, expires_in: 7 * 24 * 3600 } };
    },
  });
  const login = (user: string): DiscordTokens => {
    const { access, refresh, expiresAt } = grant(user);
    return { access, refresh, expiresAt };
  };
  const revoke = (user: string) => {
    for (const one of grants) if (one.user === user) one.accessAlive = one.refreshAlive = false;
  };
  return { http, seen, login, revoke, outage };
}

/** 로그인한 기기 하나 */
function device(clock: Clock, discord: ReturnType<typeof fakeDiscord>, user: string, name: string) {
  const sid = `sid-${user}-${name}`;
  fixture.store.set(sid, fake<SessionData>({ cookie: { expires: new Date(Date.now() + HOUR).toISOString() }, user: { id: user }, loginAt: Date.now() }));
  fixture.store.saveDiscordToken(sid, discord.login(user));
  const req = fake<Pick<Request, "sessionID" | "sessionStore">>({ sessionID: sid, sessionStore: fixture.store });
  return {
    sid,
    ask: async (stale = false) => (await memberGuildIds(req, user, { stale, http: discord.http, now: clock.now, wait: clock.sleep })).unavailable,
  };
}

test("여러 기기가 한꺼번에 로그인하고 화면을 열어도 요청 한도(사용자마다 1초에 한 번)에 걸린 것이 화면에 나가지 않는다", async () => {
  for (let seed = 1; seed <= 30; seed++) {
    _resetUserGuilds();
    const clock = virtualTime();
    const next = random(seed);
    const discord = fakeDiscord(clock, { perWindow: 1, windowMs: SECOND, refreshCuts: "none" });
    const shown: unknown[] = [];
    const devices = ["pc", "phone", "tablet"].map((name) => device(clock, discord, `u${seed}`, name));
    const run = devices.map(async (one) => {
      for (let i = 0; i < 40; i++) {
        await clock.sleep(next() * 3 * SECOND);
        // 화면 하나가 서버 목록, SSE 연결, 상태 탭을 거의 함께 요청한다
        const asks = [one.ask(), one.ask(), one.ask(true)];
        for (const result of await Promise.all(asks)) if (result) shown.push(result);
        await clock.sleep(next() * 40 * SECOND);
      }
    });
    await clock.run(Promise.all(run));
    assert.deepEqual(shown, [], `seed ${seed}`);
    assert.equal(discord.seen.limited, 0, `seed ${seed}: 한도에 걸린 요청`);
  }
});

test("봇 밖에서 한도를 써서 429를 받아도 풀릴 때까지 기다려 화면에는 목록이 나간다", async () => {
  const clock = virtualTime();
  const discord = fakeDiscord(clock, { perWindow: 1, windowMs: SECOND, refreshCuts: "none" });
  const pc = device(clock, discord, "shared", "pc");
  const outside = discord.login("shared").access;
  const work = async () => {
    for (let i = 0; i < 50; i++) {
      // 같은 사용자가 다른 앱으로 막 요청했다
      void discord.http.get("", { headers: { Authorization: `Bearer ${outside}` } }).catch(() => null);
      await clock.sleep(50);
      assert.equal(await pc.ask(), null, `${i}번째`);
      await clock.sleep(31 * SECOND);
    }
  };
  await clock.run(work());
  assert.ok(discord.seen.limited > 0, "실제로 한도에 걸렸다");
});

test("30일 동안 세 기기가 쓰면 때맞춰 갱신하고, 만료된 토큰이나 쓴 갱신 토큰을 보내지 않는다", async () => {
  const clock = virtualTime();
  const next = random(7);
  const discord = fakeDiscord(clock, { perWindow: 1, windowMs: SECOND, refreshCuts: "none" });
  const shown: unknown[] = [];
  const devices = ["pc", "phone", "tablet"].map((name) => device(clock, discord, "month", name));
  const end = clock.now + 30 * DAY;
  await clock.run(
    Promise.all(
      devices.map(async (one) => {
        while (clock.now < end) {
          const results = await Promise.all([one.ask(), one.ask(true), one.ask()]);
          shown.push(...results.filter(Boolean));
          await clock.sleep(next() * 40 * MINUTE);
        }
      }),
    ),
  );
  assert.deepEqual(shown, []);
  assert.deepEqual([discord.seen.expired, discord.seen.rejected, discord.seen.reused, discord.seen.limited], [0, 0, 0, 0]);
  assert.equal(discord.seen.refreshed, 3 * 4, "기기마다 7일에 한 번씩");
});

for (const refreshCuts of ["access", "all"] as const)
  test(`갱신이 다른 기기의 ${refreshCuts === "access" ? "접근 토큰" : "접근, 갱신 토큰"}을 끊어도 거절(401, 400)이 되풀이되지 않는다`, async () => {
    const clock = virtualTime();
    const next = random(11);
    const discord = fakeDiscord(clock, { perWindow: 1, windowMs: SECOND, refreshCuts });
    const devices = ["pc", "phone", "tablet"].map((name) => device(clock, discord, refreshCuts, name));
    const end = clock.now + 30 * DAY;
    let shown = 0;
    await clock.run(
      Promise.all(
        devices.map(async (one) => {
          while (clock.now < end) {
            const results = await Promise.all([one.ask(), one.ask(true)]);
            shown += results.filter(Boolean).length;
            await clock.sleep(next() * 20 * MINUTE);
          }
        }),
      ),
    );
    const { seen } = discord;
    assert.deepEqual([shown, seen.reused, seen.expired], [0, 0, 0], "살아 있는 다른 기기의 토큰으로 이어간다");
    assert.ok(seen.rejected <= 6, `거절 ${seen.rejected}번`);
    assert.ok(seen.refreshed <= 12, `갱신 ${seen.refreshed}번`);
  });

test("사용자가 디스코드에서 승인을 취소하면 두 기기가 거절을 몇 번(서로의 토큰까지)만 받고, 다시 로그인할 때까지 30일 동안 묻지 않는다", async () => {
  const clock = virtualTime();
  const next = random(3);
  const discord = fakeDiscord(clock, { perWindow: 1, windowMs: SECOND, refreshCuts: "none" });
  const devices = ["pc", "phone"].map((name) => device(clock, discord, "gone", name));
  for (const one of devices) assert.equal(await clock.run(one.ask()), null);
  discord.revoke("gone");
  const end = clock.now + 30 * DAY;
  await clock.run(
    Promise.all(
      devices.map(async (one) => {
        await clock.sleep(MINUTE);
        while (clock.now < end) {
          assert.deepEqual(await one.ask(), { reason: "rejected", status: 401 });
          await clock.sleep(next() * 30 * MINUTE);
        }
      }),
    ),
  );
  assert.ok(discord.seen.rejected <= 4 && discord.seen.posts <= 2, JSON.stringify(discord.seen));
  // 다시 로그인한 기기는 바로 풀린다
  assert.equal(await clock.run(device(clock, discord, "gone", "pc").ask()), null);
});

test("갱신할 때 디스코드가 두 시간 동안 장애면 1분에 한 번보다 자주 묻지 않고, 장애가 끝나면 풀린다", async () => {
  const clock = virtualTime();
  const discord = fakeDiscord(clock, { perWindow: 1, windowMs: SECOND, refreshCuts: "none" });
  const pc = device(clock, discord, "outage", "pc");
  await clock.run(clock.sleep(7 * DAY - 30 * MINUTE));
  discord.outage.on = true;
  const work = async () => {
    for (let i = 0; i < 2 * 60 * 6; i++) {
      await pc.ask(true);
      await clock.sleep(10 * SECOND);
    }
  };
  await clock.run(work());
  assert.ok(discord.seen.posts <= 121, `갱신 요청 ${discord.seen.posts}번`);
  discord.outage.on = false;
  await clock.run(clock.sleep(MINUTE));
  assert.equal(await clock.run(pc.ask()), null);
  assert.deepEqual([discord.seen.reused, discord.seen.expired], [0, 0]);
});
