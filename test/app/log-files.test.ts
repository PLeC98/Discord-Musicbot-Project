// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/app/log-files.ts: 로그 파일과 감사 기록을 운영 설정값에 맞춘다. 설정을 읽기 전에는 지우지 않고, 저장을 끄고 켜는 것과 보관 기간이 바로 적용된다

import { test, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import config from "../../src/config/index.ts";
import logger from "../../src/infra/log/logger.ts";
import logSink from "../../src/infra/log/sink.ts";
import * as audit from "../../src/infra/log/audit.ts";
import { backupPath } from "../../src/infra/log/file.ts";
import { openLogFiles, type LogFiles } from "../../src/app/log-files.ts";
import { testText } from "../helpers/log-text.ts";

const DAY_MS = 24 * 60 * 60_000;
const before = { ...config.logging };
let dir = "";
let opened: LogFiles | null = null;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "log-files-"));
  Object.assign(config.logging, before, { file: path.join(dir, "bot.log") });
});
afterEach(() => {
  opened?.close();
  opened = null;
  audit.stopAudit();
  logSink.destinations.length = 0;
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});
after(() => Object.assign(config.logging, before));

const open = () => (opened = openLogFiles());
const logs = () => fs.readdirSync(dir).filter((name) => name.endsWith(".log"));
const text = () => (fs.existsSync(config.logging.file) ? fs.readFileSync(config.logging.file, "utf8") : "");
const allText = () =>
  logs()
    .map((name) => fs.readFileSync(path.join(dir, name), "utf8"))
    .join("");
/** days일 전에 떼어 낸 로그 파일 */
function rotated(days: number, bytes = 10): string {
  const file = backupPath(config.logging.file, new Date(Date.now() - days * DAY_MS));
  fs.writeFileSync(file, "x".repeat(bytes));
  return path.basename(file);
}
/** days일 전의 감사 기록 */
function auditFile(days: number): string {
  const at = new Date(Date.now() - days * DAY_MS);
  const name = `audit-${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}.ndjson`;
  fs.mkdirSync(path.join(dir, "audit"), { recursive: true });
  fs.writeFileSync(path.join(dir, "audit", name), "{}\n");
  return name;
}

test("설정을 읽기 전에는 기본 보관 기간, 용량, 감사 일수를 넘긴 것도 지우지 않는다. 읽은 뒤에는 저장된 값으로 정리한다", () => {
  const [old, older] = [rotated(60), rotated(400)];
  const [kept, gone] = [auditFile(500), auditFile(900)];
  const files = open();
  assert.ok(logs().includes(old) && logs().includes(older));

  Object.assign(config.logging, { maxAgeDays: 90, auditDays: 730 });
  files.apply();
  assert.ok(logs().includes(old), "기본값 30일을 넘겼어도 저장된 90일 안이면 남는다");
  assert.ok(!logs().includes(older));
  assert.deepEqual(
    [kept, gone].map((name) => fs.existsSync(path.join(dir, "audit", name))),
    [true, false],
  );
});

test("설정을 읽기 전의 줄도 파일에 남고, 값을 바꿔 다시 열어도 같은 파일에 이어 쓴다", () => {
  logger.info(testText("파일을 열기 전"));
  const files = open();
  logger.info(testText("설정을 읽기 전"));
  files.apply();
  logger.info(testText("읽은 뒤"));
  Object.assign(config.logging, { maxBytes: 5 * 1024 * 1024 });
  files.apply();
  logger.info(testText("바꾼 뒤"));
  for (const line of ["파일을 열기 전", "설정을 읽기 전", "읽은 뒤", "바꾼 뒤"]) assert.equal(text().split(line).length, 2, `${line}: 한 번만`);
  assert.deepEqual(logs(), ["bot.log"]);
});

test("저장을 끄면 그 뒤의 줄은 남기지 않고 이미 쓴 파일은 보관 기간 동안 둔다. 다시 켜도 꺼 둔 동안의 줄은 쓰지 않는다", () => {
  const files = open();
  files.apply();
  logger.info(testText("끄기 전"));
  config.logging.fileEnabled = false;
  files.apply();
  logger.info(testText("꺼 둔 동안"));
  assert.match(allText(), /끄기 전/);
  assert.match(allText(), /로그 파일 저장을 멈춤/, "파일만 봐도 왜 끊겼는지 알 수 있다");
  assert.ok(!allText().includes("꺼 둔 동안"));
  assert.ok(!fs.existsSync(config.logging.file), "쓰던 파일은 이름에 시각을 붙여 보관 기간을 따른다");

  config.logging.fileEnabled = true;
  files.apply();
  logger.info(testText("다시 켠 뒤"));
  assert.match(text(), /다시 켠 뒤/);
  assert.ok(!allText().includes("꺼 둔 동안"));
});

test("용량 상한을 줄이면 바로 오래된 파일부터 지운다", () => {
  const [old, recent] = [rotated(3, 900_000), rotated(1, 900_000)];
  const files = open();
  files.apply();
  assert.equal(logs().length, 3);
  config.logging.totalBytes = 1024 * 1024;
  files.apply();
  assert.deepEqual([logs().includes(old), logs().includes(recent)], [false, true]);
});

test("로그 파일 저장을 꺼도 감사 기록은 남긴다", () => {
  config.logging.fileEnabled = false;
  open().apply();
  audit.record({ actor: { id: "1", name: null }, ip: null, via: "dashboard", action: "GET /", result: "200" });
  assert.equal(fs.readdirSync(path.join(dir, "audit")).length, 1);
});
