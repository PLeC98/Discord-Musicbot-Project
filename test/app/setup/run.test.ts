// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/app/setup/run.ts, report.ts: 첫 설정의 진행. 브라우저를 고르면 설정 서버를 열고, 끝나면 저장하고, 화면이 마지막 상태를 받아 간 뒤 서버를 닫는다. 취소하면 저장하지 않고 서버도 닫는다

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { runSetup } from "../../../src/app/setup/run.ts";
import type { Settled } from "../../../src/app/setup/draft.ts";
import type { FoundApp } from "../../../src/dashboard/connection-checks.ts";
import type { SetupView } from "../../../src/dashboard/contract/setup.ts";
import logSink from "../../../src/infra/log/sink.ts";
import type { TunnelIo } from "../../../src/app/setup/tunnel.ts";
import { fakeSetupIo, NONE } from "../../helpers/setup.ts";

const ENTER = "\r";
const ALL_KNOWN = { secret: { value: "a-secret", fixed: false }, address: { url: "http://localhost:33333", port: 33333, kind: "local" as const }, basics: true };

const call = async (url: string, at: string, body?: unknown) => {
  const { origin, hash } = new URL(url);
  const res = await fetch(`${origin}/api/setup${at}`, { method: body ? "POST" : "GET", headers: { "X-Setup-Code": hash.slice(1), "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return (await res.json()) as SetupView;
};

test("화면을 준비하지 못했으면 터미널에서 이어 묻고 저장한다", async () => {
  const { io, printed, clean } = fakeSetupIo(["a.token\r", ENTER, ENTER]);
  const saved: Settled[] = [];
  fs.mkdirSync(io.tunnel.dir);
  const done = await runSetup({ why: "token", known: { ...NONE, ...ALL_KNOWN }, starts: true, screen: async () => false, save: (settled) => void saved.push(settled) }, io);
  assert.equal(saved[0]?.token, "a.token");
  assert.equal(done?.settled, saved[0]);
  assert.match(printed(), /이 터미널에서 계속합니다/);
  assert.ok(!fs.existsSync(io.tunnel.dir), "강제로 꺼져 남은 터널 프로그램을 치운다");
  assert.match(printed(), /봇을 시작합니다/);
  await done?.report.done();
  clean();
});

test("브라우저를 고르면 화면에서 정한 값을 저장하고, 켜지는 과정을 알린 뒤 화면이 받아 가면 서버를 닫는다", async () => {
  let work: Promise<unknown> = Promise.resolve();
  const { io, opened, printed, clean } = fakeSetupIo([ENTER], (url) => {
    work = (async () => {
      await call(url, "/token", { token: "a.token" });
      await call(url, "/start", { language: "ko" });
    })();
  });
  const done = await runSetup({ why: "token", known: { ...NONE, ...ALL_KNOWN }, starts: true, screen: async () => true, save: () => undefined }, io);
  await work;
  assert.equal(done?.settled.token, "a.token");
  assert.ok(printed().includes(opened[0]!), "저절로 열리지 않을 때 쓰게 주소를 찍는다");
  done!.report.phase("tools");
  assert.equal((await call(opened[0]!, "/")).progress?.phase, "tools");
  const closed = done!.report.done();
  assert.equal((await call(opened[0]!, "/")).progress?.done, true);
  await closed;
  await assert.rejects(call(opened[0]!, "/"));
  clean();
});

test("저장한 뒤 앱의 사용자 설치를 끈다. 디스코드가 거절해도 설정은 끝난다", async () => {
  for (const refuses of [false, true]) {
    const { io, clean } = fakeSetupIo(["a.token\r", ENTER, ENTER]);
    const order: string[] = [];
    const token = io.checks.token;
    io.checks.token = async (value, appId) => {
      const out = await token(value, appId);
      return "raw" in out ? { ...out, raw: { id: "a", integration_types_config: { 0: {}, 1: {} } } as FoundApp["raw"] } : out;
    };
    io.checks.intents = (value) => io.checks.token(value, null);
    io.rest = (value) => ({
      get: () => assert.fail("앞서 읽은 앱 설정을 쓴다"),
      patch: async (_route, { body }) => {
        order.push(value);
        if (refuses) throw Object.assign(new Error("거절"), { status: 403 });
        return body;
      },
    });
    const done = await runSetup({ why: "token", known: { ...NONE, ...ALL_KNOWN }, starts: true, screen: async () => false, save: () => void order.push("저장") }, io);
    assert.deepEqual(order, ["저장", "a.token"]);
    assert.ok(done);
    clean();
  }
});

test("저장하지 못하면 화면에도 알리고 예외를 던진다", async () => {
  let last: SetupView | null = null;
  let watch: Promise<unknown> = Promise.resolve();
  const { io, printed, clean } = fakeSetupIo([ENTER], (url) => {
    watch = (async () => {
      await call(url, "/token", { token: "a.token" });
      last = await call(url, "/start", {});
      while (last.progress?.failed === null) last = await call(url, "/");
    })();
  });
  const save = () => {
    throw new Error("쓰기 실패");
  };
  await assert.rejects(runSetup({ why: "token", known: { ...NONE, ...ALL_KNOWN }, starts: true, screen: async () => true, save }, io), /쓰기 실패/);
  await watch;
  assert.deepEqual((last as SetupView | null)?.progress, { phase: "save", done: false, failed: "" });
  assert.match(printed(), /저장하지 못했습니다/);
  clean();
});

test("기다리는 동안 Ctrl+C를 누르면 저장하지 않고 서버를 닫는다. 묻는 동안 로그 줄은 터미널에 찍지 않는다", async () => {
  let held = false;
  const { io, stdin, opened, printed, clean } = fakeSetupIo([ENTER], () => {
    held = logSink.held !== null;
    setTimeout(() => stdin.write("\u0003"), 50);
  });
  const done = await runSetup({ why: "token", known: { ...NONE, ...ALL_KNOWN }, starts: true, screen: async () => true, save: () => assert.fail("저장하지 않는다") }, io);
  assert.equal(done, null);
  assert.deepEqual([held, logSink.held], [true, null]);
  assert.match(printed(), /취소했습니다/);
  await assert.rejects(call(opened[0]!, "/"));
  clean();
});

/** 열리자마자 이름이 정해지는 터널. program: 프로그램이 할 일 */
const tunnelOf = (dist: string, program: string): TunnelIo => ({
  dir: path.join(dist, "program"),
  openMs: 10_000,
  namedGapMs: 1,
  available: () => true,
  isNamed: async () => true,
  fetch: async (to) => {
    fs.mkdirSync(to, { recursive: true });
    return { file: "", signer: "Cloudflare, Inc." };
  },
  run: () => spawn(process.execPath, ["-e", `process.stderr.write("https://one-two.trycloudflare.com\\nRegistered tunnel connection\\n");${program}`], { stdio: ["ignore", "ignore", "pipe"] }),
});

test("다른 기기를 고르면 터널의 주소와 QR 코드를 출력한다. 터널이 끊기면 알리고 어디에서 설정할지 다시 묻는다", async () => {
  const { io, printed, clean } = fakeSetupIo(["2\r", "3\r", "a.token\r", ENTER, ENTER]);
  io.tunnel = tunnelOf(io.dist, "setTimeout(() => {}, 300)");
  const done = await runSetup({ why: "token", known: { ...NONE, ...ALL_KNOWN }, starts: true, screen: async () => true, save: () => undefined }, io);
  assert.equal(done?.settled.token, "a.token");
  assert.match(printed(), /https:\/\/one-two\.trycloudflare\.com\/#[\w-]{43}\s/);
  assert.match(printed(), /공유하지 마세요/);
  assert.match(printed(), /█▀▀▀▀▀█|█ ▄▄▄▄▄ █/, "QR 코드도 출력한다");
  assert.match(printed(), /터널 연결이 끊어졌습니다/);
  assert.ok(!fs.existsSync(io.tunnel.dir));
  clean();
});

test("터널을 열지 못하면 까닭을 알리고 다시 묻는다. 기다리는 중에 Ctrl+C를 누르면 터널도 닫는다", async () => {
  const failing = fakeSetupIo(["2\r", "3\r", "a.token\r", ENTER, ENTER]);
  failing.io.tunnel = {
    ...tunnelOf(failing.io.dist, ""),
    fetch: async () => {
      throw new Error("받지 못함");
    },
  };
  const job = { why: "token" as const, known: { ...NONE, ...ALL_KNOWN }, starts: true, screen: async () => true, save: () => undefined };
  assert.equal((await runSetup(job, failing.io))?.settled.token, "a.token");
  assert.match(failing.printed(), /터널을 열지 못했습니다: 받지 못함/);
  failing.clean();

  const { io, stdin, printed, clean } = fakeSetupIo(["2\r"]);
  io.tunnel = tunnelOf(io.dist, "setInterval(() => {}, 1000)");
  const waiting = setInterval(() => printed().includes("공유하지") && stdin.write("\u0003"), 50);
  assert.equal(await runSetup(job, io), null);
  clearInterval(waiting);
  assert.ok(!fs.existsSync(io.tunnel.dir));
  clean();
});
