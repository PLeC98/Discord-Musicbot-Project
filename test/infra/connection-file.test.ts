// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/infra/connection-file.ts, src/infra/secret-key.ts: 파일 전체가 비밀 키로 잠겨 평문이 남지 않고, 다른 키, 변조된 파일, 망가진 파일은 풀리지 않는다. 쓰다 만 파일이 기존 값을 지우지 않는다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readConnection, writeConnection, type Connection } from "../../src/infra/connection-file.ts";
import { createKeyFile, isSecretsKey, newSecretsKey, readKeyFile } from "../../src/infra/secret-key.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "connection-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const key = newSecretsKey();
const one: Connection = { appId: "123456789012345678", values: { DISCORD_TOKEN: "token-in-file", CLIENT_SECRET: "secret-in-file", DASHBOARD_URL: "https://music.example.com" }, savedAt: { DISCORD_TOKEN: 1 } };
const at = (name: string) => path.join(dir, name);

test("쓴 그대로 읽힌다. 파일에 토큰도 주소도 평문으로 남지 않는다", () => {
  writeConnection(at("a.dat"), key, one);
  assert.deepEqual(readConnection(at("a.dat"), key), { state: "ok", connection: one });
  assert.doesNotMatch(fs.readFileSync(at("a.dat"), "utf8"), /token-in-file|secret-in-file|music\.example/);
});

test("시험할 새 주소는 확정한 값과 따로 읽힌다. 모양이 어긋난 시험은 없는 것으로 보고 나머지 값은 살린다", () => {
  const trial = { bundle: { url: "http://new.lan:4000", port: 4000, host: "", trustProxy: "" }, by: "1", begun: false };
  writeConnection(at("trial.dat"), key, { ...one, trial });
  assert.deepEqual(readConnection(at("trial.dat"), key), { state: "ok", connection: { ...one, trial } });
  for (const bent of [
    { ...trial, by: 1 },

    { ...trial, bundle: { ...trial.bundle, port: "4000" } },
    { by: "1", begun: false },
  ]) {
    writeConnection(at("trial.dat"), key, { ...one, trial: bent as unknown as Connection["trial"] });
    assert.deepEqual(readConnection(at("trial.dat"), key), { state: "ok", connection: one });
  }
});

test("없는 파일, 없는 키, 다른 키를 구분한다", () => {
  assert.equal(readConnection(at("missing.dat"), key).state, "none");
  assert.equal(readConnection(at("a.dat"), null).state, "no-key");
  assert.equal(readConnection(at("a.dat"), "short").state, "no-key");
  assert.equal(readConnection(at("a.dat"), newSecretsKey()).state, "other-key");
});

test("어느 필드든 변조하면 풀리지 않는다", () => {
  const sealed = JSON.parse(fs.readFileSync(at("a.dat"), "utf8")) as Record<string, string>;
  for (const field of ["iv", "tag", "data"]) {
    const bytes = Buffer.from(sealed[field], "base64");
    bytes[0] ^= 1;
    fs.writeFileSync(at("bent.dat"), JSON.stringify({ ...sealed, [field]: bytes.toString("base64") }));
    assert.equal(readConnection(at("bent.dat"), key).state, "broken", field);
  }
  // 짧은 인증 태그를 받아 주면 위조가 쉬워진다
  fs.writeFileSync(at("bent.dat"), JSON.stringify({ ...sealed, tag: Buffer.from(sealed.tag, "base64").subarray(0, 4).toString("base64") }));
  assert.equal(readConnection(at("bent.dat"), key).state, "broken");
});

test("비었거나 잘렸거나 JSON이 아니거나 모르는 형식이면 broken", () => {
  const whole = fs.readFileSync(at("a.dat"), "utf8");
  for (const text of ["", "null", "[]", whole.slice(0, 40), whole.replace('"format":1', '"format":2')]) {
    fs.writeFileSync(at("bad.dat"), text);
    assert.equal(readConnection(at("bad.dat"), key).state, "broken", text.slice(0, 20));
  }
});

test("덮어쓰면 새 값만 남고, 쓰다 만 임시 파일이 있어도 기존 값이 읽히고 다음 저장도 된다", () => {
  fs.writeFileSync(at("a.dat.part"), "half");
  assert.equal(readConnection(at("a.dat"), key).state, "ok");
  const next = { ...one, values: { DISCORD_TOKEN: "new-token" } };
  writeConnection(at("a.dat"), key, next);
  assert.deepEqual(readConnection(at("a.dat"), key), { state: "ok", connection: next });
  assert.ok(!fs.existsSync(at("a.dat.part")));
});

test("키 파일: 만들면 읽히고, 이미 있으면 덮어쓰지 않는다. 없으면 null, 읽지 못하면 없는 것으로 보지 않는다", () => {
  const file = path.join(dir, "new-folder", "secret.key");
  assert.equal(readKeyFile(file), null);
  const made = createKeyFile(file);
  assert.ok(isSecretsKey(made));
  assert.equal(readKeyFile(file), made);
  assert.throws(() => createKeyFile(file), { code: "EEXIST" });
  assert.equal(readKeyFile(file), made);
  assert.throws(() => readKeyFile(dir)); // 폴더라 읽지 못한다
});

test("두 파일 모두 본인만 읽는다(POSIX)", { skip: process.platform === "win32" && "Windows는 폴더 권한을 따른다" }, () => {
  for (const file of [at("a.dat"), path.join(dir, "new-folder", "secret.key")]) assert.equal(fs.statSync(file).mode & 0o777, 0o600, file);
});
