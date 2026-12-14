// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/infra/process-registry.ts: 외부 프로세스 트리 종료
//
// yt-dlp가 ffmpeg를 외부 다운로더로 실행하면(손자 프로세스) 봇을 꺼도 ffmpeg가 살아남아
// 끝나지 않는 방송을 계속 받을 수 있다. killAll은 트리 전체를 내린다.
//
// 이 테스트는 실제로 손자 프로세스를 만들어 killAll이 "트리 전체"를 죽이는지 확인한다.
// Windows(taskkill /T)와 POSIX(detached + 프로세스 그룹 시그널)는 구현이 완전히 다르므로,
// CI가 ubuntu, windows 양쪽에서 이 파일을 돌려 두 경로를 모두 증명한다.

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";

const IS_WIN = process.platform === "win32";
const registry = await import("../../src/infra/process-registry.ts");
const { raiseSelf } = await import("../../src/infra/process-priority.ts");

/** pid가 아직 살아있는가. 시그널 0은 존재 확인만 한다(Windows에서도 동작). */
function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(cond: () => boolean, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (cond()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return cond();
}

// 테스트가 실패해도 매 테스트 뒤 띄운 트리와 등록을 정리한다. 자식이 남으면 출력 파이프가 이 테스트 프로세스를 붙잡아 파일이 끝나지 않고, 등록이 남으면 다음 테스트가 깨진다
const spawned: { child: ChildProcess; grandchild?: number }[] = [];
afterEach(() => {
  registry.killAll();
  for (const { child, grandchild } of spawned.splice(0)) {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      if (IS_WIN) spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore" });
      else killQuietly(-child.pid);
    }
    if (grandchild && alive(grandchild)) killQuietly(grandchild);
  }
});

function killQuietly(pid: number) {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // 그사이 이미 끝났다
  }
}

/**
 * 자식(node) 하나를 실행하고, 그 자식이 손자(node) 하나를 실행하게 한다.
 * 손자 pid를 stdout으로 받아 두 세대가 모두 정리되는지 확인할 수 있게 한다.
 */
function spawnChildWithGrandchild() {
  // 손자는 아무 일도 안 하고 그냥 오래 살아있는다. 무한 다운로드 중인 ffmpeg의 대역.
  const script = `
    const { spawn } = require("node:child_process");
    const g = spawn(process.execPath, ["-e", "setInterval(()=>{}, 1e9)"], { stdio: "ignore" });
    process.stdout.write(String(g.pid) + "\\n");
    setInterval(() => {}, 1e9);
  `;
  const child = spawn(process.execPath, ["-e", script], {
    stdio: ["ignore", "pipe", "ignore"],
    // POSIX는 자체 프로세스 그룹이 있어야 그룹킬로 손자까지 잡을 수 있다(운영 코드 src/sources/ytdlp-spawn.ts와 같은 조건).
    detached: !IS_WIN,
  });
  const tree: (typeof spawned)[number] = { child };
  spawned.push(tree);

  // 부하가 걸리면 node 두 개를 띄우는 데만 몇 초 걸린다
  const grandchildPid = new Promise<number>((resolve, reject) => {
    let buf = "";
    child.stdout.on("data", (d) => {
      buf += d.toString();
      const nl = buf.indexOf("\n");
      if (nl >= 0) resolve((tree.grandchild = Number(buf.slice(0, nl).trim())));
    });
    child.once("error", reject);
    setTimeout(() => reject(new Error("손자 pid를 받지 못함")), 30_000).unref();
  });

  return { child, grandchildPid };
}

test("killAll: 자식과 손자 프로세스를 모두 종료한다", async () => {
  const { child, grandchildPid } = spawnChildWithGrandchild();
  const gpid = await grandchildPid;
  const pid = child.pid;
  assert.ok(pid, "자식이 떠야 함");

  assert.ok(alive(pid), "자식이 살아있어야 함");
  assert.ok(alive(gpid), "손자가 살아있어야 함");

  const release = registry.register(child, "test:child", { group: !IS_WIN });
  assert.equal(registry.size(), 1);

  const killed = registry.killAll();
  assert.deepEqual(killed, [{ label: "test:child", pid }], "1개 프로세스에 대해 kill을 시도해야 함");
  assert.equal(registry.size(), 0, "killAll 후 레지스트리는 비어야 함");

  assert.ok(await waitFor(() => !alive(pid)), "자식이 종료되어야 함");
  assert.ok(await waitFor(() => !alive(gpid)), "손자(ffmpeg 대역)도 함께 종료되어야 함. 이게 핵심");

  release();
});

test("killAll: 여러 트리를 한 번에 내린다(이미 끝난 것은 빼고)", async () => {
  const trees = Array.from({ length: 3 }, () => spawnChildWithGrandchild());
  const grandchildren = await Promise.all(trees.map((t) => t.grandchildPid));
  const done = spawn(process.execPath, ["-e", "process.exit(0)"], { stdio: "ignore" });
  const releases = [...trees.map(({ child }, i) => registry.register(child, `test:tree${i}`, { group: !IS_WIN })), registry.register(done, "test:done")];
  await new Promise((resolve) => done.once("exit", resolve));

  const killed = registry.killAll();
  assert.deepEqual(
    killed.map(({ label }) => label),
    ["test:tree0", "test:tree1", "test:tree2"],
  );
  for (const { child } of trees) assert.ok(await waitFor(() => !alive(child.pid as number)), "자식이 종료되어야 함");
  for (const pid of grandchildren) assert.ok(await waitFor(() => !alive(pid)), "손자도 함께 종료되어야 함");
  for (const release of releases) release();
});

test("register: 유효하지 않은 pid는 추적하지 않는다 (pid 0 → -0 = 자기 그룹 자살 방지)", () => {
  assert.equal(registry.size(), 0);
  for (const pid of [undefined, null, 0, 1, -5, 1.5, "123", NaN]) {
    // 타입 밖의 값이 들어와도 막는지 본다
    const release = registry.register({ pid } as { pid?: number }, "bogus");
    assert.equal(typeof release, "function");
    assert.equal(registry.size(), 0, `pid=${String(pid)}는 등록되면 안 됨`);
  }
});

test("killTree: 이미 종료한 프로세스에는 시그널을 보내지 않는다 (PID 재사용 보호)", async () => {
  const child = spawn(process.execPath, ["-e", "process.exit(0)"], { stdio: "ignore" });
  const release = registry.register(child, "test:short");
  await new Promise((resolve) => child.once("exit", resolve));

  // exit 후에는 exitCode/signalCode가 채워지므로 kill 대상에서 빠져야 한다.
  // (안 그러면 OS가 그 번호를 재발급한 남의 프로세스를 죽이게 된다.)
  assert.equal(registry._internals._isAlive(child), false);
  assert.deepEqual(registry.killAll(), [], "종료된 프로세스는 kill을 시도하지 않아야 함");

  release();
});

test("killAll: 멱등. 비어 있으면 빈 목록을 반환하고 아무것도 하지 않는다", () => {
  assert.equal(registry.size(), 0);
  assert.deepEqual(registry.killAll(), []);
  assert.deepEqual(registry.killAll(), []);
});

test("register: 유닉스에서 봇 우선순위가 올라 있으면 띄운 자식을 올리기 전의 값으로 되돌린다", async () => {
  // 봇이 nice 10으로 떠서 우선순위를 -7로 올린 것으로 가정한다(테스트 프로세스의 우선순위는 건드리지 않는다)
  let now = 10;
  raiseSelf("linux", { getPriority: () => now, setPriority: (_pid: number, value?: number) => void (now = value ?? now) });
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 600000)"], { stdio: "ignore" });
  const release = registry.register(child, "test:priority");
  try {
    assert.equal(os.getPriority(child.pid), 10);
  } finally {
    raiseSelf(process.platform, { getPriority: () => 0, setPriority: () => {} });
    child.kill("SIGKILL");
    await new Promise((resolve) => child.once("exit", resolve));
    release();
  }
});
