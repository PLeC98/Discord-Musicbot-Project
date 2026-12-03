// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/autoplay/assist/google-auth.ts: 서비스 계정 JSON → 액세스 토큰.
//
// 이 파일이 다루는 private_key는 이 기능에서 가장 값비싼 비밀이다.
// 어떤 경로로도 밖으로 나가지 않는 것이 여기서 지킬 계약이다.

import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { test, after } from "node:test";
import assert from "node:assert/strict";

import * as auth from "../../src/autoplay/assist/google-auth.ts";
import { fake } from "../helpers/fake.ts";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "musicbot-sa-"));
after(() => fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5 }));

// 서명이 통과하려면 진짜 RSA 키가 있어야 해서 테스트에서 만든다
const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });

const ACCOUNT = { type: "service_account", project_id: "내-프로젝트", client_email: "bot@내-프로젝트.iam.gserviceaccount.com", private_key: privateKey };
// 서비스 계정은 JSON 내용으로 받는다(비밀 표에 암호화해 둔 것). 파일 경로는 받지 않는다
const SA_JSON = JSON.stringify(ACCOUNT);

const calls: Array<{ url: string; init?: RequestInit; body: string }> = [];
// 가짜 응답은 여기서 읽는 필드(ok, status, text)만 준다
type FakeReply = { ok: boolean; status: number; text: () => Promise<string> };
// 토큰 요청을 받는 가짜. answers로 응답을 정하고 accessToken에 넘긴다
let net: typeof fetch = () => Promise.reject(new Error("테스트가 답을 정하지 않았다"));
function answers(reply: object | (() => FakeReply)) {
  net = fake<typeof fetch>(async (url: string, init?: RequestInit) => {
    calls.push({ url, init, body: String(init?.body) });
    return typeof reply === "function" ? reply() : { ok: true, status: 200, text: async () => JSON.stringify(reply) };
  });
}

test("JWT로 토큰을 받아 온다", async () => {
  auth._reset();
  calls.length = 0;
  answers({ access_token: "ya29.토큰", expires_in: 3600 });

  assert.equal(await auth.accessToken(SA_JSON, { fetch: net }), "ya29.토큰");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://oauth2.googleapis.com/token");

  // 보낸 것은 서명한 JWT다. private_key 자체는 절대 안 나간다.
  const sent = new URLSearchParams(calls[0].body);
  assert.equal(sent.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
  assert.ok(!calls[0].body.includes("PRIVATE KEY"), "키가 그대로 담기면 안 된다");

  const [head, claims] = String(sent.get("assertion")).split(".");
  assert.equal(JSON.parse(Buffer.from(head, "base64url").toString()).alg, "RS256");
  const parsed = JSON.parse(Buffer.from(claims, "base64url").toString());
  assert.equal(parsed.iss, ACCOUNT.client_email);
  assert.equal(parsed.scope, "https://www.googleapis.com/auth/cloud-platform");
  assert.ok(parsed.exp > parsed.iat);
});

// 토큰은 한 시간짜리다. 판정마다 새로 받으면 그것만으로도 느려진다.
test("받아 둔 토큰을 다시 쓴다", async () => {
  auth._reset();
  calls.length = 0;
  answers({ access_token: "ya29.한번만", expires_in: 3600 });

  await auth.accessToken(SA_JSON, { fetch: net });
  await auth.accessToken(SA_JSON, { fetch: net });
  await auth.accessToken(SA_JSON, { fetch: net });
  assert.equal(calls.length, 1, "세 번 호출해도 토큰은 한 번만 받는다");
});

test("곧 만료될 토큰은 새로 받는다", async () => {
  auth._reset();
  calls.length = 0;
  answers({ access_token: "ya29.곧죽음", expires_in: 30 });

  await auth.accessToken(SA_JSON, { fetch: net });
  await auth.accessToken(SA_JSON, { fetch: net });
  assert.equal(calls.length, 2, "만료 직전이면 다시 받는다");
});

test("JSON을 통째로 입력해도 받는다", async () => {
  auth._reset();
  answers({ access_token: "ya29.인라인", expires_in: 3600 });
  assert.equal(await auth.accessToken(JSON.stringify(ACCOUNT), { fetch: net }), "ya29.인라인");
});

test("프로젝트는 JSON에서 끌어온다", () => {
  assert.equal(auth.projectOf(SA_JSON), "내-프로젝트");
  assert.equal(auth.projectOf(path.join(DIR, "vertex-sa.json")), "", "JSON이 아니면 빈 값(예외를 던지지 않는다)");
});

// 경로만 감추면 private_key가 디스크에 그대로 남는다. 경로는 아예 받지 않는다
test("파일 경로는 받지 않는다(읽으러 가지 않는다)", async () => {
  const file = path.join(DIR, "vertex-sa.json");
  fs.writeFileSync(file, SA_JSON);
  calls.length = 0;
  answers({ access_token: "x", expires_in: 3600 });
  await assert.rejects(() => auth.accessToken(file, { fetch: net }), /JSON 내용이어야 함/);
  assert.equal(calls.length, 0);
});

// ── 오류에 비밀이 섞이지 않는가 ───────────────────────────────────────────

test("어떤 오류에도 private_key가 나오지 않는다", async () => {
  auth._reset();

  const broken = JSON.stringify({ ...ACCOUNT, private_key: "-----BEGIN PRIVATE KEY-----\n망가진키\n-----END PRIVATE KEY-----\n" });

  const said: string[] = [];
  for (const where of [broken, JSON.stringify({ ...ACCOUNT, private_key: undefined }), "{깨진 JSON", path.join(DIR, "없다.json")]) {
    answers({ access_token: "x", expires_in: 3600 });
    await assert.rejects(
      () => auth.accessToken(where, { fetch: net }),
      (error: Error) => {
        said.push(error.message);
        return true;
      },
    );
  }

  // 저쪽이 401로 거절한 경우의 오류도 본다
  answers(() => ({ ok: false, status: 401, text: async () => "invalid_grant" }));
  await assert.rejects(
    () => auth.accessToken(SA_JSON, { fetch: net }),
    (error: Error) => {
      said.push(error.message);
      return /401/.test(error.message);
    },
  );

  assert.ok(said.length >= 5, "무엇이 잘못됐는지는 말해 줘야 한다");
  for (const line of said) {
    assert.ok(!line.includes("PRIVATE KEY"), `오류에 키가 남았다: ${line}`);
    assert.ok(!line.includes(privateKey.slice(40, 90)), `오류에 키 조각이 남았다: ${line}`);
  }
});
