// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/routes/my-listening.ts: 내 청취 기록의 상태, 켜기, 사용 중지, 삭제와 최근 들은 기록, 리캡 그림 대신 받기. 로그인한 사람의 것만 다룬다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { fakeBot } from "../helpers/fake.ts";
import { signedInAs } from "../helpers/dashboard.ts";
import { listenForFetch, baseUrl } from "../helpers/listen.ts";
import { openTempStore } from "../helpers/temp-store.ts";
import sharp from "sharp";
import * as secrets from "../../src/store/secrets.ts";
import { newSecretsKey } from "../../src/infra/secret-key.ts";
import { _internals as recapArt } from "../../src/dashboard/recap-art.ts";

const store = openTempStore("my-listening-");
secrets._useKey(newSecretsKey());
after(() => secrets._useKey());
const { closeStatsWorker } = await import("../../src/store/listening-query.ts");
after(async () => {
  await closeStatsWorker();
  store.close();
});
const { myListeningRouter } = await import("../../src/dashboard/routes/my-listening.ts");
const listening = await import("../../src/store/listening.ts");
const userSettings = await import("../../src/store/user-settings.ts");

let user: object | null = { id: "u1", username: "사용자" };
const app = express();
app.use(express.json());
app.use(signedInAs(() => user));
app.locals.bot = fakeBot({ client: { guilds: { cache: new Map([["g1", { name: "우리 서버" }]]) } } });
app.use("/api/me/listening", myListeningRouter);
const server = await listenForFetch(app);
after(() => server.close());

async function call(method: string, urlPath: string, body?: object) {
  const res = await fetch(baseUrl(server) + urlPath, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(3000) });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

const put = (userId: string, playId: string, startedAt: number, guildId = "g1") =>
  listening.write({
    items: [{ key: `yt:${playId}`, platform: "youtube", title: playId, uploader: null, uploaderId: null, thumbnail: null, lengthMs: 200_000, kind: "track", seenAt: 0 }],
    personal: [{ userId, playId, guildId, itemKey: `yt:${playId}`, requestKey: null, kind: "track", startedAt, endedAt: startedAt + 1000, recordedFrom: startedAt, playedMs: 1000, heardMs: 1000, togetherMs: 500, audioLengthMs: null, displayLengthMs: 200_000, endPositionMs: 1000, endReason: "finished", addedVia: null, mine: true, extra: {} }],
  });

test("로그인 전에는 401", async () => {
  user = null;
  try {
    assert.equal((await call("GET", "/api/me/listening")).status, 401);
    assert.equal((await call("PUT", "/api/me/listening", { action: "on", agreed: true })).status, 401);
    assert.equal((await call("PUT", "/api/me/listening/offer", { declined: true })).status, 401);
  } finally {
    user = { id: "u1", username: "사용자" };
  }
});

test("켜라는 안내: 닫거나 거절하면 띄우지 않는다고 답하고, 켠 사람에게는 띄우지 않는다. 모르는 값은 400", async () => {
  try {
    for (const declined of [false, true]) {
      user = { id: `offer-${declined}`, username: "사용자" };
      assert.equal((await call("GET", "/api/me/listening")).json.offer, true);
      assert.equal((await call("PUT", "/api/me/listening/offer", {})).status, 400);
      assert.equal((await call("PUT", "/api/me/listening/offer", { declined })).json.offer, false);
      assert.equal(userSettings.offerOf(`offer-${declined}`)?.declined, declined);
      assert.equal((await call("GET", "/api/me/listening")).json.offer, false);
    }
    user = { id: "offer-on", username: "사용자" };
    assert.equal((await call("PUT", "/api/me/listening", { action: "on", agreed: true })).json.offer, false);
  } finally {
    user = { id: "u1", username: "사용자" };
  }
});

test("켜기, 사용 중지, 삭제를 해당 사용자의 설정에 저장하고 지금 상태로 답한다. 모르는 동작은 받지 않는다", async () => {
  const first = await call("GET", "/api/me/listening");
  assert.deepEqual(first.json.state, { kind: "off" });
  assert.equal(first.json.ageConfirmed, false);
  const refused = await call("PUT", "/api/me/listening", { action: "on" });
  assert.equal(refused.status, 409, "만 14세 확인 없이는 켜지 않는다");
  assert.equal(refused.json.code, "age-confirm-required");
  const on = await call("PUT", "/api/me/listening", { action: "on", agreed: true });
  assert.equal((on.json.state as { kind: string }).kind, "on");
  assert.equal(on.json.ageConfirmed, true);
  put("u1", "p1", Date.now());
  assert.deepEqual((await call("PUT", "/api/me/listening", { action: "pause" })).json.state, { kind: "paused" });
  assert.deepEqual((await call("PUT", "/api/me/listening", { action: "delete" })).json.state, { kind: "off" });
  assert.ok(userSettings.listeningOf("u1")?.deletedAt);
  assert.equal((await call("PUT", "/api/me/listening", { action: "wipe" })).status, 400);
});

test("내 통계의 시간대는 런타임의 표기로 저장하고 사용 중지와 삭제에도 남는다. 모르는 이름은 400, null이면 시스템의 시간대로", async () => {
  const first = await call("GET", "/api/me/listening");
  assert.equal(first.json.timeZone, null);
  assert.equal(typeof first.json.defaultTimeZone, "string");
  assert.equal((await call("PUT", "/api/me/listening/time-zone", { timeZone: "Mars/Olympus" })).status, 400);
  assert.equal((await call("PUT", "/api/me/listening/time-zone", {})).status, 400);
  assert.equal((await call("PUT", "/api/me/listening/time-zone", { timeZone: "asia/seoul" })).json.timeZone, "Asia/Seoul");
  await call("PUT", "/api/me/listening", { action: "on", agreed: true });
  await call("PUT", "/api/me/listening", { action: "delete" });
  assert.equal(userSettings.timeZoneSetOf("u1"), "Asia/Seoul", "청취 기록 설정을 바꿔도 그대로");
  assert.equal((await call("PUT", "/api/me/listening/time-zone", { timeZone: null })).json.timeZone, null);
});

test("새 리캡 알림 주기: 기본은 매달, 고른 주기를 저장하고 답한다. 모르는 주기는 400, 로그인 전에는 401", async () => {
  assert.deepEqual((await call("GET", "/api/me/listening/recap-announce")).json, { cadence: "month" });
  assert.equal((await call("PUT", "/api/me/listening/recap-announce", { cadence: "weekly" })).status, 400);
  assert.equal((await call("PUT", "/api/me/listening/recap-announce", {})).status, 400);
  assert.deepEqual((await call("PUT", "/api/me/listening/recap-announce", { cadence: "year" })).json, { cadence: "year" });
  assert.equal(userSettings.recapAnnounceOf("u1"), "year");
  assert.deepEqual((await call("PUT", "/api/me/listening/recap-announce", { cadence: "month" })).json, { cadence: "month" });
  user = null;
  try {
    assert.equal((await call("PUT", "/api/me/listening/recap-announce", { cadence: "off" })).status, 401);
  } finally {
    user = { id: "u1", username: "사용자" };
  }
});

test("최근 들은 기록은 해당 사용자의 것만, 최근 것부터 나눠서. 서버 이름과 길이를 붙인다", async () => {
  await call("PUT", "/api/me/listening", { action: "on", agreed: true });
  const base = Date.now() + 10_000;
  for (let i = 0; i < 32; i++) put("u1", `r${i}`, base + i * 1000, i === 31 ? "gone" : "g1");
  userSettings.setListening("u-else", { on: true, deletedAt: null });
  put("u-else", "else", base + 100_000);

  const first = await call("GET", "/api/me/listening/recent");
  const plays = first.json.plays as Array<Record<string, unknown>>;
  assert.equal(plays.length, 30);
  assert.equal(first.json.more, true);
  assert.deepEqual([plays[0]?.playId, plays[0]?.guildName, plays[1]?.guildName, plays[1]?.lengthMs, plays[1]?.togetherMs, plays[1]?.mine], ["r31", null, "우리 서버", 200_000, 500, true]);
  assert.ok(!plays.some((p) => p.playId === "else"), "다른 사람의 기록은 없다");

  const second = await call("GET", `/api/me/listening/recent?before=${String(first.json.next)}`);
  assert.deepEqual(
    (second.json.plays as Array<{ playId: string }>).map((p) => p.playId),
    ["r1", "r0"],
  );
  assert.equal(second.json.more, false);
});

test("내 통계: 기간이 없으면 최근 4주, 알 수 없는 기간과 숫자가 아닌 서버는 400. 들은 서버에 이름을 붙인다", async () => {
  assert.equal((await call("GET", "/api/me/listening/stats?period=decade")).status, 400);
  assert.equal((await call("GET", "/api/me/listening/stats?guild=abc")).status, 400);
  const r = await call("GET", "/api/me/listening/stats");
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.period, r.json.recording, typeof r.json.timeZone], ["weeks4", true, "string"]);
  const stats = r.json.stats as { summary: { plays: number } };
  assert.ok(stats.summary.plays >= 32, "앞의 테스트가 남긴 이 사람의 기록");
  const named = (r.json.guilds as Array<{ id: string; name: string | null }>).sort((a, b) => (a.id < b.id ? -1 : 1));
  assert.deepEqual(named, [
    { id: "g1", name: "우리 서버" },
    { id: "gone", name: null },
  ]);
  const one = await call("GET", "/api/me/listening/stats?period=all&guild=1");
  assert.deepEqual([one.status, (one.json.stats as { summary: { plays: number } }).summary.plays], [200, 0]);
});

test("리캡 그림 대신 받기: 그 사람의 표로만 받고(아니면 404), 받지 못하면 502, 받으면 브라우저에만 남는 JPEG", async () => {
  const art = "https://phinf.pstatic.net/recap/art.png";
  const get = (token: string) => fetch(`${baseUrl(server)}/api/me/listening/art/${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(3000) });
  recapArt.useFetch(() =>
    sharp({ create: { width: 20, height: 20, channels: 3, background: { r: 10, g: 120, b: 200 } } })
      .png()
      .toBuffer(),
  );
  assert.equal((await get("말이 안 되는 표")).status, 404);
  assert.equal((await get(recapArt.tokenOf("u2", art))).status, 404, "다른 사람의 표");
  const ok = await get(recapArt.tokenOf("u1", art));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/jpeg");
  assert.match(ok.headers.get("cache-control") ?? "", /private/);
  assert.deepEqual([...new Uint8Array(await ok.arrayBuffer()).subarray(0, 2)], [0xff, 0xd8]);
  recapArt.useFetch(() => Promise.reject(new Error("socket hang up")));
  assert.equal((await get(recapArt.tokenOf("u1", "https://phinf.pstatic.net/recap/gone.png"))).status, 502);
  user = null;
  try {
    assert.equal((await get(recapArt.tokenOf("u1", art))).status, 401);
  } finally {
    user = { id: "u1", username: "사용자" };
  }
});
