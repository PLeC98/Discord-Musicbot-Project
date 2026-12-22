// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/routes/connection.ts: 접속 정보 카드. 토큰과 시크릿은 응답에 내려가지 않고, 최근 로그인과 암호화된 화면이 있어야 받는다. 환경 변수로 정한 값과 시험 중에는 바꾸지 않는다.
// 연결 파일은 임시 폴더, 디스코드 확인은 가짜

import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import config, { reloadConnection } from "../../src/config/index.ts";
import { savedConnection } from "../../src/config/connection.ts";
import { createKeyFile, newSecretsKey } from "../../src/infra/secret-key.ts";
import { useAppId } from "../../src/infra/app-id.ts";
import { _setAppOwners } from "../../src/usecases/app-owners.ts";
import { _resetTrial } from "../../src/dashboard/address-trial.ts";
import { createConnectionRouter, type Checks } from "../../src/dashboard/routes/connection.ts";
import { RECENT_LOGIN_MS } from "../../src/dashboard/contract/identity.ts";
import type { ConnectionRefusal, ConnectionView } from "../../src/dashboard/contract/connection.ts";
import { personalApp } from "../helpers/app-owners.ts";
import { fake } from "../helpers/fake.ts";
import { baseUrl, listenForFetch } from "../helpers/listen.ts";
import { checksOf, foundOf } from "../helpers/setup.ts";

const APP = "a";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "connection-route-"));
const NAMES = ["SECRETS_KEY", "DISCORD_TOKEN", "CLIENT_SECRET", "DASHBOARD_URL", "DASHBOARD_PORT", "DASHBOARD_HOST", "DASHBOARD_TRUST_PROXY", "LOG_LANGUAGE"] as const;
const shell = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
let n = 0;
let files = { secretKey: "", connection: "" };
let who = "owner";
let loginAt = () => Date.now();
let redirects: string[] | null = null;
let restarts: string[] = [];
const fakes = checksOf();
const checks: Checks = {
  token: async (token, { appId }) => {
    const found = await fakes.token(token || "a.running", appId);
    return "reason" in found ? found : { ...found, redirects };
  },
  secret: (secret, appId) => fakes.secret(secret, appId),
  address: (raw, port) => fakes.address(raw, port) as ReturnType<Checks["address"]>,
};

const app = express();
app.use(express.json());
app.use((req: Request, _res: Response, next: NextFunction) => {
  req.session = fake<Request["session"]>({ user: { id: who, username: who }, loginAt: loginAt() });
  next();
});
let router = createConnectionRouter(checks);
app.use("/c", (req, res, next) => router(req, res, next));
const server = await listenForFetch(app);

beforeEach(() => {
  for (const name of NAMES) delete process.env[name];
  const dir = path.join(root, String(++n));
  fs.mkdirSync(dir);
  files = { secretKey: path.join(dir, "secret.key"), connection: path.join(dir, "connection.dat") };
  createKeyFile(files.secretKey);
  _resetTrial();
  reloadConnection(files);
  _setAppOwners(personalApp("owner"));
  useAppId(APP);
  router = createConnectionRouter(checks);
  who = "owner";
  loginAt = () => Date.now();
  redirects = null;
  restarts = [];
  app.locals.restart = (by, options) => void restarts.push(`${String(by)} ${options?.announce}`);
});
after(() => {
  _setAppOwners(null);
  server.close();
  for (const [name, value] of Object.entries(shell)) if (value !== undefined) process.env[name] = value;
  reloadConnection({ secretKey: path.join(root, "none"), connection: path.join(root, "none") });
  fs.rmSync(root, { recursive: true, force: true });
});

type Reply = ConnectionView & { code?: string; refusal?: ConnectionRefusal };
const LOCAL = "http://localhost:33333";
async function call(method: string, at = "", body?: unknown, origin: string | null = LOCAL): Promise<{ status: number; json: Reply; text: string }> {
  const res = await fetch(`${baseUrl(server)}/c${at}`, { method, headers: { ...(body !== undefined && { "content-type": "application/json" }), ...(origin && { origin }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, json: JSON.parse(text) as Reply, text };
}
const token = (value: string, origin?: string | null) => call("PUT", "/token", { value }, origin);
const secret = (value: string, origin?: string | null) => call("PUT", "/secret", { value }, origin);
const bundle = (over: object = {}) => call("PUT", "/bundle", { url: "", port: 33333, host: "", trustProxy: "", ...over });

test("토큰과 시크릿은 어느 응답에도 없고, 끝 네 글자와 저장한 시각만 간다", async () => {
  const saved = [await token("a.super-secret-token-1234"), await secret("a-super-secret-value-5678"), await call("GET")];
  for (const { status, text } of saved) {
    assert.equal(status, 200);
    assert.ok(!text.includes("super-secret"), text);
  }
  const { json } = saved[2];
  assert.deepEqual([json.token?.last4, json.secret?.last4], ["1234", "5678"]);
  assert.ok(json.token?.updatedAt);
  assert.ok(!fs.readFileSync(files.connection, "utf8").includes("super-secret"));
});

test("시크릿은 바로 쓰고, 토큰은 저장한 뒤 다시 시작한다. 실행기가 없으면 다시 시작을 기다린다고 알린다", async () => {
  await secret("a-next");
  assert.deepEqual([config.discord.clientSecret, restarts], ["a-next", []]);
  await token("a.next");
  assert.deepEqual([savedConnection()?.values.DISCORD_TOKEN, restarts], ["a.next", ["owner true"]]);
  app.locals.restart = null;
  const { json } = await token("a.later");
  assert.deepEqual([json.canRestart, json.tokenWaiting, restarts.length], [false, true, 1]);
});

test("다른 앱의 토큰, 틀린 값은 까닭과 함께 거절하고 저장하지 않는다", async () => {
  assert.deepEqual([(await token("b.other")).status, (await token("b.other")).json.refusal?.reason], [422, "other-app"]);
  assert.equal((await secret("wrong")).json.refusal?.reason, "secret-wrong");
  assert.deepEqual([savedConnection(), restarts], [null, []]);
});

test("암호화되지 않은 화면이거나 어디서 열었는지 모르면 토큰과 시크릿을 받지 않는다. https와 이 기기에서 연 화면은 받는다", async () => {
  for (const origin of ["http://192.168.0.5:33333", "http://music.example.com", "null", "http://localhost.evil.com", null]) {
    for (const send of [token, secret]) assert.equal((await send("a.x", origin)).json.code, "connection-insecure", String(origin));
  }
  assert.equal(savedConnection(), null);
  for (const origin of ["https://music.example.com", "http://127.0.0.1:33333", "http://[::1]:33333"]) assert.equal((await secret("a-ok", origin)).status, 200, origin);
});

test("운영자가 아니면 볼 수도 없고, 로그인한 지 오래됐으면 바꿀 수 없다. 되돌리기는 오래된 로그인으로도 된다", async () => {
  loginAt = () => Date.now() - RECENT_LOGIN_MS - 1;
  for (const res of [await token("a.x"), await secret("a-x"), await bundle({ port: 4000 })]) assert.equal(res.json.code, "reauth-required");
  assert.equal((await call("DELETE", "/trial")).status, 200);
  who = "someone";
  loginAt = () => Date.now();
  for (const res of [await call("GET"), await token("a.x"), await bundle({ port: 4000 }), await call("DELETE", "/trial")]) assert.equal(res.json.code, "must-owner");
});

test("환경 변수로 정한 값은 바꾸지 않는다. 값은 알리지 않고 정해져 있다는 것만 알린다", async () => {
  Object.assign(process.env, { DISCORD_TOKEN: "a.shell-token", CLIENT_SECRET: "a-shell-secret", DASHBOARD_TRUST_PROXY: "203.0.113.7" });
  reloadConnection(files);
  const { json, text } = await call("GET");
  assert.deepEqual([json.preset, json.token, json.secret], [{ token: true, secret: true, bundle: true, logLanguage: false }, null, null]);
  assert.ok(!text.includes("shell-"), text);
  for (const res of [await token("a.x"), await secret("a-x"), await bundle({ port: 4000 })]) assert.equal(res.json.code, "connection-locked");
});

test("주소 묶음: 저장하면 시험을 기다리고 다시 시작한다. 그동안 다른 값은 바꾸지 않고, 되돌리면 저장한 것이 없어진다", async () => {
  const { json } = await bundle({ url: "https://music.example.com", host: "127.0.0.1" });
  assert.deepEqual(json.trial, { state: "waiting", bundle: { url: "https://music.example.com", port: 33333, host: "127.0.0.1", trustProxy: "" }, leftMs: null });
  assert.deepEqual([json.bundle.url, config.dashboard.url, savedConnection()?.trial?.by, restarts], [LOCAL, LOCAL, "owner", ["owner true"]]);
  for (const res of [await token("a.x"), await secret("a-x"), await bundle({ port: 4000 })]) assert.equal(res.json.code, "connection-locked");
  assert.deepEqual([(await call("DELETE", "/trial")).json.trial, savedConnection()?.trial, restarts.length], [null, undefined, 1]);
});

test("주소 묶음: 틀린 IP와 프록시, 바꾼 것이 없는 저장, 디스코드에 등록하지 않은 주소를 거절한다", async () => {
  assert.equal((await bundle({ host: "my-server" })).json.refusal?.reason, "host-bad");
  assert.deepEqual((await bundle({ trustProxy: "203.0.113.7, x" })).json.refusal, { reason: "proxy-bad", detail: "x" });
  assert.equal((await bundle()).json.code, "nothing-to-save");
  redirects = foundOf(APP).redirects;
  assert.equal((await bundle({ url: "https://music.example.com" })).json.refusal?.reason, "redirect-missing");
  assert.equal(savedConnection(), null);
  // 디스코드가 목록을 알려 주지 않으면 시험이 가려낸다
  redirects = null;
  assert.equal((await bundle({ url: "https://music.example.com" })).status, 200);
});

test("다른 키로 잠긴 연결 파일은 되돌릴 수 있게 덮어쓰지 않는다", async () => {
  await secret("a-first");
  const before = fs.readFileSync(files.connection);
  process.env.SECRETS_KEY = newSecretsKey();
  reloadConnection(files);
  assert.equal((await secret("a-second")).json.code, "connection-save-failed");
  assert.deepEqual(fs.readFileSync(files.connection), before);
});

test("로그 언어: 쓸 수 있는 언어만 저장한다", async () => {
  assert.equal((await call("PUT", "/log-language", { value: "xx" })).json.code, "nothing-to-save");
  assert.deepEqual((await call("PUT", "/log-language", { value: "ko" })).json.logLanguage, { saved: "ko", now: "ko" });
});
