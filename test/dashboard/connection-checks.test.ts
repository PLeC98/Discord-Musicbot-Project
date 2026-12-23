// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/connection-checks.ts: 저장하기 전에 확인하는 봇 토큰, 클라이언트 시크릿, 대시보드 주소와 포트

import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { checkAddress, checkSecret, checkToken, changePermissions, redirectState, refused, type Place } from "../../src/dashboard/connection-checks.ts";
import { RECOMMENDED } from "../../src/dashboard/contract/setup.ts";
import type { AppRest } from "../../src/dashboard/intent-enable.ts";
import type { DiscordHttp } from "../../src/dashboard/discord-api.ts";

const TOKEN = "MTA5NjAwMjU1MjA0NDE5MTgzNg.GaBcDe.f-ake_token_value";
const APP = { id: "1096002552044191800", name: "노래하는 봇", icon: "a_abc", flags: 0, approximate_guild_count: 3, team: null, owner: { id: "11", username: "owner" } };

/** 요청한 토큰을 적고 정해 둔 답을 하는 디스코드 */
function discord(app: unknown, { fail }: { fail?: unknown } = {}) {
  const asked: string[] = [];
  const now = { ...(app as object) } as { flags?: number };
  const rest: AppRest = {
    get: async () => {
      if (fail) throw fail;
      return now;
    },
    patch: async (_route, { body }) => Object.assign(now, body),
  };
  return { asked, connect: (token: string) => (asked.push(token), rest) };
}

const ok = <T extends object>(out: T): Exclude<T, { reason: unknown }> => {
  assert.ok(!("reason" in out), `거절됨: ${JSON.stringify(out)}`);
  return out as Exclude<T, { reason: unknown }>;
};

test("토큰을 확인하면 앱, 운영자가 될 사람, 인텐트, 등록한 돌아올 주소를 반환한다", async () => {
  const { connect } = discord({ ...APP, flags: 1 << 19, redirect_uris: ["http://localhost:33333/auth/callback", 7] });
  const found = ok(await checkToken(TOKEN, { connect }));
  assert.deepEqual(found.app, { id: APP.id, name: APP.name, iconUrl: `https://cdn.discordapp.com/app-icons/${APP.id}/a_abc.webp?size=256`, operator: "owner", team: null });
  assert.deepEqual(found.intents, { messageContent: true, guildMembers: false, approval: false });
  assert.deepEqual(found.redirects, ["http://localhost:33333/auth/callback"]);
  assert.deepEqual(found.operatorIds, ["11"]);
});

test("팀 앱이면 팀 소유자가, OWNER_ID가 있으면 그 사람이 운영자다", async () => {
  const members = [{ membership_state: 2, role: "admin", user: { id: "22", username: "lead" } }];
  const { connect } = discord({ ...APP, team: { id: "9", name: "밴드", owner_user_id: "22", members } });
  const found = ok(await checkToken(TOKEN, { connect }));
  assert.equal(found.app.operator, "lead");
  assert.equal(found.app.team, "밴드");
  assert.deepEqual(ok(await checkToken(TOKEN, { connect, ownerId: "33" })).operatorIds, ["33"]);
});

test("다른 자리의 값과 헤더에 넣지 못하는 글자는 디스코드에 보내지 않는다", async () => {
  const { asked, connect } = discord(APP);
  const reasonOf = async (value: string) => ((await checkToken(value, { connect })) as { reason: string }).reason;
  assert.equal(await reasonOf(""), "empty");
  assert.equal(await reasonOf("1096002552044191800"), "looks-id");
  assert.equal(await reasonOf("a".repeat(32)), "looks-secret");
  assert.equal(await reasonOf(`${TOKEN}\r\nX-Evil: 1`), "token-wrong");
  assert.equal(await reasonOf(`${TOKEN}가`), "token-wrong");
  assert.deepEqual(asked, []);
});

test("디스코드의 거절은 상태 코드로, 연결 실패는 오류 코드로 알리고 토큰은 담지 않는다", async () => {
  const wrong = await checkToken(TOKEN, discord(APP, { fail: Object.assign(new Error(TOKEN), { status: 401 }) }));
  assert.deepEqual(wrong, { reason: "token-wrong", status: 401 });
  assert.deepEqual(await checkToken(TOKEN, discord(APP, { fail: Object.assign(new Error(TOKEN), { status: 503 }) })), { reason: "discord", status: 503 });
  assert.deepEqual(await checkToken(TOKEN, discord(APP, { fail: Object.assign(new TypeError(TOKEN), { cause: { code: "ENOTFOUND" } }) })), { reason: "discord", detail: "ENOTFOUND" });
  const nameless = await checkToken(TOKEN, discord(APP, { fail: new Error(TOKEN) }));
  assert.ok(!JSON.stringify(nameless).includes(TOKEN));
});

test("appId를 정하면 그 앱의 토큰만 받는다", async () => {
  assert.deepEqual(await checkToken(TOKEN, { ...discord(APP), appId: "1" }), { reason: "other-app" });
  assert.ok(!refused(await checkToken(TOKEN, { ...discord(APP), appId: APP.id })));
});

test("앱 설정을 바꾸고 바뀐 상태를 반환한다. 승인이 필요한 앱의 인텐트는 그대로다", async () => {
  const app = { ...APP, integration_types_config: { 0: {}, 1: {} } };
  const small = ok(await changePermissions(TOKEN, RECOMMENDED, discord(app)));
  assert.deepEqual([small.intents, small.userInstall], [{ messageContent: true, guildMembers: true, approval: false }, false]);
  const big = ok(await changePermissions(TOKEN, RECOMMENDED, discord({ ...app, approximate_guild_count: 100 })));
  assert.deepEqual([big.intents, big.userInstall], [{ messageContent: false, guildMembers: false, approval: true }, false]);
});

/** 폐기 요청에 정해 둔 답을 하는 HTTP 클라이언트 */
function revoking(response?: { status: number; data: unknown }) {
  const sent: string[] = [];
  const http = {
    post: async (_url: string, body: URLSearchParams, init?: { headers?: Record<string, string> }) => {
      sent.push(`${body} ${JSON.stringify(init)}`);
      if (response) throw Object.assign(new Error("거절"), { response });
      return { data: {} };
    },
  } as unknown as DiscordHttp;
  return { sent, http };
}

test("시크릿은 가짜 토큰 폐기로 확인하고, 봇 토큰으로 보이는 값은 보내지 않는다", async () => {
  const good = revoking();
  assert.equal(await checkSecret("s3cret", APP.id, good.http), null);
  assert.equal(good.sent.length, 1);
  assert.deepEqual(await checkSecret(TOKEN, APP.id, good.http), { reason: "looks-token" });
  assert.deepEqual(await checkSecret("", APP.id, good.http), { reason: "empty" });
  assert.equal(good.sent.length, 1);
  assert.deepEqual(await checkSecret("s3cret", APP.id, revoking({ status: 401, data: { error: "invalid_client" } }).http), { reason: "secret-wrong", status: 401 });
  assert.deepEqual(await checkSecret("s3cret", APP.id, revoking({ status: 503, data: "" }).http), { reason: "discord", status: 503 });
});

const HERE: Place = { envHost: null, container: false, certs: false };
const free = { listen: async () => null, publicUrl: async () => ({ open: true as const }) };
const address = (raw: string, port: number | null = 33333, place = HERE, io = free) => checkAddress(raw, port, place, io);

test("주소를 비우면 이 기기에서만 여는 주소, 넣으면 origin만 남긴다", async () => {
  assert.deepEqual(await address(""), { url: "http://localhost:33333", port: 33333, kind: "local" });
  assert.deepEqual(await address("https://music.example.com/"), { url: "https://music.example.com", port: 33333, kind: "https" });
  assert.deepEqual(await address("http://192.168.0.5:33333"), { url: "http://192.168.0.5:33333", port: 33333, kind: "lan" });
  assert.deepEqual(await address("http://127.0.0.1:33333"), { url: "http://127.0.0.1:33333", port: 33333, kind: "local" });
});

test("모양이 틀린 주소와 포트를 거절한다", async () => {
  const reasonOf = async (raw: string, port: number | null = 33333) => ((await address(raw, port)) as { reason: string }).reason;
  for (const raw of ["music.example.com", "ftp://a.example", "https://user:pw@a.example"]) assert.equal(await reasonOf(raw), "address-bad", raw);
  for (const raw of ["https://a.example/bot", "https://a.example/?", "https://a.example/#x"]) assert.equal(await reasonOf(raw), "address-path", raw);
  for (const port of [null, 0, 65536, 1.5]) assert.equal(await reasonOf("", port), "port-bad", String(port));
});

test("인터넷 평문 주소와, 인증서 파일이 있는데 https가 아닌 주소를 거절한다", async () => {
  assert.deepEqual(await address("http://a.example", 33333, HERE, { ...free, publicUrl: async () => ({ open: false as const, detail: "a.example → 203.0.113.20" }) } as never), { reason: "address-public-http", detail: "a.example → 203.0.113.20" });
  assert.deepEqual(await address("", 33333, { ...HERE, certs: true }), { reason: "address-needs-https" });
});

test("다른 프로그램이 쓰는 포트를 거절하고, 확인하느라 연 포트는 닫아 둔다", async () => {
  const holder = net.createServer();
  await new Promise<void>((done) => holder.listen(0, "127.0.0.1", done));
  const { port } = holder.address() as net.AddressInfo;
  assert.deepEqual(await checkAddress("", port, HERE), { reason: "port-used" });
  await new Promise((done) => holder.close(done));
  assert.ok(!refused(await checkAddress("", port, HERE)));
  assert.ok(!refused(await checkAddress("", port, HERE)));
});

test("돌아올 주소의 등록은 앱 응답에 목록이 있을 때만 판정한다", () => {
  assert.equal(redirectState(null, "https://a.example"), "unknown");
  assert.equal(redirectState([], "https://a.example"), "missing");
  assert.equal(redirectState(["https://a.example/auth/callback"], "https://a.example"), "ok");
});
