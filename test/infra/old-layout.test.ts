// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/infra/old-layout.ts: 사용자 데이터가 예전 위치에 남아 있으면 알리고, 새 폴더에 무엇이 있든 넘어가지 않는다. 진입 파일이 무엇을 만들기 전에 확인한다

import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { leftBehind } from "../../src/infra/old-layout.ts";
import { PROJECT } from "../../src/infra/project-paths.ts";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "musicbot-old-layout-"));
let root = "";
let made = 0;
beforeEach(() => {
  root = path.join(base, String(made++));
  fs.mkdirSync(root);
});
after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }));

const put = (...files: string[]) => {
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), "x");
  }
};

test("새로 설치한 폴더, 이미 옮긴 폴더는 통과한다", () => {
  assert.deepEqual(leftBehind(root), []);
  put("userdata/database/settings.db", "userdata/.env", "userdata/logs/audit/audit-2026-12-22.ndjson");
  assert.deepEqual(leftBehind(root), []);
});

test("잃으면 안 되는 것이 하나라도 남았으면 옮길 것을 모두 적는다(DB, .env, 인증서, 감사 기록)", () => {
  put("database/settings.db", ".env", "certs/cert.pem", "logs/audit/a.ndjson", "audio_cache/a.opus", "vendor/ffmpeg/state.json");
  assert.deepEqual(leftBehind(root), ["database", ".env", "certs", "logs", "audio_cache", "vendor"]);
});

for (const file of ["database/users.db", ".env", "certs/key.pem", "logs/audit/a.ndjson"]) {
  test(`${file} 하나만 남아도 알린다`, () => {
    put(file);
    assert.deepEqual(leftBehind(root), [file.split("/")[0]]);
  });
}

test("다시 받을 수 있는 것, 잠금 파일만 든 DB 폴더, 봇 로그만 남았으면 통과한다", () => {
  put("audio_cache/a.opus", "vendor/ffmpeg/state.json", "database/.instance.lock", "logs/bot.log");
  assert.deepEqual(leftBehind(root), []);
});

test("새 폴더에 같은 것이 있어도 알린다(설치만 해도 생긴다)", () => {
  put("database/settings.db", "userdata/database/settings.db", "userdata/.env");
  assert.deepEqual(leftBehind(root), ["database"]);
});

test("실행 중에 쓰는 경로는 모두 userdata 안이고, 저장소에 담긴 것은 밖이다", () => {
  const { root: _root, userData, config: _config, data, dashboardDist, ...written } = PROJECT;
  assert.equal(path.relative(PROJECT.root, userData), "userdata");
  const outside = Object.entries(written).filter(([, dir]) => !dir.startsWith(userData + path.sep));
  assert.deepEqual(outside, []);
  for (const dir of [data, dashboardDist]) assert.ok(!dir.startsWith(userData + path.sep), dir);
});

test("데이터 폴더에 무엇을 만드는 진입 파일은 만들기 전에 확인한다", () => {
  const order = (file: string, check: string, writes: string) => {
    const text = fs.readFileSync(path.join(PROJECT.root, file), "utf8");
    const [checked, wrote] = [text.indexOf(check), text.indexOf(writes)];
    assert.ok(checked >= 0 && wrote >= 0 && checked < wrote, file);
  };
  order("src/app/env-bootstrap.ts", 'stopOnOldLayout("core"', "= setupEnv()");
  order("scripts/check-bot-stopped.ts", 'stopOnOldLayout("install"', "await acquireInstanceLock(");
  order("scripts/setup-config.ts", 'stopOnOldLayout("config"', "    setup();");
});
