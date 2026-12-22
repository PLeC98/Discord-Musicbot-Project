// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/config/connection.ts: 환경 변수(.env 포함)가 연결 파일을 이기고, 빈 값은 없는 것으로 본다. 파일의 값은 process.env에 올라가지 않는다. 사용하지 못하는 파일은 문제로 알린다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configSource, connectionProblem, isPreset, loadConnection } from "../../src/config/connection.ts";
import { loadConfig } from "../../src/config/index.ts";
import { writeConnection } from "../../src/infra/connection-file.ts";
import { createKeyFile, newSecretsKey } from "../../src/infra/secret-key.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "connection-source-"));
const files = { secretKey: path.join(dir, "secret.key"), connection: path.join(dir, "connection.dat") };
const nowhere = { secretKey: path.join(dir, "no.key"), connection: path.join(dir, "no.dat") };
const key = createKeyFile(files.secretKey);
writeConnection(files.connection, key, { appId: null, values: { DISCORD_TOKEN: "stored", CLIENT_SECRET: "stored-secret", DASHBOARD_PORT: "4000", DASHBOARD_URL: "https://music.example.com" }, savedAt: {} });
after(() => {
  loadConnection({}, nowhere);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("환경 변수가 없으면 두 파일의 값으로 설정된다", () => {
  loadConnection({}, files);
  assert.equal(connectionProblem(), null);
  const { config, problems } = loadConfig(configSource({}));
  assert.deepEqual(problems, []);
  assert.equal(config.discord.token, "stored");
  assert.equal(config.discord.clientSecret, "stored-secret");
  assert.equal(config.dashboard.port, 4000);
  assert.equal(config.dashboard.url, "https://music.example.com");
  assert.equal(config.secrets.key, key);
});

test("환경 변수가 이긴다. 공백뿐인 값은 없는 것으로 본다", () => {
  const env = { DISCORD_TOKEN: "shell", CLIENT_SECRET: "  ", OTHER: "kept" };
  loadConnection(env, files);
  const source = configSource(env);
  assert.deepEqual([source.DISCORD_TOKEN, source.CLIENT_SECRET, source.OTHER], ["shell", "stored-secret", "kept"]);
  assert.deepEqual([isPreset("DISCORD_TOKEN", env), isPreset("CLIENT_SECRET", env)], [true, false]);
});

test("파일의 토큰과 비밀 키는 process.env에 올라가지 않는다(올리면 외부 도구가 물려받는다)", () => {
  const before = { ...process.env };
  loadConnection(process.env, files);
  configSource();
  assert.deepEqual({ ...process.env }, before);
});

test("비밀 키가 맞지 않으면 값을 사용하지 않고 까닭을 알린다", () => {
  const env = { SECRETS_KEY: newSecretsKey() };
  loadConnection(env, files);
  assert.match(String(connectionProblem()), /다른 비밀 키로 암호화/);
  assert.equal(configSource(env).DISCORD_TOKEN, undefined);
  loadConnection({}, { ...files, secretKey: nowhere.secretKey });
  assert.match(String(connectionProblem()), /비밀 키가 없음/);
  loadConnection({}, { ...files, secretKey: dir });
  assert.match(String(connectionProblem()), /secret\.key를 읽지 못함/);
  fs.writeFileSync(path.join(dir, "bad.key"), "짧다");
  loadConnection({}, { ...nowhere, secretKey: path.join(dir, "bad.key") });
  assert.match(String(connectionProblem()), /secret\.key/);
  assert.equal(configSource({}).SECRETS_KEY, undefined);
});

test("두 파일이 없으면 환경 변수 그대로다(.env로 쓰는 설치)", () => {
  const env = { DISCORD_TOKEN: "t", CLIENT_SECRET: "s", SECRETS_KEY: key };
  loadConnection(env, nowhere);
  assert.equal(connectionProblem(), null);
  assert.deepEqual(configSource(env), env);
});
