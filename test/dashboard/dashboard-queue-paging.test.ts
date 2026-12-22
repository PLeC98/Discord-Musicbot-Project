// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/routes/player.ts: 대기열을 구간으로 나눠 담는 경로.
// 큐 전체를 매 응답에 담지 않는다. 조작 응답도 상태를 통째로 담으므로,
// 화면이 펼쳐 둔 창(?queue=n)을 그대로 지켜주지 않으면 목록이 접힌다.

process.env.OWNER_ID = "owner";

const { listenForFetch, baseUrl } = await import("../helpers/listen.ts");
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { useDefaultDocuments, useDocument } from "../helpers/config-docs.ts";

const { openTempStore } = await import("../helpers/temp-store.ts");
const { createGuildsRouter } = await import("../../src/dashboard/routes/guilds.ts");
const { createPlayerStream } = await import("../../src/dashboard/player-stream.ts");
const store = openTempStore("queue-paging-");
after(() => store.close());

import express from "express";
import type { Server } from "node:http";
import type { Player } from "../../src/player/player.ts";
import { QUEUE_PAGE as PAGE, type PlayerRead as PlayerReply, type QueuePage as QueueReply } from "../../src/dashboard/contract/player.ts";
import { fakePlayer, fakeBot } from "../helpers/fake.ts";
import { signedInAs, requestJson } from "../helpers/dashboard.ts";

const GUILD_ID = "100";
const QUEUE_LEN = 257;

function makeTrack(title: string) {
  return { title, artist: "a", duration: 300, thumbnail: null, url: "u", platform: "youtube", requestedBy: null };
}

function makePlayer() {
  return fakePlayer({
    currentTrack: makeTrack("현재곡"),
    queue: Array.from({ length: QUEUE_LEN }, (_, i) => Object.defineProperty(makeTrack(`q${i}`), "entry", { value: i + 1, enumerable: false })),
    previousTracks: [],
    pause: { userPaused: false, heldBy: null },
    getCurrentTime: () => 0,
    removeFromQueue(tracks: unknown[]) {
      const gone = new Set(tracks);
      const removed = this.queue.filter((t: unknown) => gone.has(t));
      this.queue = this.queue.filter((t: unknown) => !gone.has(t));
      return removed;
    },
  });
}

let player: Player;
const guild = {
  id: GUILD_ID,
  name: "TestGuild",
  roles: { cache: new Map() },
  channels: { cache: new Map() },
  members: {
    // 그 서버의 서버 관리자(동일 음성 채널, DJ 판정을 건너뛴다). 운영자도 멤버여야 서버를 연다
    fetch: async (id: string) => ({ id, guild, permissions: { has: () => true }, isCommunicationDisabled: () => false, voice: { channel: null }, roles: { cache: new Map() } }),
    me: null,
  },
};
const client = {
  isReady: () => true,
  guilds: { cache: new Map([[GUILD_ID, guild]]) },
};
const players = new Map<string, Player>();
const panels = { updatePlaying: async () => {}, noticeChannel: async () => null };

let server: Server;
let base: string;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use(signedInAs(() => ({ id: "owner", username: "owner" })));
  app.locals.bot = fakeBot({ client, players, panels });
  app.use("/api/guilds", createGuildsRouter({ stream: createPlayerStream() }));
  server = await listenForFetch(app);
  base = baseUrl(server);
  player = makePlayer();
  players.set(GUILD_ID, player);
});

after(() => server.close());

const get = <T = PlayerReply>(urlPath: string, method = "GET") => requestJson<T>(base, method, urlPath, undefined, { timeoutMs: 3000 });

test("기본 응답은 한 구간만 담고 총 개수를 따로 알린다", async () => {
  const { status, json } = await get(`/api/guilds/${GUILD_ID}/player`);
  assert.equal(status, 200);
  assert.equal(json.queue.length, PAGE);
  assert.equal(json.queueTotal, QUEUE_LEN);
  assert.equal(json.queue[0].index, 0);
  // 툴팁에 "youtube" 대신 읽을 수 있는 이름이 뜬다. 브라우저는 src/platforms를 못 읽어 서버가 담아 준다
  assert.equal(json.queue[0].platform, "youtube", "출처는 ID만 담는다(이름은 화면에서 문구표로)");
});

test("자동재생을 쓸 수 있는지 담는다. 운영자가 껐으면 화면이 버튼을 두지 않는다", async () => {
  const ready = async () => (await get(`/api/guilds/${GUILD_ID}/player`)).json.autoplayReady;
  assert.equal(await ready(), true);
  useDocument("genres", { enabled: false, genres: {} });
  try {
    assert.equal(await ready(), false);
  } finally {
    useDefaultDocuments();
  }
});

test("?queue=n이면 펼쳐 둔 만큼 반환한다. 조작 응답도 같다", async () => {
  const { json } = await get(`/api/guilds/${GUILD_ID}/player?queue=150`);
  assert.equal(json.queue.length, 150);

  const removed = await requestJson<PlayerReply>(base, "POST", `/api/guilds/${GUILD_ID}/player/queue/remove?queue=150`, { entries: [1] }, { timeoutMs: 3000 });
  assert.equal(removed.status, 200);
  assert.equal(removed.json.queue.length, 150, "조작 응답이 첫 묶음으로 접히면 화면이 되감긴다");
  assert.equal(removed.json.queueTotal, QUEUE_LEN - 1);
});

test("창 크기는 상한을 넘지 못하고, 이상한 값은 기본값으로 떨어진다. 0은 대기열 없이(재생 바)", async () => {
  const huge = await get(`/api/guilds/${GUILD_ID}/player?queue=999999`);
  assert.equal(huge.json.queue.length, huge.json.queueTotal, "상한(1000)이 큐보다 크므로 전부");

  const none = await get(`/api/guilds/${GUILD_ID}/player?queue=0`);
  assert.equal(none.json.queue.length, 0);

  for (const bad of ["-5", "abc", "1.5"]) {
    const { json } = await get(`/api/guilds/${GUILD_ID}/player?queue=${bad}`);
    assert.equal(json.queue.length, PAGE, `?queue=${bad}`);
  }
});

test("더 보기는 이어지는 구간을 실제 위치와 함께 준다", async () => {
  const { status, json } = await get<QueueReply>(`/api/guilds/${GUILD_ID}/player/queue?offset=100&limit=100`);
  assert.equal(status, 200);
  assert.equal(json.items.length, 100);
  assert.equal(json.items[0].index, 100, "화면이 이 번호로 제거·이동을 요청한다");
  assert.equal(json.total, QUEUE_LEN - 1);

  const tail = await get<QueueReply>(`/api/guilds/${GUILD_ID}/player/queue?offset=200&limit=100`);
  assert.equal(tail.json.items.length, QUEUE_LEN - 1 - 200, "끝을 넘겨 요청해도 있는 만큼만");
});

test("더 보기의 잘못된 범위는 400", async () => {
  for (const q of ["offset=-1&limit=10", "offset=0&limit=0", "offset=0&limit=99999", "offset=abc&limit=10"]) {
    const { status } = await get(`/api/guilds/${GUILD_ID}/player/queue?${q}`);
    assert.equal(status, 400, q);
  }
});
