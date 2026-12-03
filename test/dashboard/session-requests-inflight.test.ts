// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/session-requests.ts: 세션이 끝나면 그 세션으로 진행 중인 요청(스트림 외)을 멈춘다.
// 훔친 쿠키 쪽의 대기 중인 읽기와 조작, 스트리밍 다운로드, 한 번에 쓰고 끝낸 큰 응답, 받는 중인 업로드를 실제 express-session, 저장소, 소켓으로 보고,
// 세션은 다른 기기 로그아웃(저장소에서 삭제)과 원시 SQL 직접 삭제(알림 없는 종료)로 끊는다

import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import type { Socket } from "node:net";
import express from "express";
import session from "express-session";
import type { Server } from "node:http";
import { SqliteSessionStore } from "../../src/dashboard/session-store.ts";
import { noteDevice } from "../../src/dashboard/login-devices.ts";
import * as sessionRequests from "../../src/dashboard/session-requests.ts";
import { requireAuth } from "../../src/dashboard/middleware/require-auth.ts";
import { requireOwner } from "../../src/dashboard/middleware/require-owner.ts";
import { errorHandler } from "../../src/dashboard/middleware/error-handler.ts";
import * as secrets from "../../src/store/secrets.ts";
import { newSecretsKey } from "../../src/rules/secrets-key.ts";
import * as listen from "../helpers/listen.ts";
import { cookieJar } from "../helpers/cookie-jar.ts";
import config from "../../src/config/index.ts";
import { testText } from "../helpers/log-text.ts";
import { uploadsRouter } from "../../src/dashboard/routes/uploads.ts";
import * as uploads from "../../src/dashboard/uploads.ts";
import * as archiveUploads from "../../src/dashboard/archive-uploads.ts";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0 Safari/537.36";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "musicbot-session-inflight-"));
let store: SqliteSessionStore;
let server: Server;
let base: string;
const file = path.join(dir, "big.bin");

// 열어 줄 때까지 대기하는 게이트다. 핸들러가 진입하면 entered가 풀린다
let gate: { entered: Promise<void>; enter: () => void; open: () => void; opened: Promise<void> };
function newGate() {
  let enter: () => void = () => {};
  let open: () => void = () => {};
  const entered = new Promise<void>((done) => (enter = done));
  const opened = new Promise<void>((done) => (open = done));
  gate = { entered, enter, open, opened };
}
// 조작이 실제로 실행된 횟수와 서버 쪽 소켓이다
let effects = 0;
let lastSocket: Socket | null = null;
let lastRes: express.Response | null = null;

before(async () => {
  secrets._useKey(newSecretsKey());
  archiveUploads._useDir(path.join(dir, "uploads"));
  store = new SqliteSessionStore({ dbPath: path.join(dir, "sessions.db") });
  fs.writeFileSync(file, Buffer.alloc(16 * 1024 * 1024, 1));
  const app = express();
  app.use(sessionRequests.noteSocket);
  app.use(session({ secret: "test-secret", resave: false, saveUninitialized: false, rolling: true, store, cookie: { maxAge: 7 * 24 * 60 * 60_000 } }));
  app.use(noteDevice);
  // x-change 헤더: 이 요청이 세션 내용을 바꾼다(요청이 끝날 때 express-session이 세션을 저장하려 한다)
  app.use((req, _res, next) => {
    if (req.get("x-change") && req.session?.user) req.session.csrfToken = String(req.get("x-change"));
    next();
  });
  app.use(sessionRequests.bind);
  app.post("/login", (req, res) => {
    req.session.user = { id: String(req.query.u), username: String(req.query.u), globalName: String(req.query.u), avatar: null };
    req.session.loginAt = Date.now();
    req.session.save(() => res.status(204).end());
  });
  // 대기 중인 읽기: 풀리면 응답한다(json, redirect, file, 또는 HEAD)
  app.all("/hold-read", requireAuth, async (req, res) => {
    lastSocket = req.socket;
    gate.enter();
    await gate.opened;
    if (req.query.as === "redirect") return res.redirect("/somewhere");
    if (req.query.as === "file") return res.sendFile(file);
    res.json({ secret: "끊긴 뒤에 나가면 안 되는 것" });
  });
  // 대기 중인 조작: 풀리면 변경 직전에 세션을 확인한다. 경로의 catch를 거친다(그 catch가 예외를 삼키지 않는다)
  app.post("/hold-change", requireAuth, async (req, res) => {
    gate.enter();
    await gate.opened;
    try {
      sessionRequests.assertSignedIn(req);
      effects++;
      res.json({ ok: true });
    } catch (error) {
      if (sessionRequests.sessionEnded(res, error)) return;
      res.status(500).json({ code: "change-failed" });
    }
  });
  // 대기 중인 조작이 풀린 뒤 봇 버그 예외를 던진다
  app.post("/hold-throw", requireAuth, async () => {
    gate.enter();
    await gate.opened;
    throw new Error("봇 버그");
  });
  // 스트리밍 다운로드다(끊길 때까지 데이터를 계속 보낸다)
  app.get("/download", requireAuth, (req, res) => {
    lastSocket = req.socket;
    res.writeHead(200, { "Content-Type": "application/octet-stream" });
    const timer = setInterval(() => res.write(Buffer.alloc(64 * 1024)), 5);
    res.on("close", () => clearInterval(timer));
    gate.enter();
  });
  // 한 번에 쓰고 끝낸 큰 응답이다(로그 파일 다운로드 형태)
  app.get("/bulk", requireAuth, (req, res) => {
    lastSocket = req.socket;
    lastRes = res;
    res.type("text/plain");
    for (let i = 0; i < 64; i++) res.write("x".repeat(256 * 1024));
    res.end();
    gate.enter();
  });
  // 끝냈지만 다 나가지 않은 응답이다. 소켓 쓰기의 콜백을 호출하지 않고 붙잡아, 운영체제와 상관없이 writableEnded이고 writableFinished는 아닌 상태로 둔다
  app.get("/held", requireAuth, (req, res) => {
    lastSocket = req.socket;
    lastRes = res;
    const socket = req.socket as Socket & { _write: unknown; _writev: unknown };
    socket._write = () => undefined;
    socket._writev = () => undefined;
    res.json({ secret: "끊긴 뒤에 나가면 안 되는 것" });
    gate.enter();
  });
  // 바로 응답하고 소켓을 남긴다(keep-alive)
  app.get("/socket", requireAuth, (req, res) => {
    lastSocket = req.socket;
    res.json({ ok: true });
  });
  // 받는 중인 업로드: 본문을 다 받으면 조작한다
  app.post("/upload", requireAuth, (req, res) => {
    lastSocket = req.socket;
    gate.enter();
    req.on("data", () => {});
    req.on("end", () => {
      effects++;
      res.json({ ok: true });
    });
  });
  // 로그인하지 않은 요청이 세션을 바꾼다(저장되면 안 된다)
  app.get("/anon", (req, res) => {
    (req.session as unknown as { visited: boolean }).visited = true;
    res.json({ ok: true });
  });
  app.get("/ping", (_req, res) => res.json({ ok: true }));
  // 운영자의 대기 중인 조작: 풀리면 변경 직전에 확인한다
  app.post("/hold-operator-change", requireOwner, async (req, res) => {
    gate.enter();
    await gate.opened;
    try {
      sessionRequests.assertSignedIn(req);
      effects++;
      res.json({ ok: true });
    } catch (error) {
      if (sessionRequests.sessionEnded(res, error)) return;
      res.status(500).json({ code: "change-failed" });
    }
  });
  // 운영자 스트림(실시간 로그와 같은 형태)
  app.get("/operator-stream", requireOwner, (req, res) => {
    lastSocket = req.socket;
    res.writeHead(200, { "Content-Type": "text/event-stream", Connection: "close" });
    res.write(": open\n\n");
    sessionRequests.track(req, res, testText("운영자 스트림"));
    gate.enter();
  });
  // 큰 파일 업로드(세션이 끝나면 그 세션의 업로드를 삭제한다)
  app.use("/api/admin/uploads", express.json(), uploadsRouter);
  app.use(errorHandler);
  server = await listen.listenForFetch(app);
  server.keepAliveTimeout = 60_000;
  base = listen.baseUrl(server);
});
after(() => {
  sessionRequests._reset();
  server.closeAllConnections();
  server.close();
  store.close();
  secrets._useKey();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});
afterEach(() => {
  gate?.open();
  sessionRequests._reset();
  effects = 0;
  lastSocket = null;
});

// 쿠키 하나 = 기기 하나
function device(ua = UA) {
  const jar = cookieJar();
  const go = async (p: string, init: RequestInit & { headers?: Record<string, string> } = {}) => {
    const res = await fetch(base + p, { redirect: "manual", ...init, headers: { cookie: jar.header(), "user-agent": ua, ...init.headers } });
    jar.take(res);
    return res;
  };
  const sid = () =>
    decodeURIComponent(jar.get("connect.sid") ?? "")
      .replace(/^s:/, "")
      .split(".")[0];
  return { go, sid, cookie: () => jar.header(), jar };
}

async function signedIn(name: string) {
  const who = device();
  await who.go(`/login?u=${name}`, { method: "POST" });
  return who;
}

const settle = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function untilDestroyed(socket: Socket, limit = 3000) {
  const started = Date.now();
  while (!socket.destroyed && Date.now() - started < limit) await settle(20);
  return socket.destroyed;
}
// 다른 기기에서 끊었다
const revoke = (who: ReturnType<typeof device>) => store.destroy(who.sid());

for (const as of ["json", "redirect", "head"] as const) {
  test(`대기 중인 읽기(${as})가 세션이 끝난 뒤 응답하면 그 응답 대신 401이고 쿠키를 담지 않는다`, async () => {
    newGate();
    const thief = await signedIn(`read-${as}`);
    const pending = thief.go(`/hold-read?as=${as}`, { method: as === "head" ? "HEAD" : "GET" });
    await gate.entered;
    revoke(thief);
    gate.open();
    const res = await pending;
    assert.equal(res.status, 401);
    assert.deepEqual(res.headers.getSetCookie(), []);
    assert.equal(res.headers.get("location"), null);
    assert.equal(res.headers.get("cache-control"), "no-store");
    if (as !== "head") assert.equal(((await res.json()) as { code: string }).code, "login-required");
  });
}

test("대기 중인 읽기가 파일을 보내려 하면(sendFile) 보내지 않고 소켓을 강제로 닫는다", async () => {
  newGate();
  const thief = await signedIn("read-file");
  const pending = thief.go("/hold-read?as=file").then(
    async (res) => ({ status: res.status, bytes: (await res.arrayBuffer().catch(() => new ArrayBuffer(0))).byteLength }),
    () => ({ status: 0, bytes: 0 }),
  );
  await gate.entered;
  revoke(thief);
  gate.open();
  const got = await pending;
  assert.ok(got.status === 0 || got.bytes < 16 * 1024 * 1024, `파일이 다 나가지 않는다(${got.status}, ${got.bytes})`);
  assert.equal(await untilDestroyed(lastSocket!), true);
});

test("대기 중인 조작은 세션이 끝난 뒤 상태를 바꾸지 않고 401을 반환한다(경로의 catch가 삼키지 않는다)", async () => {
  newGate();
  const thief = await signedIn("change");
  const pending = thief.go("/hold-change", { method: "POST" });
  await gate.entered;
  revoke(thief);
  gate.open();
  const res = await pending;
  assert.equal(res.status, 401);
  assert.equal(((await res.json()) as { code: string }).code, "login-required");
  assert.equal(effects, 0);
  assert.deepEqual(res.headers.getSetCookie(), []);
});

test("세션이 끝난 요청에서 발생한 봇 버그는 세션 종료로 가리지 않는다(오류 핸들러가 그대로 500을 반환한다)", async () => {
  newGate();
  const thief = await signedIn("throw");
  const pending = thief.go("/hold-throw", { method: "POST" });
  await gate.entered;
  revoke(thief);
  gate.open();
  assert.equal((await pending).status, 500);
});

test("저장 때의 쿠키 만료 시각이 지났어도 활동으로 행의 만료 기한이 남은 세션의 요청은 기한 만료로 멈추지 않는다", async () => {
  newGate();
  const owner = await signedIn("rolling");
  // 마지막 저장(set)은 오래전이고 그 뒤로는 touch만 했다. 내용의 쿠키 만료 시각은 지났고 행의 만료 기한은 남았다
  const row = store.db.prepare("SELECT data FROM sessions WHERE sid = ?").pluck().get(owner.sid()) as string;
  const data = JSON.parse(row) as { cookie: { expires: string } };
  data.cookie.expires = new Date(Date.now() - 60_000).toISOString();
  store.db.prepare("UPDATE sessions SET data = ?, expires_at = ? WHERE sid = ?").run(JSON.stringify(data), Date.now() + 6 * 24 * 60 * 60_000, owner.sid());
  const pending = owner.go("/hold-change", { method: "POST" });
  // 라우트 핸들러에 진입하기 전에 막히면(401) 기다리지 않고 실패한다
  assert.equal(await Promise.race([gate.entered.then(() => "라우트 핸들러 진입"), pending.then((r) => r.status)]), "라우트 핸들러 진입");
  gate.open();
  assert.equal((await pending).status, 200);
  assert.equal(effects, 1);
});

test("세션이 끊기기 전에 완료한 조작은 그대로 응답한다", async () => {
  newGate();
  const owner = await signedIn("change-ok");
  const pending = owner.go("/hold-change", { method: "POST" });
  await gate.entered;
  gate.open();
  assert.equal((await pending).status, 200);
  assert.equal(effects, 1);
});

test("스트리밍 다운로드는 세션이 끝나면 소켓을 강제로 닫는다", async () => {
  newGate();
  const thief = await signedIn("download");
  const res = await thief.go("/download");
  assert.equal(res.status, 200);
  await gate.entered;
  revoke(thief);
  assert.equal(await untilDestroyed(lastSocket!), true);
  await res.body?.cancel().catch(() => {});
});

test("한 번에 쓰고 끝낸 큰 응답이 읽지 않는 클라이언트의 소켓에 남아 있어도 소켓을 강제로 닫는다. 같은 연결의 다음 요청(다른 사용자)은 그대로 둔다", async () => {
  newGate();
  const thief = await signedIn("bulk");
  const url = new URL(base);
  const raw = net.connect(Number(url.port), url.hostname);
  raw.on("error", () => {});
  await new Promise((done) => raw.once("connect", done));
  raw.write(`GET /bulk HTTP/1.1\r\nHost: ${url.host}\r\nCookie: ${thief.cookie()}\r\nUser-Agent: ${UA}\r\n\r\n`);
  raw.pause();
  await gate.entered;
  await settle(50);
  const socket = lastSocket!;
  assert.equal(socket.destroyed, false);
  // 루프백은 커널이 바로 다 받아 응답이 끝나고(writableFinished) 목록에서 빠진다. 그래서 이 소켓은 그 뒤의 sweepSockets가 닫는다.
  // 끝냈지만 다 나가지 않은 응답을 stop이 닫는 분기는 다음 테스트에서 본다
  assert.equal(lastRes!.writableEnded, true);
  revoke(thief);
  assert.equal(await untilDestroyed(socket), true, "응답은 끝났지만 바이트가 남은 소켓");
  raw.destroy();

  // keep-alive로 이어 쓴 연결: 끊긴 세션의 요청 뒤에 다른 사용자의 요청이 같은 소켓으로 왔으면 닫지 않는다
  newGate();
  const victim = await signedIn("bulk-victim");
  const other = await signedIn("bulk-other");
  const agent = net.connect(Number(url.port), url.hostname);
  agent.on("error", () => {});
  await new Promise((done) => agent.once("connect", done));
  let received = "";
  agent.on("data", (chunk) => (received += chunk.toString("latin1")));
  agent.write(`GET /ping HTTP/1.1\r\nHost: ${url.host}\r\nCookie: ${victim.cookie()}\r\nUser-Agent: ${UA}\r\n\r\n`);
  while (!/\r\n\r\n\{"ok":true\}/.test(received)) await settle(10);
  agent.write(`GET /hold-read HTTP/1.1\r\nHost: ${url.host}\r\nCookie: ${other.cookie()}\r\nUser-Agent: ${UA}\r\n\r\n`);
  await gate.entered;
  const shared = lastSocket!;
  revoke(victim);
  await settle(100);
  assert.equal(shared.destroyed, false, "다른 사용자의 요청이 쓰는 연결");
  gate.open();
  while (!/secret/.test(received)) await settle(10);
  agent.destroy();
});

test("끝냈지만 다 나가지 않은 응답은 세션이 끝나면 소켓을 강제로 닫아 본문을 보내지 않는다", async () => {
  newGate();
  const thief = await signedIn("held");
  const url = new URL(base);
  const raw = net.connect(Number(url.port), url.hostname);
  raw.on("error", () => {});
  let received = "";
  raw.on("data", (chunk) => (received += chunk.toString("latin1")));
  await new Promise((done) => raw.once("connect", done));
  raw.write(`GET /held HTTP/1.1\r\nHost: ${url.host}\r\nCookie: ${thief.cookie()}\r\nUser-Agent: ${UA}\r\n\r\n`);
  await gate.entered;
  await settle(50);
  const socket = lastSocket!;
  assert.equal(lastRes!.writableEnded, true);
  assert.equal(lastRes!.writableFinished, false, "쓰기를 붙잡아 다 나가지 않았다");
  revoke(thief);
  assert.equal(await untilDestroyed(socket), true);
  await settle(50);
  assert.equal(received, "", "헤더도 본문도 받지 못한다");
  raw.destroy();
});

test("받는 중인 업로드는 세션이 끝나면 소켓을 강제로 닫고 조작을 실행하지 않는다", async () => {
  newGate();
  const thief = await signedIn("upload");
  const url = new URL(base);
  const raw = net.connect(Number(url.port), url.hostname);
  raw.on("error", () => {});
  await new Promise((done) => raw.once("connect", done));
  raw.write(`POST /upload HTTP/1.1\r\nHost: ${url.host}\r\nCookie: ${thief.cookie()}\r\nUser-Agent: ${UA}\r\nContent-Length: ${10 * 1024 * 1024}\r\n\r\n`);
  raw.write(Buffer.alloc(64 * 1024));
  await gate.entered;
  revoke(thief);
  assert.equal(await untilDestroyed(lastSocket!), true);
  assert.equal(effects, 0);
  raw.destroy();
});

test("알림 없는 세션 종료(원시 SQL로 삭제)를 재확인(recheck)에서 감지하면, 세션을 바꾼 채 대기하던 요청이 끝나도 행이 다시 생기지 않는다", async () => {
  newGate();
  const thief = await signedIn("raw-sql");
  const pending = thief.go("/hold-change", { method: "POST", headers: { "x-change": "stolen" } });
  await gate.entered;
  store.db.prepare("DELETE FROM sessions WHERE sid = ?").run(thief.sid());
  sessionRequests.recheck();
  gate.open();
  assert.equal((await pending).status, 401);
  assert.equal(store.db.prepare("SELECT sid FROM sessions WHERE sid = ?").get(thief.sid()), undefined);
});

test("재확인(recheck)이 알림 없이 끝난 세션을 찾으면 그 세션의 응답이 끝난 keep-alive 소켓도 닫는다", async () => {
  newGate();
  const thief = await signedIn("raw-sql-socket");
  const url = new URL(base);
  const raw = net.connect(Number(url.port), url.hostname);
  raw.on("error", () => {});
  let received = "";
  raw.on("data", (chunk) => (received += chunk.toString("latin1")));
  await new Promise((done) => raw.once("connect", done));
  raw.write(`GET /socket HTTP/1.1\r\nHost: ${url.host}\r\nCookie: ${thief.cookie()}\r\nUser-Agent: ${UA}\r\n\r\n`);
  while (!/\{"ok":true\}/.test(received)) await settle(10);
  const idle = lastSocket!;
  const pending = thief.go("/hold-read");
  await gate.entered;
  store.db.prepare("DELETE FROM sessions WHERE sid = ?").run(thief.sid());
  sessionRequests.recheck();
  assert.equal(await untilDestroyed(idle), true, "응답이 끝나 목록에서 빠진 요청의 소켓");
  gate.open();
  assert.equal((await pending).status, 401);
  raw.destroy();
});

test("로그인하지 않은 세션은 바꿔도 저장하지 않고 쿠키도 담지 않는다", async () => {
  const visitor = device();
  const before = store.db.prepare("SELECT COUNT(*) FROM sessions").pluck().get() as number;
  const res = await visitor.go("/anon");
  assert.equal(res.status, 200);
  assert.deepEqual(res.headers.getSetCookie(), []);
  assert.equal(store.db.prepare("SELECT COUNT(*) FROM sessions").pluck().get(), before);
});

test("세션이 끝나면(다른 기기에서 로그아웃) 그 세션의 업로드와 임시 파일을 지운다", async () => {
  const saved = config.dashboard.ownerId;
  config.dashboard.ownerId = "upload-owner";
  try {
    const owner = await signedIn("upload-owner");
    const res = await owner.go("/api/admin/uploads", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ purpose: "archive", size: 10 }) });
    assert.equal(res.status, 200);
    const { id } = (await res.json()) as { id: string };
    assert.ok(uploads.find(id, owner.sid()));
    await revoke(owner);
    await settle(50);
    assert.equal(uploads.find(id, owner.sid()), null);
    assert.deepEqual(fs.readdirSync(path.join(dir, "uploads")), []);
  } finally {
    config.dashboard.ownerId = saved;
    uploads._reset();
  }
});

test("운영자의 조작은 그사이 운영자에서 빠지면 바꾸지 않고 403(must-owner)이다. 세션은 살아 있다", async () => {
  const saved = config.dashboard.ownerId;
  newGate();
  try {
    config.dashboard.ownerId = "op1";
    const op = await signedIn("op1");
    const pending = op.go("/hold-operator-change", { method: "POST" });
    await gate.entered;
    config.dashboard.ownerId = "someone-else";
    gate.open();
    const res = await pending;
    assert.deepEqual([res.status, ((await res.json()) as { code: string }).code, effects], [403, "must-owner", 0]);
    assert.equal((await op.go("/socket")).status, 200, "로그인은 그대로다");
  } finally {
    config.dashboard.ownerId = saved;
  }
});

test("운영자가 바뀌면 이제 운영자가 아닌 사람의 운영자 스트림을 끊는다(운영자인 사람의 것은 둔다)", async () => {
  const saved = config.dashboard.ownerId;
  newGate();
  try {
    config.dashboard.ownerId = "op2";
    const op = await signedIn("op2");
    const res = await op.go("/operator-stream");
    assert.equal(res.status, 200);
    await gate.entered;
    const socket = lastSocket!;
    sessionRequests.closeRevokedStreams();
    assert.equal(socket.destroyed, false, "아직 운영자");
    config.dashboard.ownerId = "someone-else";
    sessionRequests.closeRevokedStreams();
    assert.match(await res.text(), /event: session-ended/);
    assert.equal(await untilDestroyed(socket), true);
  } finally {
    config.dashboard.ownerId = saved;
  }
});
