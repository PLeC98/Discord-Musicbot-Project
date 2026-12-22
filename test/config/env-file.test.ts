// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/config/env-file.ts(진입 파일이 호출한다): .env의 값을 process.env에 올리고, 이미 있는 값과 실행기만 넘기는 이름은 건드리지 않는다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEnv } from "../../src/config/env-file.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "env-file-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

// 진입 파일이 부트스트랩을 맨 먼저 import하는지는 test/architecture가 본다
test("읽기: 파일의 값을 process.env에 올리되 이미 있는 값(셸)은 덮지 않는다. 없으면 false", () => {
  const target = path.join(dir, "load.env");
  fs.writeFileSync(target, "B96_FROM_FILE=file\nB96_FROM_SHELL=file\n");
  process.env.B96_FROM_SHELL = "shell";
  try {
    assert.equal(loadEnv(target), true);
    assert.equal(process.env.B96_FROM_FILE, "file");
    assert.equal(process.env.B96_FROM_SHELL, "shell");
    assert.equal(loadEnv(path.join(dir, "missing.env")), false);
  } finally {
    delete process.env.B96_FROM_FILE;
    delete process.env.B96_FROM_SHELL;
  }
});

test("읽기: 실행기만 넘기는 이름(LAUNCHER_ONLY)은 .env에 있어도 올리지 않고, 실행기가 넘긴 값은 그대로 둔다", () => {
  const target = path.join(dir, "launcher.env");
  fs.writeFileSync(target, "DASHBOARD_DEV_ORIGIN=true\n");
  const before = process.env.DASHBOARD_DEV_ORIGIN;
  try {
    delete process.env.DASHBOARD_DEV_ORIGIN;
    loadEnv(target);
    assert.equal(process.env.DASHBOARD_DEV_ORIGIN, undefined, ".env의 값");
    process.env.DASHBOARD_DEV_ORIGIN = "true";
    loadEnv(target);
    assert.equal(process.env.DASHBOARD_DEV_ORIGIN, "true", "실행기(scripts/dev)가 넘긴 값");
  } finally {
    if (before === undefined) delete process.env.DASHBOARD_DEV_ORIGIN;
    else process.env.DASHBOARD_DEV_ORIGIN = before;
  }
});
