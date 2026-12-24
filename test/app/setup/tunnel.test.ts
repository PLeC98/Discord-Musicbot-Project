// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/app/setup/tunnel.ts: 터널의 이름이 정해지고 연결되고 DNS에 등록된 뒤에만 주소를 넘긴다. 못 열거나 닫으면 프로그램을 끝내고 받은 것을 지운다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openTunnel, type TunnelIo } from "../../../src/app/setup/tunnel.ts";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "tunnel-"));
after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }));
const HOST = "one-two-three-four.trycloudflare.com";
const NAMED = `2026-12-22T15:09:30Z INF |  https://${HOST}  |`;
const REGISTERED = "2026-12-22T15:09:30Z INF Registered tunnel connection connIndex=0";

let n = 0;
/** cloudflared 대신 줄을 찍고 기다리는 프로그램. named: 이름을 물을 때마다의 답 */
function fake(lines: string[], { exit = false, named = [true] as (boolean | null)[], openMs = 10_000 } = {}) {
  const dir = path.join(base, String(++n));
  const seen: { args: string[]; child: ChildProcess | null; asked: number } = { args: [], child: null, asked: 0 };
  const io: TunnelIo = {
    dir,
    openMs,
    namedGapMs: 1,
    available: () => true,
    isNamed: async () => named[Math.min(seen.asked++, named.length - 1)],
    fetch: async (to) => {
      fs.mkdirSync(to, { recursive: true });
      return { file: path.join(to, "cloudflared"), signer: "Cloudflare, Inc." };
    },
    run: (_file, args) => {
      seen.args = args;
      seen.child = spawn(process.execPath, ["-e", `process.stderr.write(${JSON.stringify(`${lines.join("\n")}\n`)});${exit ? "process.exitCode = 1" : "setInterval(() => {}, 1000)"}`], { stdio: ["ignore", "ignore", "pipe"] });
      return seen.child;
    },
  };
  return { io, seen, gone: () => !fs.existsSync(dir) && (seen.child === null || seen.child.exitCode !== null || seen.child.signalCode !== null) };
}
const never = () => new AbortController().signal;

test("연결되고 이름이 등록된 뒤에 주소를 넘기고, 닫으면 프로그램과 파일이 남지 않는다", async () => {
  const { io, seen, gone } = fake([NAMED, REGISTERED], { named: [false, false, true] });
  const told: string[] = [];
  const tunnel = await openTunnel(4321, { signal: never(), onVerified: (signer) => told.push(signer), onOpen: () => told.push("open") }, io);
  assert.equal(tunnel.host, HOST);
  assert.equal(seen.asked, 3);
  assert.deepEqual(told, ["Cloudflare, Inc.", "open"]);
  assert.ok(seen.args.includes("--no-autoupdate") && seen.args.includes("http://127.0.0.1:4321"));
  assert.equal(fs.readFileSync(seen.args[seen.args.indexOf("--config") + 1], "utf8"), "{}\n");
  await tunnel.close();
  await tunnel.lost;
  assert.ok(gone());
  await tunnel.close();
});

test("DNS 서버가 답하지 않는 망에서는 등록을 확인하지 않고 넘긴다", async () => {
  const { io, seen } = fake([NAMED, REGISTERED], { named: [false, null] });
  const tunnel = await openTunnel(1, { signal: never() }, io);
  assert.equal(seen.asked, 4);
  await tunnel.close();
});

test("프로그램이 끝나면 마지막 오류를 알린다. 오류 줄의 api 주소를 터널의 이름으로 읽지 않는다", async () => {
  const { io, gone } = fake(["2026-12-22T15:09:25Z INF Requesting new quick Tunnel", '2026-12-22T15:09:26Z ERR failed to request quick Tunnel: Post "https://api.trycloudflare.com/tunnel": 429', REGISTERED], { exit: true });
  await assert.rejects(openTunnel(1, { signal: never() }, io), /cloudflared 종료됨\(1\): failed to request quick Tunnel: .*429/);
  assert.ok(gone());
});

test("제한 시간 안에 연결되지 않거나 취소하면 프로그램을 끝낸다", async () => {
  const slow = fake([NAMED], { openMs: 1500 });
  await assert.rejects(openTunnel(1, { signal: never() }, slow.io), /1\.5초 안에 터널이 열리지 않음/);
  assert.ok(slow.gone());
  const stop = new AbortController();
  const waiting = fake([NAMED, REGISTERED], { named: [false] });
  await assert.rejects(openTunnel(1, { signal: stop.signal, onOpen: () => stop.abort() }, waiting.io), { name: "AbortError" });
  assert.ok(waiting.gone());
});
