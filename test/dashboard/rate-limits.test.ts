// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/rate-limits.ts: 요청 제한. 일반 API 한도에서 빼는 경로와, 로그인한 사용자마다 세는지

import { test, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { Request } from "express";
import { limiter, signedInLogout, unlimited } from "../../src/dashboard/rate-limits.ts";
import { fake } from "../helpers/fake.ts";
import { tunablesChanged } from "../../src/config/tunables-changed.ts";
import { signedInAs } from "../helpers/dashboard.ts";
import { listenForFetch, baseUrl } from "../helpers/listen.ts";

// 한도에서 빼는지 확인할 요청을 만든다. 기본은 로그인한 사용자의 GET이다
const ask = (url: string, { method = "GET", user = { id: "u1" } as object | null } = {}) => fake<Request>({ originalUrl: url, method, session: user ? { user } : {} });

test("로그인한 사용자의 SSE 연결, 볼륨, 곡 추가 입력란의 검색, 앨범 아트, 앱 이모지 이미지, 토큰 받기만 일반 API 한도에서 뺀다(각 경로에서 따로 센다)", () => {
  for (const url of ["/api/admin/logs/stream", "/api/admin/ai/logs/stream", "/api/guilds/events", "/api/guilds/123/player/events", "/api/guilds/123/player/search?q=x", "/api/guilds/123/art/0123456789abcdef0123.jpg", "/api/app-emojis/x.png", "/api/csrf-token"]) assert.equal(unlimited(ask(url)), true, url);
  for (const url of ["/api/guilds/123/player/volume", "/api/guilds/123/player/volume?queue=0"]) assert.equal(unlimited(ask(url, { method: "POST" })), true, url);
  assert.equal(unlimited(ask("/api/guilds/123/art/a.jpg", { method: "HEAD" })), true, "GET 경로는 HEAD도");
  for (const url of ["/api/guilds/123/player/skip", "/api/guilds/123/player", "/api/me", "/api/admin/logs", "/api/guilds/123/player/volume/x", "/api/guilds/123/player/search/x", "/api/guilds/123/art/a/b"]) assert.equal(unlimited(ask(url)), false, url);
});

test("로그인하지 않은 요청, 다른 메서드는 그 경로여도 센다", () => {
  for (const url of ["/api/guilds/events", "/api/guilds/123/player/search?q=x", "/api/app-emojis/x.png", "/api/csrf-token"]) assert.equal(unlimited(ask(url, { user: null })), false, url);
  assert.equal(unlimited(ask("/api/guilds/123/player/volume", { user: null, method: "POST" })), false);
  assert.equal(unlimited(ask("/api/guilds/123/player/search", { method: "POST" })), false, "검색 경로에 POST(본문을 담아)");
  assert.equal(unlimited(ask("/api/guilds/123/player/volume")), false, "볼륨 경로에 GET");
});

test("로그인 한도에서는 로그인한 사용자의 로그아웃만 뺀다", () => {
  assert.equal(signedInLogout(ask("/auth/logout", { method: "POST" })), true);
  assert.equal(signedInLogout(ask("/auth/logout", { method: "POST", user: null })), false);
  assert.equal(signedInLogout(ask("/auth/login")), false);
});

test("로그인한 사람마다 세고, 넘으면 문제 응답 429", async () => {
  let who = "u1";
  const app = express();
  app.use(signedInAs(() => ({ id: who })));
  app.use(limiter(() => 2));
  app.get("/x", (_req, res) => res.json({ ok: true }));
  const server = await listenForFetch(app);
  after(() => server.close());
  const get = () => fetch(`${baseUrl(server)}/x`, { signal: AbortSignal.timeout(3000) });

  assert.deepEqual([(await get()).status, (await get()).status], [200, 200]);
  const over = await get();
  assert.equal(over.status, 429);
  assert.equal(((await over.json()) as { code: string }).code, "too-many-requests");
  who = "u2";
  assert.equal((await get()).status, 200, "다른 사람은 따로 센다");
});

// 운영 설정값을 저장하면 바로 적용된다. 한도는 요청마다 읽고, 창 길이가 바뀌면 제한기를 새로 만든다(센 수는 처음부터)
test("한도, 창 길이를 바꾸면 다시 시작하지 않고 적용된다", async () => {
  let limit = 1;
  let windowMs = 60_000;
  const app = express();
  app.use(signedInAs(() => ({ id: "u1" })));
  app.use(limiter(() => limit, { windowOf: () => windowMs }));
  app.get("/x", (_req, res) => res.json({ ok: true }));
  const server = await listenForFetch(app);
  after(() => server.close());
  const status = async () => (await fetch(`${baseUrl(server)}/x`, { signal: AbortSignal.timeout(3000) })).status;

  assert.deepEqual([await status(), await status()], [200, 429]);
  limit = 3;
  assert.equal(await status(), 200, "한도는 요청마다 읽는다");
  assert.equal(await status(), 429);

  tunablesChanged();
  assert.equal(await status(), 429, "창 길이가 그대로면 센 수도 그대로");
  windowMs = 30_000;
  tunablesChanged();
  assert.equal(await status(), 200, "창 길이가 바뀌면 새로 센다");
});
