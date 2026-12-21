// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/media/ffmpeg/job.ts: 긴 작업의 제한 시간이 setTimeout의 32비트 한계를 넘어도 곧바로 끊지 않는다(4시간 영상의 로그인 배경 제한 시간이 약 51일이다).
// 리눅스에서는 작업 ffmpeg에 glibc 아레나를 하나로 제한하는 환경 변수를 넘긴다

import { test } from "node:test";
import assert from "node:assert/strict";
import { runFfmpeg, jobEnv, MAX_TIMER_MS } from "../../src/media/ffmpeg/job.ts";
import { withFfmpeg } from "../helpers/login-background-ffmpeg.ts";

test("상한이 32비트를 넘으면 한계로 깎아 건다: 경고 없이 끝까지 돈다", withFfmpeg, async () => {
  const warnings: string[] = [];
  const onWarning = (warning: Error) => warnings.push(warning.name);
  process.on("warning", onWarning);
  try {
    const run = await runFfmpeg(["-f", "lavfi", "-i", "anullsrc=d=0.5", "-f", "null", "-"], { timeoutMs: MAX_TIMER_MS * 2 });
    assert.deepEqual([run.code, run.timedOut], [0, false], run.stderr);
    await new Promise((done) => setImmediate(done));
    assert.ok(!warnings.includes("TimeoutOverflowWarning"), warnings.join(", "));
  } finally {
    process.off("warning", onWarning);
  }
});

test("리눅스에서는 작업 ffmpeg에 MALLOC_ARENA_MAX=1을 넘긴다. 운영자가 준 값이 있으면 그 값을 쓰고, 다른 플랫폼에는 환경 변수를 그대로 넘긴다", () => {
  const env = { PATH: "/usr/bin", HOME: "/home/bot" };
  assert.deepEqual(jobEnv("linux", env), { MALLOC_ARENA_MAX: "1", PATH: "/usr/bin", HOME: "/home/bot" });
  assert.equal(jobEnv("linux", { ...env, MALLOC_ARENA_MAX: "4" }).MALLOC_ARENA_MAX, "4", "운영자가 준 값");
  assert.equal(jobEnv("win32", env), env, "Windows");
  assert.equal(jobEnv("darwin", env), env, "macOS");
});
