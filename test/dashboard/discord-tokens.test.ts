// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/discord-tokens.ts: 만료가 가까운 접근 토큰을 갱신해 세션 행에 적는다. 갱신 토큰은 한 번만 쓴다(같은 세션이 한꺼번에 요청해도 하나).
// 거절되면 갱신 토큰을 버리고, 일시적인 실패는 접근 토큰이 남아 있으면 그것을 쓰며 잠시 다시 묻지 않는다. 끝난 세션에는 주지 않는다. 토큰은 로그에 남지 않는다

import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import type { Request } from "express";
import { fake } from "../helpers/fake.ts";
import { userGuildsFixture } from "../helpers/user-guilds.ts";
import { discordTokenOf, tokensOf, tokenRejected, _resetTokens, REFRESH_BEFORE_MS } from "../../src/dashboard/discord-tokens.ts";
import type { DiscordHttp } from "../../src/dashboard/discord-api.ts";
import sink from "../../src/infra/log/sink.ts";
import { useAppId } from "../../src/infra/app-id.ts";
useAppId("123456789012345678");

const tokens = userGuildsFixture();
after(() => tokens.close());
const { store } = tokens;
const sid = "sid-u1";
const req = fake<Pick<Request, "sessionID" | "sessionStore">>({ sessionID: sid, sessionStore: store });

let answer: () => Promise<{ data: unknown }>;
const sent: Array<Record<string, string>> = [];
const revoked: string[] = [];
const http = fake<DiscordHttp>({
  post: async (url: string, body: URLSearchParams) => {
    if (url.endsWith("/revoke")) {
      revoked.push(String(body.get("token")));
      return { data: {} };
    }
    assert.ok(url.endsWith("/oauth2/token"));
    sent.push(Object.fromEntries(body));
    return answer();
  },
});
const NOW = 1_000_000_000_000;
const refused =
  (status: number, data: unknown = {}) =>
  () =>
    Promise.reject(Object.assign(new Error("거절"), { response: { status, data } }));
const token = (now = NOW) => discordTokenOf(req, { http, now });
const put = (left: number, refresh: string | null = "refresh-1") => store.saveDiscordToken(sid, { access: "access-1", refresh, expiresAt: NOW + left });

beforeEach(() => {
  tokens.signIn("u1");
  _resetTokens();
  sent.length = 0;
  revoked.length = 0;
  answer = async () => ({ data: { access_token: "access-2", refresh_token: "refresh-2", expires_in: 604_800 } });
});

test("만료가 많이 남았거나 갱신 토큰이 없으면 그대로 쓴다", async () => {
  put(REFRESH_BEFORE_MS);
  assert.equal(await token(), "access-1");
  put(1000, null);
  assert.equal(await token(), "access-1");
  put(-1, null);
  assert.equal(await token(), null, "만료된 토큰으로 디스코드에 묻지 않는다");
  assert.equal(sent.length, 0);
});

test("만료가 가까우면 갱신해 세션 행에 적고, 한꺼번에 요청해도 갱신 토큰은 한 번만 보낸다", async () => {
  put(REFRESH_BEFORE_MS - 1);
  assert.deepEqual(await Promise.all([token(), token()]), ["access-2", "access-2"]);
  assert.deepEqual(
    sent.map(({ grant_type, refresh_token }) => [grant_type, refresh_token]),
    [["refresh_token", "refresh-1"]],
  );
  assert.deepEqual(store.readDiscordTokens(sid), { access: "access-2", refresh: "refresh-2", expiresAt: NOW + 604_800_000 });
  assert.equal(await token(), "access-2");
  assert.equal(sent.length, 1);
});

test("갱신이 거절되면 갱신 토큰을 버리고 지금 접근 토큰을 쓴다(다시 묻지 않는다)", async () => {
  put(1000);
  answer = refused(400, { error: "invalid_grant" });
  assert.equal(await token(), "access-1");
  assert.equal(store.readDiscordTokens(sid)?.refresh, null);
  assert.equal(await token(NOW + 1001), null, "만료되면 쓸 수 있는 토큰이 없다");
  assert.equal(sent.length, 1);
});

test("일시적인 실패: 접근 토큰이 남아 있으면 쓰며 1분 동안 다시 묻지 않고, 만료됐으면 예외를 던진다", async () => {
  put(1000);
  answer = refused(503);
  assert.equal(await token(), "access-1");
  assert.equal(await token(NOW + 500), "access-1");
  await assert.rejects(token(NOW + 59_999), "만료돼도 1분 안에는 다시 묻지 않는다");
  assert.equal(sent.length, 1);
  await assert.rejects(token(NOW + 60_000));
  assert.equal(store.readDiscordTokens(sid)?.refresh, "refresh-1", "갱신 토큰은 남긴다");
  answer = async () => ({ data: { access_token: "access-3", expires_in: 604_800 } });
  assert.equal(await token(NOW + 120_000), "access-3");
  assert.equal(store.readDiscordTokens(sid)?.refresh, "refresh-1", "새 갱신 토큰이 오지 않으면 쓰던 것");
});

test("앱 자격이 거절되면(CLIENT_SECRET) 모든 세션이 1분 동안 갱신하지 않고, 토큰 거절로 보지 않는다", async () => {
  put(-1);
  answer = refused(401, { error: "invalid_client" });
  const error = await token().catch((e: unknown) => e);
  assert.equal(tokenRejected(error), false);
  tokens.signIn("u2");
  store.saveDiscordToken("sid-u2", { access: "access-9", refresh: "refresh-9", expiresAt: NOW - 1 });
  await assert.rejects(discordTokenOf(fake<Pick<Request, "sessionID" | "sessionStore">>({ sessionID: "sid-u2", sessionStore: store }), { http, now: NOW + 59_999 }));
  assert.equal(sent.length, 1);
});

test("저장에 실패해도 이 요청은 새 접근 토큰으로 마친다", async (t) => {
  put(-1);
  t.mock.method(store, "saveDiscordToken", () => {
    throw new Error("disk full");
  });
  assert.equal(await token(), "access-2");
});

test("갱신하는 사이 끝난 세션에는 토큰을 적지도 주지도 않는다", async () => {
  put(-1);
  let release: () => void = () => {};
  answer = () => new Promise((resolve) => (release = () => resolve({ data: { access_token: "access-2" } })));
  const asking = token();
  store.destroy(sid);
  release();
  assert.equal(await asking, null);
  assert.equal(store.readDiscordTokens(sid), null);
  assert.deepEqual(revoked, [], "폐기하지 않는다(막 다시 로그인한 세션까지 끊긴다)");
});

test("토큰 응답을 저장할 모양으로 바꾼다. 모르는 값은 비운다", () => {
  assert.deepEqual(tokensOf({ access_token: "a", refresh_token: "r", expires_in: 10 }, 5), { access: "a", refresh: "r", expiresAt: 10_005 });
  assert.deepEqual(tokensOf({ access_token: "a", refresh_token: 1, expires_in: "x" }, 5), { access: "a", refresh: null, expiresAt: null });
});

test("토큰이 로그에 남지 않는다", () => {
  for (const { text } of sink.buffer) assert.doesNotMatch(text, /access-\d|refresh-\d/);
});
