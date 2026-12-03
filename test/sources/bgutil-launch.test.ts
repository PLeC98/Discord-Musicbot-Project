// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/sources/bgutil/launch.ts: POToken 서버의 node 인자가 전역 navigator 를 끈다(있으면 bgutil 이 jsdom 의 navigator 를 넣지 않아 거절되는 토큰이 나온다)

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { serverArgs } from "../../src/sources/bgutil/launch.ts";

test("서버 인자의 node 플래그로 띄운 프로세스에는 전역 navigator 가 없다", () => {
  const args = serverArgs(1234);
  const flags = args.slice(0, args.indexOf("--import"));
  const seen = execFileSync(process.execPath, [...flags, "-e", "process.stdout.write(String(Reflect.has(globalThis, 'navigator')))"], { encoding: "utf8" });
  assert.equal(seen, "false");
});
