// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/index.ts, precompressed.ts: 화면(빌드한 dashboard/dist)을 내주는 법. 빌드가 있는지는 요청 때 본다.
// 봇을 켠 뒤에 화면을 빌드해도 다시 시작하지 않고 보인다.

import fs from "node:fs";
import http from "node:http";
import zlib from "node:zlib";
import os from "node:os";
import path from "node:path";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { NextFunction, Request, Response } from "express";
import { fake, fakeBot } from "../helpers/fake.ts";
import { baseUrl, listenForFetch } from "../helpers/listen.ts";

const { openTempStore } = await import("../helpers/temp-store.ts");
const store = openTempStore("client-serving-");
after(() => store.close());

const { createApp } = await import("../../src/dashboard/index.ts");
const { createPlayerStream } = await import("../../src/dashboard/player-stream.ts");

const dist = fs.mkdtempSync(path.join(os.tmpdir(), "musicbot-dist-"));
after(() => fs.rmSync(dist, { recursive: true, force: true, maxRetries: 5 }));

const noSession = (req: Request, _res: Response, next: NextFunction) => {
  req.session = fake<Request["session"]>({});
  next();
};

let server: Server;
let base: string;
before(async () => {
  const deployCommands = () => assert.fail("이 테스트는 명령을 등록하지 않는다");
  server = await listenForFetch(createApp(fakeBot({ client: { user: null } }), { stream: createPlayerStream(), deployCommands, sessionMiddleware: noSession, clientDist: dist }), "127.0.0.1");
  base = baseUrl(server);
});
after(() => server.close());

const get = async (urlPath: string) => {
  const res = await fetch(base + urlPath, { signal: AbortSignal.timeout(3000) });
  return { status: res.status, body: await res.text() };
};

test("빌드가 없으면 빌드하라고 알리고, 켜 둔 채 빌드하면 다시 시작하지 않고 화면을 내준다", async () => {
  const before = await get("/");
  assert.match(before.body, /pnpm run build:dashboard/);

  fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>화면</title>");
  fs.mkdirSync(path.join(dist, "assets"), { recursive: true });
  fs.writeFileSync(path.join(dist, "assets", "app.js"), "console.log(1)");

  assert.match((await get("/")).body, /<title>화면<\/title>/);
  assert.match((await get("/servers/123")).body, /<title>화면<\/title>/, "화면 안의 주소도 같은 화면");
  assert.equal((await get("/assets/app.js")).body, "console.log(1)");
  assert.equal((await get("/api/없는-경로")).status, 404, "API는 화면으로 넘기지 않는다");
});

test("/api, /auth 요청은 빌드 폴더의 파일을 찾지 않는다", async () => {
  for (const top of ["api", "auth"]) {
    fs.mkdirSync(path.join(dist, top), { recursive: true });
    fs.writeFileSync(path.join(dist, top, "file.txt"), "빌드 폴더의 파일");
    assert.equal((await get(`/${top}/file.txt`)).status, 404, top);
  }
});

// 이름에 내용 해시가 붙은 빌드 파일은 1년 동안 다시 확인하지 않고 쓰고, 이름이 고정된 화면(index.html)은 매번 확인한다(새 빌드의 새 이름을 받게)
test("빌드 파일(assets/)은 오래 캐시하고 화면 껍데기는 매번 확인한다", async () => {
  fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>화면</title>");
  fs.mkdirSync(path.join(dist, "assets"), { recursive: true });
  fs.writeFileSync(path.join(dist, "assets", "font-abc123.woff2"), "woff2");
  const cacheOf = async (urlPath: string) => (await fetch(base + urlPath, { signal: AbortSignal.timeout(3000) })).headers.get("cache-control");
  assert.equal(await cacheOf("/assets/font-abc123.woff2"), "public, max-age=31536000, immutable");
  assert.equal(await cacheOf("/"), "no-cache");
  assert.equal(await cacheOf("/servers/123"), "no-cache");
});

test("첫 설정 화면은 봇이 켜진 뒤에는 열리지 않는다", async () => {
  fs.writeFileSync(path.join(dist, "setup.html"), "<!doctype html><title>설정</title>");
  const res = await fetch(`${base}/setup.html`, { redirect: "manual", signal: AbortSignal.timeout(3000) });
  assert.deepEqual([res.status, res.headers.get("location")], [302, "/"]);
});

// 빌드할 때 만든 압축본(.br, .gz)이 있으면 받는 쪽이 받을 수 있는 것을 보낸다. 캐시 규칙은 원본과 같다
test("압축본: br을 받으면 .br, gzip만 받으면 .gz, 아무것도 안 받으면 원본. 폴더 밖으로는 나가지 않는다", async () => {
  const body = "const 화면 = 1;\n".repeat(200);
  fs.mkdirSync(path.join(dist, "assets"), { recursive: true });
  fs.writeFileSync(path.join(dist, "assets", "app-zip123.js"), body);
  fs.writeFileSync(path.join(dist, "assets", "app-zip123.js.br"), zlib.brotliCompressSync(body));
  fs.writeFileSync(path.join(dist, "assets", "app-zip123.js.gz"), zlib.gzipSync(body));
  const ask = async (encoding: string | null) => {
    // fetch는 압축을 자동으로 푼다. 오간 그대로 보려고 node:http로 요청한다
    return new Promise<{ status: number; headers: Record<string, unknown>; raw: Buffer }>((resolve, reject) => {
      const req = http.get(`${base}/assets/app-zip123.js`, { headers: encoding ? { "accept-encoding": encoding } : {} }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, raw: Buffer.concat(chunks) }));
      });
      req.on("error", reject);
    });
  };

  const br = await ask("gzip, deflate, br");
  assert.equal(br.headers["content-encoding"], "br");
  assert.match(String(br.headers["content-type"]), /javascript/);
  assert.equal(br.headers["vary"], "Accept-Encoding");
  assert.equal(br.headers["cache-control"], "public, max-age=31536000, immutable");
  assert.equal(zlib.brotliDecompressSync(br.raw).toString(), body);

  const gz = await ask("gzip");
  assert.equal(gz.headers["content-encoding"], "gzip");
  assert.equal(zlib.gunzipSync(gz.raw).toString(), body);

  assert.equal((await ask("br;q=0, gzip")).headers["content-encoding"], "gzip", "q=0은 받지 않는 것");
  const plain = await ask(null);
  assert.equal(plain.headers["content-encoding"], undefined);
  assert.equal(plain.raw.toString(), body);

  assert.notEqual((await get("/assets/..%2F..%2Fapp-zip123.js")).status, 500, "폴더 밖 주소에서 터지지 않는다");
});
