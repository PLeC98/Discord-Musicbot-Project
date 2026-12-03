// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/acoustid-link.ts, src/sources/track-info/acoustid.ts: 연결 요청의 링크와 코드를 보여 주고, 승인되면 키를 서비스 키로 저장한다. 네트워크는 가짜
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("acoustid-link-");
const config = (await import("../../src/config/index.ts")).default;
const secrets = await import("../../src/store/secrets.ts");
const serviceKeys = await import("../../src/store/service-keys.ts");
const acoustid = await import("../../src/sources/track-info/acoustid.ts");
const link = await import("../../src/usecases/acoustid-link.ts");

secrets._useKey(Buffer.alloc(32, 9).toString("base64"));
acoustid._useAppKey("app-key");
link._pollMs(5);
after(() => {
  link.cancelAcoustidLink();
  link._pollMs(null);
  acoustid._useAppKey(null);
  acoustid.useFetch(null);
  store.close();
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const requested = (over: Record<string, unknown> = {}) => json({ status: "ok", user: { apikey: "linked-key", link: { code: "AB12-CD34", url: "https://acoustid.org/link?code=AB12-CD34", expires: new Date(Date.now() + 60_000).toISOString(), ...over } } });
// 가짜 AcoustID: 연결 요청과, states를 차례로 돌려주는 연결 상태 조회
function serve(states: string[], request = requested()) {
  const asked: string[] = [];
  acoustid.useFetch((async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    asked.push(url);
    if (url.endsWith("/request_link")) return request;
    return json({ status: "ok", key: { state: states.shift() ?? "pending" } });
  }) as typeof fetch);
  return asked;
}

async function settled() {
  for (let i = 0; i < 200 && link.linkView().state === "pending"; i++) await wait(5);
}

beforeEach(() => {
  link.cancelAcoustidLink();
  serviceKeys.remove("acoustid");
});

test("시작하면 링크와 코드를 보여 주고, 승인되면 키를 저장한다. 화면 상태에는 키가 없다", async () => {
  serve(["pending", "approved"]);
  const started = await link.startAcoustidLink("운영자");
  assert.deepEqual([started.state, started.url, started.code], ["pending", "https://acoustid.org/link?code=AB12-CD34", "AB12-CD34"]);
  assert.ok(!JSON.stringify(started).includes("linked-key"));
  await settled();
  assert.equal(link.linkView().state, "approved");
  assert.equal(config.listening.acoustidUserKey, "linked-key");
  assert.ok(!JSON.stringify(link.linkView()).includes("linked-key"));
});

test("거절되면 연결을 끝내고 키를 저장하지 않는다. AcoustID가 모르는 키면 실패로 끝낸다", async () => {
  serve(["declined"]);
  await link.startAcoustidLink("운영자");
  await settled();
  assert.equal(link.linkView().state, "declined");
  assert.equal(config.listening.acoustidUserKey, null);
  serve(["unknown"]);
  await link.startAcoustidLink("운영자");
  await settled();
  assert.equal(link.linkView().state, "failed");
});

test("승인 기한이 지나면 만료로 끝낸다", async () => {
  serve(["pending"], requested({ expires: new Date(Date.now() + 20).toISOString() }));
  await link.startAcoustidLink("운영자");
  await settled();
  assert.equal(link.linkView().state, "expired");
});

test("취소하면 조회를 멈추고, 연결 요청이 실패하거나 링크가 acoustid.org가 아니면 실패로 끝낸다", async () => {
  const asked = serve(["pending", "pending", "pending"]);
  await link.startAcoustidLink("운영자");
  link.cancelAcoustidLink();
  const count = asked.length;
  await wait(30);
  assert.equal(asked.length, count);
  assert.equal(link.linkView().state, "idle");
  serve([], json({}, 500));
  assert.equal((await link.startAcoustidLink("운영자")).state, "failed");
  serve([], requested({ url: "https://evil.example/link" }));
  assert.equal((await link.startAcoustidLink("운영자")).state, "failed");
});
