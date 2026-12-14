// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/infra/tool-run.ts: 외부 도구를 실행해 결과를 반환하고, 시간 상한을 넘으면 손자 프로세스까지 트리 전체를 강제 종료하고 실패한다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runTool } from "../../src/infra/tool-run.ts";
import { raiseSelf } from "../../src/infra/process-priority.ts";

// 봇은 기동 시 우선순위를 올려 Windows에서는 자식 프로세스의 우선순위를 낮추지 않는다. 테스트 프로세스는 올리지 않아 자식이 보통보다 낮게 뜨고,
// CPU가 꽉 차면 그 자식이 수십 초씩 밀린다. 봇처럼 올린 것으로 처리한다(실제 우선순위는 바꾸지 않는다)
raiseSelf(process.platform, { getPriority: () => os.constants.priority.PRIORITY_ABOVE_NORMAL, setPriority: () => {} });

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tool-run-"));
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
const node = (code: string) => [process.execPath, ["-e", code]] as const;
const base = { env: process.env, label: "테스트 도구", timeoutMs: 30_000 };

test("종료 코드 0이면 모은 표준 출력을 반환하고 넘긴 환경만 본다", async () => {
  // 테스트 프로세스에는 있지만 넘기는 환경에서 뺀 변수는 도구에 없다
  process.env.TOOL_RUN_PARENT_ONLY = "p";
  const { TOOL_RUN_PARENT_ONLY: _dropped, ...env } = process.env;
  const [file, args] = node("process.stdout.write(process.env.ONLY_HERE + ':' + ('TOOL_RUN_PARENT_ONLY' in process.env))");
  const out = await runTool(file, [...args], { ...base, env: { ...env, ONLY_HERE: "1" }, capture: true });
  delete process.env.TOOL_RUN_PARENT_ONLY;
  assert.equal(out, "1:false");
});

test("종료 코드가 0이 아니면 이름, 코드, stderr 끝부분을 담아 거부된다", async () => {
  const [file, args] = node("process.stderr.write('npm ERR! 무엇이 틀림'); process.exit(3)");
  await assert.rejects(runTool(file, [...args], { ...base, capture: true }), (error: Error) => error.message.includes("테스트 도구") && error.message.includes("3") && error.message.includes("무엇이 틀림"));
});

test("실행하지 못하면 거부된다", async () => {
  await assert.rejects(runTool(path.join(dir, "no-such-tool"), [], { ...base, capture: true }), /테스트 도구 실행 실패/);
});

test("시간 상한을 넘기면 강제 종료하고 거부된다", async () => {
  const [file, args] = node("setTimeout(() => {}, 60_000)");
  const started = Date.now();
  await assert.rejects(runTool(file, [...args], { ...base, timeoutMs: 3000, capture: true }), /시간 상한\(3초\)을 넘겨 강제 종료함/);
  assert.ok(Date.now() - started < 20_000, `${Date.now() - started}ms`);
});

/** pid가 아직 살아 있는가. 시그널 0은 존재 확인만 한다 */
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("강제 종료는 손자 프로세스까지 종료한다", async () => {
  const ready = path.join(dir, "grandchild-ready");
  // 손자는 자기 pid를 ready에 적고 30초 뒤 스스로 종료한다(테스트가 실패해도 남지 않는다).
  // 도구는 ready를 본 뒤에야 출력을 쏟아 끊기게 한다. 끊는 순간에 손자가 뜨는 중이면 taskkill /T가 놓치고, 부하가 걸리면 띄우는 데만 몇 초 걸린다.
  // 시간 상한은 도구를 띄운 시점부터 재서 이 순서를 지킬 수 없다. 두 경로는 같은 종료 함수를 쓴다
  const grandchild = `require("fs").writeFileSync(process.env.GRANDCHILD_READY, String(process.pid)); setTimeout(() => {}, 30_000)`;
  const tool = `const fs = require("fs");
    require("child_process").spawn(process.execPath, ["-e", process.env.GRANDCHILD_CODE], { stdio: "inherit" });
    const chunk = "x".repeat(1 << 20);
    const flood = () => { while (process.stdout.write(chunk)); process.stdout.once("drain", flood); };
    const up = () => fs.existsSync(process.env.GRANDCHILD_READY) && Number(fs.readFileSync(process.env.GRANDCHILD_READY, "utf8")) > 1;
    (function wait() { if (up()) flood(); else setTimeout(wait, 20); })();`;
  const [file, args] = node(tool);
  const env = { ...process.env, GRANDCHILD_CODE: grandchild, GRANDCHILD_READY: ready };
  await assert.rejects(runTool(file, [...args], { ...base, env, timeoutMs: 60_000, capture: true }), /출력이 상한\(16MB\)을 넘어 강제 종료함/);
  const pid = Number(fs.readFileSync(ready, "utf8"));
  try {
    const deadline = Date.now() + 15_000;
    while (alive(pid) && Date.now() < deadline) await new Promise((done) => setTimeout(done, 50));
    assert.equal(alive(pid), false, "손자도 끝났다");
  } finally {
    if (alive(pid)) process.kill(pid);
  }
});

// 도구는 끝났는데 손자가 출력 파이프를 물고 30초 남는 경우. 그보다 한참 먼저 돌아오면 된다(부하에서는 띄우는 데만 몇 초 걸린다)
const holdPipe = `require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "inherit", detached: true }).unref(); process.stdout.write("done")`;

test("도구가 끝난 뒤 손자 프로세스가 출력 파이프를 물고 있어도 상한(3초)이 지나면 결과를 반환한다", async () => {
  const [file, args] = node(holdPipe);
  const started = Date.now();
  assert.equal(await runTool(file, [...args], { ...base, capture: true }), "done");
  assert.ok(Date.now() - started < 20_000, `${Date.now() - started}ms`);
});

test("capture로 모으는 stdout이 상한(16MB)을 넘으면 도구를 강제 종료하고 거부된다", async () => {
  const [file, args] = node(`const chunk = "x".repeat(1 << 20); (function write() { while (process.stdout.write(chunk)); process.stdout.once("drain", write); })()`);
  await assert.rejects(runTool(file, [...args], { ...base, capture: true }), /출력이 상한\(16MB\)을 넘어 강제 종료함/);
});
