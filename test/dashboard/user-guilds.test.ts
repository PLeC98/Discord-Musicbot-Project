// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/user-guilds.ts: 사용자가 든 서버(로그인 때 받은 토큰으로 /users/@me/guilds).
// 지키는 것: 세션마다 30초 캐시하고, 같은 세션이 한꺼번에 요청하면 진행 중인 요청 하나를 공유한다. stale 목록은 바로 주고 뒤에서 새로 받는다.
// 10분 쓰지 않은 캐시 항목은 삭제한다. 401을 받은 세션은 다시 로그인할 때까지 조회하지 않는다(401은 IP 차단 한도에 든다). 그 밖의 실패는 다음 요청에서 다시 조회한다

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { fake } from "../helpers/fake.ts";
import { userGuilds, memberGuildIds, forgetGuilds, _resetUserGuilds, KEEP_MS, IDLE_MS } from "../../src/dashboard/user-guilds.ts";
import type { Request } from "express";
import sink from "../../src/infra/log/sink.ts";
import { userGuildsFixture } from "../helpers/user-guilds.ts";
import { newSecretsKey } from "../../src/rules/secrets-key.ts";
import * as secrets from "../../src/store/secrets.ts";
import type { DiscordHttp } from "../../src/dashboard/discord-api.ts";

const row = (id: string) => ({ id, name: id, icon: null, owner: false, permissions: "0" });
let answer: () => Promise<{ data: unknown }>;
let asked = 0;
const http = fake<DiscordHttp>({
  get: async () => {
    asked++;
    return answer();
  },
});
const fail = (status: number) => () => Promise.reject(Object.assign(new Error(`HTTP ${status}`), { response: { status } }));
// 세션마다 다른 사람으로 둔다
const holder = (key: string, userId = key) => ({ key, userId, token: `tok-${key}` });
const ids = (guilds: Array<{ id: string }>) => guilds.map((g) => g.id);

beforeEach(() => {
  _resetUserGuilds();
  asked = 0;
  answer = async () => ({ data: [row("a")] });
});

test("같은 세션이 한꺼번에 물으면 디스코드에는 한 번만 묻는다", async () => {
  let release: () => void = () => {};
  answer = () => new Promise((resolve) => (release = () => resolve({ data: [row("a")] })));
  const both = Promise.all([userGuilds(holder("s"), { http, now: 0 }), userGuilds(holder("s"), { http, now: 0 })]);
  release();
  const [x, y] = await both;
  assert.deepEqual([ids(x), ids(y)], [["a"], ["a"]]);
  assert.equal(asked, 1);
});

test("stale 목록: 30초가 지나도 캐시된 목록을 바로 주고 새로 받기는 뒤에서 한다", async () => {
  await userGuilds(holder("s"), { http, now: 0 });
  answer = async () => ({ data: [row("b")] });
  const old = await userGuilds(holder("s"), { http, now: KEEP_MS, stale: true });
  assert.deepEqual(ids(old), ["a"], "기다리지 않고 캐시된 목록");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(ids(await userGuilds(holder("s"), { http, now: KEEP_MS + 1 })), ["b"], "뒤에서 받은 새 목록");
  assert.equal(asked, 2);
});

test("10분 쓰지 않은 캐시 항목은 지운다(다시 쓰면 새로 받는다, stale 목록도 남지 않는다)", async () => {
  await userGuilds(holder("s"), { http, now: 0 });
  await userGuilds(holder("other"), { http, now: IDLE_MS });
  answer = async () => ({ data: [row("c")] });
  assert.deepEqual(ids(await userGuilds(holder("s"), { http, now: IDLE_MS, stale: true })), ["c"]);
});

test("401을 받은 세션은 다시 로그인할 때까지(캐시 항목을 지울 때까지) 묻지 않고 401 예외를 던진다. 429는 그 시간만", async () => {
  answer = fail(401);
  await assert.rejects(userGuilds(holder("s"), { http, now: 0 }), /401/);
  await assert.rejects(userGuilds(holder("s"), { http, now: KEEP_MS * 10 }), /401/);
  assert.equal(asked, 1);
  forgetGuilds("s");
  answer = fail(429);
  await assert.rejects(userGuilds(holder("s"), { http, now: 0 }), /429/);
  answer = async () => ({ data: [row("a")] });
  assert.deepEqual(ids(await userGuilds(holder("s"), { http, now: 11_000 })), ["a"], "429 뒤에는 기다릴 시간이 지나면 다시 묻는다");
});

test("같은 사람의 다른 세션(PC와 휴대폰)은 받는 중인 요청과 방금 받은 목록을 공유한다", async () => {
  let release: () => void = () => {};
  answer = () => new Promise((resolve) => (release = () => resolve({ data: [row("a")] })));
  const both = Promise.all([userGuilds(holder("pc", "u"), { http, now: 0 }), userGuilds(holder("phone", "u"), { http, now: 0 })]);
  release();
  assert.deepEqual((await both).map(ids), [["a"], ["a"]]);
  await userGuilds(holder("tablet", "u"), { http, now: KEEP_MS - 1 });
  assert.equal(asked, 1);
  answer = async () => ({ data: [row("b")] });
  assert.deepEqual(ids(await userGuilds(holder("other", "v"), { http, now: 1 })), ["b"], "다른 사람의 목록은 쓰지 않는다");
});

test("다른 세션의 토큰만 거절되면(401) 이 세션의 토큰으로 다시 묻는다", async () => {
  let release: () => void = () => {};
  answer = () => new Promise((_resolve, reject) => (release = () => reject(Object.assign(new Error("HTTP 401"), { response: { status: 401 } }))));
  const pc = userGuilds(holder("pc", "u"), { http, now: 0 });
  const phone = userGuilds(holder("phone", "u"), { http, now: 0 });
  answer = async () => ({ data: [row("a")] });
  release();
  await assert.rejects(pc, /401/);
  assert.deepEqual(ids(await phone), ["a"]);
});

test("429: 곧 풀리면 기다렸다 한 번 다시 묻고, 오래 걸리면 풀릴 때까지 그 사용자는 묻지 않는다", async () => {
  const limited = (seconds: number) => () => Promise.reject(Object.assign(new Error("HTTP 429"), { response: { status: 429, data: { retry_after: seconds }, scope: "user" } }));
  const waited: number[] = [];
  const wait = async (ms: number) => {
    waited.push(ms);
    answer = async () => ({ data: [row("a")] });
  };
  answer = limited(0.4);
  assert.deepEqual(ids(await userGuilds(holder("pc", "u"), { http, now: 0, wait })), ["a"]);
  assert.deepEqual([waited, asked], [[400], 2]);

  answer = limited(60);
  await assert.rejects(userGuilds(holder("s", "w"), { http, now: 0, wait }), /429/);
  await assert.rejects(userGuilds(holder("t", "w"), { http, now: 59_000, wait }), /429/);
  assert.deepEqual([waited.length, asked], [1, 3], "기다리지도 다시 묻지도 않는다");
  answer = async () => ({ data: [row("c")] });
  assert.deepEqual(ids(await userGuilds(holder("s", "w"), { http, now: 61_000, wait })), ["c"]);

  answer = limited(0.4);
  const before = asked;
  await assert.rejects(userGuilds(holder("x", "x"), { http, now: 0, wait: async () => void (answer = limited(60)) }), /429/, "다시 물어도 걸리면 한 번으로 끝낸다");
  await assert.rejects(userGuilds(holder("x", "x"), { http, now: 59_000, wait }), /429/);
  assert.equal(asked, before + 2, "두 번째 답이 알린 시간 동안 묻지 않는다");

  answer = fail(429);
  await assert.rejects(userGuilds(holder("y", "y"), { http, now: 0, wait }), /429/, "기다릴 시간이 없으면 기본 시간 동안");
  await assert.rejects(userGuilds(holder("y", "y"), { http, now: 9999, wait }), /429/);
  assert.equal(asked, before + 3);
});

test("거절된 토큰을 갱신하면 거절을 잊고 새 토큰으로 묻는다", async () => {
  answer = fail(401);
  await assert.rejects(userGuilds(holder("s"), { http, now: 0 }), /401/);
  answer = async () => ({ data: [row("a")] });
  await assert.rejects(userGuilds(holder("s"), { http, now: 1 }), /401/);
  assert.deepEqual(ids(await userGuilds({ ...holder("s"), token: "tok-new" }, { http, now: 2 })), ["a"]);
});

test("토큰 칸은 있는데 풀지 못하면(SECRETS_KEY 가 바뀐 경우) 세션마다 한 번 warn 을 남기고 no-token 으로 답한다. 토큰이 거절되면(401) 처음 한 번 info 를 남긴다", async () => {
  const tokens = userGuildsFixture();
  try {
    tokens.signIn("u1");
    const req = (id: string) => fake<Pick<Request, "sessionID" | "sessionStore">>({ sessionID: `sid-${id}`, sessionStore: tokens.store });
    const texts = (from: number, level: string) =>
      sink.buffer
        .slice(from)
        .filter((e) => e.level === level)
        .map((e) => e.text);

    let from = sink.buffer.length;
    secrets._useKey(newSecretsKey());
    for (let i = 0; i < 3; i++) assert.deepEqual(await memberGuildIds(req("u1"), "u1", { http: tokens.http }), { ids: null, unavailable: { reason: "no-token", status: null } });
    assert.equal(texts(from, "warn").filter((line) => line.includes("디스코드 토큰을 읽지 못함")).length, 1);
    assert.equal(tokens.state.asked.length, 0, "디스코드에 묻지 않는다");

    from = sink.buffer.length;
    secrets._useKey(newSecretsKey());
    tokens.signIn("u2");
    tokens.state.failWith = 401;
    for (let i = 0; i < 3; i++) assert.deepEqual(await memberGuildIds(req("u2"), "u2", { http: tokens.http }), { ids: null, unavailable: { reason: "rejected", status: 401 } });
    assert.equal(texts(from, "info").filter((line) => line.includes("거절함(HTTP 401")).length, 1);
    assert.equal(tokens.state.asked.length, 1, "401을 받은 세션은 다시 로그인할 때까지 묻지 않는다");
  } finally {
    tokens.close();
  }
});
