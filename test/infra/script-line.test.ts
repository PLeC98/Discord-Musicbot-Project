// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/infra/script-line.ts: 터미널 스크립트의 한 줄(봇 로그와 같은 형식). 글이나 로그 문구 디스크립터를 받고, 봇이 옮겨 적을 때 앞머리를 뗀다

import { test } from "node:test";
import assert from "node:assert/strict";
import { scriptLine, stripScriptPrefix } from "../../src/infra/script-line.ts";
import { L } from "../../src/infra/log/text.ts";
import { renderLogText } from "../../src/infra/log/log-text.ts";
import { useTestLogLanguage } from "../../src/infra/log/language.ts";
import { testText } from "../helpers/log-text.ts";

/** console.log, console.error로 나간 줄을 모은다 */
function printed(run: () => void): { out: string[]; err: string[] } {
  const seen = { out: [] as string[], err: [] as string[] };
  const { log, error } = console;
  console.log = (line: string) => void seen.out.push(line);
  console.error = (line: string) => void seen.err.push(line);
  try {
    run();
  } finally {
    Object.assign(console, { log, error });
  }
  return seen;
}

// 테스트용 고정 시각과 그 시각의 줄 앞머리(로컬 시간대)
const AT = () => new Date(2026, 11, 3, 4, 29, 1).getTime();
const STAMP = "2026-12-03 04:29:01";

test("앞머리는 시각, 레벨, 분류. info는 표준 출력, warn과 error는 표준 오류", () => {
  const say = scriptLine("ffmpeg", AT);
  const seen = printed(() => {
    say("info", testText("하나"));
    say("warn", testText("둘"));
    say("error", testText("셋"));
  });
  assert.deepEqual(seen, { out: [`${STAMP} INFO  [ffmpeg] 하나`], err: [`${STAMP} WARN  [ffmpeg] 둘`, `${STAMP} ERROR [ffmpeg] 셋`] });
});

test("로그 문구 디스크립터는 로그 언어로 변환해 찍고, 봇은 앞머리만 떼어 옮겨 적는다", () => {
  const text = L.config.tunablesApplyFailed({ error: "디스크가 가득 찼습니다" });
  const seen = printed(() => scriptLine("setup", AT)("warn", text));
  assert.deepEqual(seen.err, [`${STAMP} WARN  [setup] ${renderLogText(text)}`]);
  assert.equal(stripScriptPrefix(seen.err[0]), renderLogText(text));
});

test("로그 테스트 언어에서는 글만 바뀌고 앞머리는 그대로다", () => {
  useTestLogLanguage(true);
  try {
    const seen = printed(() => scriptLine("install", AT)("error", L.install.lockHeld({ holder: L.core.lockHolder({ task: "bot", pid: 1234, host: null }), bot: true })));
    assert.equal(seen.err.length, 1);
    assert.ok(seen.err[0].startsWith(`${STAMP} ERROR [install] `), seen.err[0]);
    assert.doesNotMatch(seen.err[0], /[가-힣]/);
    assert.match(seen.err[0], /PID 1234/);
  } finally {
    useTestLogLanguage(false);
  }
});

test("봇은 시각이 없는 기존 줄에서도 앞머리를 뗀다", () => {
  assert.equal(stripScriptPrefix("INFO  [ffmpeg] 하나"), "하나");
  assert.equal(stripScriptPrefix(`${STAMP} INFO  [ffmpeg] 하나`), "하나");
});
