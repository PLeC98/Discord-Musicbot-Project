// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/app/setup/server.ts: 첫 설정 화면의 서버. 코드 없는 요청, 다른 사이트와 프록시를 거친 요청을 거절하고 저장한 뒤에는 상태만 보인다

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createDraft, type Draft } from "../../../src/app/setup/draft.ts";
import { openSetupServer, REQUESTS_MAX, WRONG_CODES_MAX, type ServerDeps, type SetupServer } from "../../../src/app/setup/server.ts";
import type { SetupView } from "../../../src/dashboard/contract/setup.ts";
import { BASICS, NONE, checksOf } from "../../helpers/setup.ts";

const TUNNEL = "one-two-three.trycloudflare.com";
let dist: string;
let draft: Draft;
let server: SetupServer;

before(() => {
  dist = fs.mkdtempSync(path.join(os.tmpdir(), "setup-dist-"));
  fs.mkdirSync(path.join(dist, "assets"));
  for (const [name, text] of Object.entries({ "setup.html": "<title>setup</title>", "index.html": "<title>dashboard</title>", "theme-boot.js": "1", "assets/a.js": "2" })) fs.writeFileSync(path.join(dist, name), text);
});
after(async () => {
  await server.close();
  fs.rmSync(dist, { recursive: true, force: true });
});

async function open(deps: Partial<ServerDeps> = {}) {
  await server?.close();
  draft = createDraft({ known: NONE, checks: checksOf(), defaults: BASICS });
  const korean = { tag: "ko" as const, name: "한국어", hello: "안녕하세요" };
  server = await openSetupServer({ draft, dist, asked: null, fallback: "ko", languages: [korean], logLanguages: [korean], logSettled: false, defaultPort: 33333, starts: true, ...deps });
}
beforeEach(() => open());

type Sent = { method?: string; headers?: Record<string, string>; body?: unknown };
/** fetch는 Host를 바꾸지 못해 직접 보낸다. 코드를 넣지 않으면 맞는 코드를 붙인다 */
function ask(url: string, { method = "GET", headers = {}, body }: Sent = {}) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>((resolve, reject) => {
    const data = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
    const req = http.request({ host: "127.0.0.1", port: server.port, path: url, method, agent: false, headers: { Host: `localhost:${server.port}`, "X-Setup-Code": server.code, ...(data !== undefined && { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(data)) }), ...headers } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (text += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text }));
    });
    req.on("error", reject);
    req.end(data);
  });
}
const post = (name: string, body: unknown = {}, headers?: Record<string, string>) => ask(`/api/setup/${name}`, { method: "POST", body, headers });
const viewOf = ({ status, text }: { status: number; text: string }) => {
  assert.equal(status, 200, text);
  return JSON.parse(text) as SetupView;
};

async function fill() {
  viewOf(await post("token", { token: "a.token" }));
  viewOf(await post("address", { url: "", port: 33333 }));
  viewOf(await post("secret", { secret: "a-secret" }));
}

test("이 기기의 주소에만 열리고, 주소의 # 뒤에 코드가 있다", () => {
  assert.equal(server.url, `http://localhost:${server.port}/#${server.code}`);
  assert.equal(Buffer.from(server.code, "base64url").length, 32);
});

test("코드 없이는 화면 파일만 보인다", async () => {
  const none = { "X-Setup-Code": "" };
  assert.match((await ask("/", { headers: none })).text, /setup/);
  assert.equal((await ask("/assets/a.js", { headers: none })).text, "2");
  assert.equal((await ask("/theme-boot.js", { headers: none })).status, 200);
  for (const url of ["/index.html", "/assets/../index.html", "/assets/%2e%2e/index.html", "/assets", "/.build-inputs.json", "/api/bot", "/auth/login"]) assert.equal((await ask(url, { headers: none })).status, 404, url);
  for (const url of ["/api/setup", "/api/setup/none"]) assert.deepEqual([(await ask(url, { headers: none })).status, (await ask(url, { headers: none })).text], [403, '{"reason":"code"}'], url);
  for (const name of ["token", "permissions", "address", "secret", "basics", "start"]) assert.equal((await post(name, {}, none)).status, 403, name);
  assert.equal((await post("token", { token: "a.token" }, { "X-Setup-Code": `${server.code}x` })).status, 403);
  assert.equal(draft.view().app, null);
});

test("봇 권한은 불리언으로 적은 것만 바꾼다", async () => {
  viewOf(await post("token", { token: "a.token" }));
  const now = viewOf(await post("permissions", { messageContent: true, userInstall: "false", flags: 1 }));
  assert.deepEqual([now.intents, now.userInstall], [{ messageContent: true, guildMembers: false, approval: false }, true]);
  assert.equal(viewOf(await post("permissions", { userInstall: false })).userInstall, false);
});

test("다른 이름의 Host, 다른 사이트의 Origin, 프록시를 거친 요청을 거절한다", async () => {
  const bad: Record<string, string>[] = [{ Host: "evil.example" }, { Host: `evil.example:${server.port}` }, { Host: "localhost" }, { Host: `localhost:${server.port + 1}` }, { Host: TUNNEL }, { Origin: "https://evil.example" }, { Origin: "null" }, { Origin: `https://localhost:${server.port}` }, { Origin: `http://127.0.0.1:${server.port}` }, { "X-Forwarded-For": "203.0.113.5" }, { "X-Forwarded-Host": "evil.example" }, { Forwarded: "for=203.0.113.5" }];
  for (const headers of bad) {
    assert.equal((await ask("/api/setup", { headers })).status, 403, JSON.stringify(headers));
    assert.equal((await ask("/", { headers })).status, 403, JSON.stringify(headers));
  }
  assert.equal((await ask("/api/setup", { headers: { Origin: `http://localhost:${server.port}` } })).status, 200);
  assert.equal((await ask("/api/setup", { headers: { Host: `127.0.0.1:${server.port}`, Origin: `http://127.0.0.1:${server.port}` } })).status, 200);
});

test("다른 사이트의 사전 요청(preflight)에 허용 헤더를 답하지 않는다", async () => {
  const res = await ask("/api/setup/token", { method: "OPTIONS", headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" } });
  assert.equal(res.status, 403);
  assert.equal(res.headers["access-control-allow-origin"], undefined);
});

test("터널을 연 동안만 그 호스트 이름의 요청을 받고, 틀린 코드가 쌓이면 알린다", async () => {
  const away = { Host: TUNNEL, "X-Forwarded-For": "203.0.113.5", "X-Forwarded-Proto": "https", Origin: `https://${TUNNEL}` };
  let abused = 0;
  assert.equal((await ask("/api/setup", { headers: away })).status, 403);
  server.useTunnel({ host: TUNNEL, onAbuse: () => abused++ });
  assert.equal(viewOf(await ask("/api/setup", { headers: away })).remote, true);
  assert.equal(viewOf(await ask("/api/setup")).remote, false);
  assert.equal((await ask("/api/setup", { headers: { ...away, Host: "other.trycloudflare.com" } })).status, 403);
  assert.equal((await ask("/api/setup", { headers: { ...away, Origin: "https://evil.example" } })).status, 403);
  for (let i = 0; i < WRONG_CODES_MAX + 2; i++) assert.equal((await ask("/api/setup", { headers: { ...away, "X-Setup-Code": "wrong" } })).status, 403);
  assert.equal(abused, 1);
  await fill();
  viewOf(await post("start", {}));
  draft.report.failed("로그의 까닭 한 줄");
  assert.equal(viewOf(await ask("/api/setup")).progress?.failed, "로그의 까닭 한 줄");
  assert.equal(viewOf(await ask("/api/setup", { headers: away })).progress?.failed, "", "까닭은 이 기기에서 연 화면에만 보인다");
  server.useTunnel(null);
  assert.equal((await ask("/api/setup", { headers: away })).status, 403);
});

test("한 사람이 요청을 쏟아내면 막고, 다른 사람과 이 기기의 요청은 그대로 받는다", async () => {
  server.useTunnel({ host: TUNNEL, onAbuse: () => {} });
  const from = (ip: string) => ask("/", { headers: { Host: TUNNEL, "CF-Connecting-IP": ip, "X-Forwarded-For": ip } }).then((res) => res.status);
  const seen = new Set<number>();
  for (let i = 0; i < REQUESTS_MAX; i += 50) for (const status of await Promise.all(Array.from({ length: 50 }, () => from("203.0.113.5")))) seen.add(status);
  assert.deepEqual([...seen], [200]);
  assert.equal(await from("203.0.113.5"), 429);
  assert.equal(await from("203.0.113.6"), 200);
  assert.equal((await ask("/")).status, 200);
});

test("끝까지 정하면 확인한 값을 한 번 넘기고, 그 뒤에는 과정만 보인다", async () => {
  await fill();
  viewOf(await post("basics", { bot: "xx", log: "ko", sponsorblock: false, invite: "true" }));
  const both = await Promise.all([post("start", { language: "ko" }), post("start", { language: "ko" })]);
  for (const one of [...both, await post("start", { language: "nope" })]) assert.equal(viewOf(one).progress?.phase, "save");
  const settled = await draft.finished;
  assert.deepEqual(settled.basics, { bot: "ko", log: "ko", sponsorblock: false, invite: false });
  assert.equal(settled.language, "ko");
  const late = viewOf(await post("token", { token: "b.token" }));
  assert.equal(late.app?.id, "a");
});

test("거절된 까닭을 422로 답하고, 응답과 거절에 넣은 값이 없다", async () => {
  const wrong = await post("token", { token: "super-secret-token" });
  assert.deepEqual([wrong.status, JSON.parse(wrong.text)], [422, { reason: "token-wrong", status: 401 }]);
  await fill();
  const { text } = await ask("/api/setup");
  assert.ok(!text.includes("a.token") && !text.includes("a-secret"), text);
  assert.equal((await post("start", {})).status, 200);
});

test("읽지 못하는 본문과 큰 본문은 받은 내용 없이 거절한다", async () => {
  const broken = await post("token", '{"token": "leak-me');
  assert.deepEqual([broken.status, broken.text], [400, '{"reason":"incomplete"}']);
  assert.equal((await post("token", { token: "x".repeat(20_000) })).status, 413);
});

test("보안 헤더를 붙이고 상태는 저장하지 않게 한다", async () => {
  const page = await ask("/");
  assert.match(String(page.headers["content-security-policy"]), /frame-ancestors 'none'/);
  assert.equal(page.headers["referrer-policy"], "no-referrer");
  assert.equal((await ask("/api/setup")).headers["cache-control"], "no-store");
});

test("진행 언어는 터미널에서 고른 것, 브라우저 언어 차례로 정한다", async () => {
  assert.deepEqual(viewOf(await ask("/api/setup", { headers: { "Accept-Language": "fr" } })).language.start, "ko");
  await open({ asked: "ko", starts: false });
  const view = viewOf(await ask("/api/setup"));
  assert.deepEqual([view.language.asked, view.starts], [true, false]);
});
