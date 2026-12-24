// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/routes/admin.ts: 봇 운영자 API 통합 테스트(상태, 서버 목록, 나가기, 재배포, 공지, 설정 문서, AI 보조, 다시 시작, 실시간 로그).
// 실 라우터와 가짜 클라이언트. 서버 설정은 임시 DB, 명령 등록 요청과 배포 해시 경로는 배포 함수에 넘긴다(실 배포, 운영 DB 없음).

// 봇 운영자 판정은 세션에 굳은 값이 아니라 요청마다 config.dashboard.ownerId와 대조한다.
// dotenv는 이미 설정된 process.env를 덮지 않으므로 .env가 있어도 이 값이 이긴다.
process.env.OWNER_ID = "owner";

const { listenForFetch, baseUrl } = await import("../helpers/listen.ts");
import { plain, rule, type RuleProblem } from "../../src/rules/rule-problem.ts";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { Player } from "../../src/player/player.ts";
import { asText, type LogText } from "../../src/infra/log/log-text.ts";
import type { PutCommands } from "../../src/app/command-loader.ts";
import type { AdminGuilds, AdminStatus, BroadcastReply } from "../../src/dashboard/contract/admin.ts";
import type { PlayerStream } from "../../src/dashboard/player-stream.ts";
import { fake, fakeBot } from "../helpers/fake.ts";
import { signedInAs, requestJson, detailsOf, type ProblemReply } from "../helpers/dashboard.ts";
import type { Exec } from "../../src/sources/ytdlp-spawn.ts";

const { bodyLimit } = await import("../../src/dashboard/body-limit.ts");
const { deployCommands } = await import("../../src/app/command-loader.ts");
const { adminRouter } = await import("../../src/dashboard/routes/admin.ts");
const { aiLogRouter } = await import("../../src/dashboard/routes/ai-log.ts");
const autoplaySources = await import("../../src/autoplay/sources/index.ts");
const { useFetch } = await import("../../src/autoplay/sources/http.ts");
const assist = await import("../../src/autoplay/assist/index.ts");
const documents = await import("../../src/config/documents.ts");
const { useDocument, useDefaultDocuments } = await import("../helpers/config-docs.ts");
const secrets = await import("../../src/store/secrets.ts");
const aiKeys = await import("../../src/store/ai-keys.ts");
const logSink = (await import("../../src/infra/log/sink.ts")).default;
const config = (await import("../../src/config/index.ts")).default;
const { BOT_VERSION } = await import("../../src/infra/version.ts");
const { MAX_DEPTH } = await import("../../src/media/encode-pool.ts");

/** 거절, 확인 응답의 필드. 경로마다 읽는 필드가 더 있으면 호출할 때 형식을 적는다 */
type Reply = ProblemReply & { success?: boolean };

// 재배포 경로가 운영 배포 해시(database/deployed-commands.json)을 기록하지 않도록 임시 경로로
const HASH_PATH = path.join(os.tmpdir(), `musicbot-cmd-hash-${process.pid}.json`);
after(() => fs.rmSync(HASH_PATH, { force: true }));

// 서버 설정은 진짜를 임시 DB로(공지 발송이 봇 채널을 읽는다)
const { openTempStore } = await import("../helpers/temp-store.ts");
const store = openTempStore("dashboard-admin-");
after(() => store.close());
// 모델이 받는 필드는 모델 프로필이 안다(테스트용 레지스트리 사본)
const { useModelInfo } = await import("../helpers/model-info.ts");
useModelInfo({ dir: store.dir, profiles: true });

import express from "express";
import { useAppId } from "../../src/infra/app-id.ts";
useAppId("123456789012345678"); // 기동이 봇 토큰으로 읽어 넣는 앱 ID

// ── 가짜 디스코드 클라이언트 ─────────────────────────────────
function makeSendableChannel(id: string) {
  const ch = {
    id,
    position: 0,
    sent: [] as { embeds: unknown[] }[],
    isTextBased: () => true,
    isThread: () => false,
    send: async (payload: { embeds: unknown[] }) => ch.sent.push(payload),
    permissionsFor: () => ({ has: () => true }),
  };
  return ch;
}

function makeGuild(id: string, name: string, { leaveError = null as Error | null } = {}) {
  const botChannel = makeSendableChannel(`bc-${id}`);
  const g = {
    id,
    name,
    memberCount: 42,
    botChannel,
    leftCount: 0,
    iconURL: () => null,
    systemChannel: null,
    // 운영자는 AlphaGuild에만 있다(봇 상태의 플레이어 줄)
    // 운영자의 서버 목록은 이 테스트에 없다(토큰 없는 세션). 멤버 표시는 멤버 캐시로
    members: { me: {}, cache: new Map(id === "100" ? [["owner", {}]] : []), fetch: async (userId: string) => (id === "100" ? { id: userId } : Promise.reject(new Error("Unknown Member"))) },
    channels: {
      cache: new Map([[botChannel.id, botChannel]]),
    },
    leave: async () => {
      if (leaveError) throw leaveError;
      g.leftCount++;
    },
  };
  return g;
}

const g1 = makeGuild("100", "AlphaGuild");
const g2 = makeGuild("200", "BetaGuild");
const gStuck = makeGuild("300", "StuckGuild", { leaveError: new Error("Cannot leave") });

const playerG1 = {
  guild: g1,
  disposed: [] as unknown[],
  queue: [{ title: "q1" }],
  currentTrack: { title: "playing" },
  async dispose(o: unknown) {
    this.disposed.push(o);
  },
};

const client = {
  isReady: () => true,
  user: { tag: "TestBot#1", id: "bot1" },
  ws: { ping: 42, status: 0 },
  guilds: {
    cache: new Map([
      [g1.id, g1],
      [g2.id, g2],
      [gStuck.id, gStuck],
    ]),
  },
};
const players = new Map([[g1.id, fake<Player>(playerG1)]]);
const panels = {
  endedPlayers: [] as unknown[],
  // 전용 채널이 있는 서버만 알림 채널이 있다(고르는 차례는 test/ui/now-playing-panel.test.ts가 본다)
  async noticeChannel(guild: ReturnType<typeof makeGuild>) {
    return guild.id === "300" ? null : guild.botChannel;
  },
  async drawEndedPanel(player: unknown) {
    this.endedPlayers.push(player);
  },
};

// ── 앱 구성 ──────────────────────────────────────────────────
let currentUser: object | null;
let server: Server;
let base: string;
let adminApp: express.Express;

before(async () => {
  currentUser = { id: "owner", username: "owner" };
  const app = express();
  adminApp = app;
  app.use(bodyLimit()); // 실제 서버와 같은 상한을 쓴다
  app.use(signedInAs(() => currentUser));
  app.locals.restart = null; // 실행기 없이 켰다(다시 시작 테스트가 바꾼다)
  app.locals.bot = fakeBot({ client, players, panels });
  app.locals.stream = fake<PlayerStream>({ subs: new Set([{}, {}]) });
  // 재배포 버튼 경로. 등록 요청은 받은 명령 이름을 그대로 반환한다(디스코드가 반환하는 필드 중 이름만)
  const put = fake<PutCommands>(async (_route: string, body: { name: string }[]) => body.map((c) => ({ name: c.name })));
  // 등록을 건너뛰는 경로도 실제로 읽지 않게 읽기 가짜를 넘긴다
  app.locals.deployCommands = (options) => deployCommands({ ...options, hashPath: HASH_PATH, put, get: async () => [] });
  app.use("/api/admin", adminRouter);
  app.use("/api/admin/ai", aiLogRouter);
  server = await listenForFetch(app);
  base = baseUrl(server);
});

after(() => server.close());

const req = <T = Reply>(method: string, urlPath: string, body?: unknown) => requestJson<T>(base, method, urlPath, body);

// ── 인가 ─────────────────────────────────────────────────────

test("requireOwner: 비로그인 401 / 운영자 아님 403", async () => {
  currentUser = null;
  assert.equal((await req("GET", "/api/admin/status")).status, 401);

  currentUser = { id: "u1" };
  assert.equal((await req("GET", "/api/admin/status")).status, 403);

  currentUser = { id: "owner", username: "owner" };
});

// 세션의 isAdmin으로 인가하면 OWNER_ID를 바꿔도 SQLite에 남은 이전 운영자 세션이 계속 통과한다.
test("requireOwner: 구버전 세션의 isAdmin=true는 인가에 쓰이지 않는다", async () => {
  currentUser = { id: "former-owner", username: "이전 운영자", isAdmin: true };
  assert.equal((await req("GET", "/api/admin/status")).status, 403);

  currentUser = { id: "owner", username: "owner", isAdmin: false };
  assert.equal((await req("GET", "/api/admin/status")).status, 200, "현재 OWNER_ID면 세션 값과 무관하게 통과");

  currentUser = { id: "owner", username: "owner" };
});

// ── 상태 / 서버 목록 ─────────────────────────────────────────

test("운영자 패널의 보기 설정: 처음엔 고급 설정 보기가 꺼져 있고, 켜면 설정 문서(panel)에 남아 다음 읽기도 켜진 채, 모양이 틀리면 거절", async () => {
  documents._use("panel");
  assert.deepEqual((await req("GET", "/api/admin/panel")).json, { advanced: false });
  assert.deepEqual((await req("PUT", "/api/admin/panel", { advanced: true })).json, { advanced: true });
  assert.deepEqual(documents.get("panel"), { advanced: true });
  assert.deepEqual((await req("GET", "/api/admin/panel")).json, { advanced: true }, "다른 기기로 열어도 같다");
  assert.equal((await req("PUT", "/api/admin/panel", { advanced: "yes" })).status, 400);
  currentUser = { id: "u1" };
  assert.equal((await req("PUT", "/api/admin/panel", { advanced: false })).status, 403, "운영자만");
  currentUser = { id: "owner", username: "owner" };
  documents._use("panel");
});

test("연령 제한 콘텐츠: 처음엔 꺼짐, 켜면 설정 문서(age-content)에 켠 때와 함께 남고, 같은 값은 때를 바꾸지 않는다, 모양이 틀리면 거절", async () => {
  documents._use("age-content");
  assert.deepEqual((await req("GET", "/api/admin/age-content")).json, { enabled: false, changedAt: null });
  const on = (await req<{ enabled: boolean; changedAt: number }>("PUT", "/api/admin/age-content", { enabled: true })).json;
  assert.equal(on.enabled, true);
  assert.ok(Math.abs(on.changedAt - Date.now()) < 5000);
  assert.deepEqual(documents.get("age-content"), on);
  assert.deepEqual((await req("PUT", "/api/admin/age-content", { enabled: true })).json, on, "이미 켜져 있으면 그대로");
  assert.equal((await req("PUT", "/api/admin/age-content", { enabled: 1 })).status, 400);
  currentUser = { id: "u1" };
  assert.equal((await req("PUT", "/api/admin/age-content", { enabled: false })).status, 403, "운영자만");
  currentUser = { id: "owner", username: "owner" };
  documents._use("age-content");
});

test("GET status: 봇/노드/시스템 상태 형태", async () => {
  const r = await req<AdminStatus>("GET", "/api/admin/status");
  assert.equal(r.status, 200);
  assert.equal(r.json.bot.tag, "TestBot#1");
  assert.equal(r.json.bot.guilds, 3);
  assert.ok(Number.isInteger(r.json.bot.uptime), "업타임은 초(화면이 /system과 같은 말로 바꾼다)");
  assert.ok(Math.abs(r.json.bot.startedAt + r.json.bot.uptime * 1000 - Date.now()) < 5000, "시작 시각 = 지금 - 업타임");
  assert.equal(r.json.bot.version, BOT_VERSION);
  assert.deepEqual([r.json.bot.reconnects, r.json.bot.retryAttempt], [0, null], "끊긴 적 없음");
  assert.equal(r.json.activePlayers, 1);
  assert.equal(typeof r.json.node.version, "string");
  assert.ok(r.json.node.memory.heapLimit > r.json.node.memory.heapUsed, "heap 한도(MB)");
  assert.equal(typeof r.json.system.cpus, "number");
  assert.equal(typeof r.json.system.cpuModel, "string");
  assert.ok(r.json.system.uptime > 0, "운영체제가 켜진 뒤의 초");
  assert.deepEqual(Object.keys(r.json.cpu).sort(), ["bot", "system"]);
  assert.deepEqual(Object.keys(r.json.loop).sort(), ["max", "p99"]);
  assert.equal(r.json.history.stepMs, 15_000);
  assert.equal(r.json.links[0].id, "discord", "연결 줄");
  assert.equal(r.json.storage.cache.maxFiles, config.cache.maxFiles, "저장공간");
  assert.deepEqual([r.json.env.pid, r.json.env.dashboardClients, r.json.env.commands.count], [process.pid, 2, 0], "환경: 대시보드 연결 수, 켜진 명령 수");
  assert.deepEqual(Object.keys(r.json.download).sort(), ["active", "bytesPerSec", "todayBytes"]);
  assert.deepEqual(Object.keys(r.json.upload).sort(), ["bot", "dashboard", "system", "todayBytes", "voice"]);
  assert.equal(typeof r.json.recent.warn, "number");
  // 인코딩 워커: 띄우지 않았으면 워커 없이 상한만
  assert.deepEqual({ ...r.json.encoding, max: 0 }, { max: 0, maxDepth: MAX_DEPTH, quota: r.json.encoding.quota, sessions: 0, late: 0, deaths: 0, workers: [] });
  assert.ok(r.json.encoding.max >= 1);
  // 플레이어 줄: 소리가 붙지 않았으면 곡 없이 대기, 대기열 곡 수, 보는 운영자가 멤버인지
  // 쿼리가 없으면 화면의 처음 값(재생 중, 일시정지만)이라 곡 없이 대기는 개수에만 든다
  assert.deepEqual(r.json.players, { voiceConnections: 0, queued: 1, listeners: 0, counts: { playing: 0, paused: 0, idle: 1 }, matched: 0, from: 0, rows: [] });
  const idle = await req<AdminStatus>("GET", "/api/admin/status?states=idle");
  assert.deepEqual(idle.json.players.rows, [{ guildId: "100", name: "AlphaGuild", icon: null, member: true, state: "idle", title: null, artist: null, position: 0, duration: 0, isLive: false, listeners: 0, queued: 1 }]);
  const { ytdlp, ...processes } = r.json.processes;
  assert.deepEqual(processes, { total: 0, byLabel: [], memMb: 0, stray: [], strayMore: 0, from: 0, rows: [] });
  // yt-dlp 줄: 도는 것, 기다리는 것 없이 크기만, 지난 1시간 추출 수
  assert.deepEqual([ytdlp.lookup.running, ytdlp.lookup.waiting, ytdlp.background.running, ytdlp.background.waiting], [0, 0, 0, 0]);
  assert.ok(ytdlp.lookup.size >= 2 && ytdlp.lookup.size <= 8, `곡 찾기 줄 ${ytdlp.lookup.size}`);
  assert.ok(ytdlp.background.size >= 2 && ytdlp.background.size <= 4, `다운로드 줄 ${ytdlp.background.size}`);
  assert.deepEqual([ytdlp.extractedLastHour, ytdlp.nearLimit, ytdlp.reused, ytdlp.missed], [0, false, 0, 0]);
  // 로그 뷰어의 레벨 토글 초기 상태가 이 값을 따른다. 없으면 서버가 debug를 안 보내는데도
  // DEBUG 알약이 켜진 채로 시작해, 아무것도 안 나오는 필터가 켜져 있는 것처럼 보인다.
  assert.ok(["trace", "debug", "info", "warn", "error", "fatal"].includes(r.json.logLevel), `logLevel=${r.json.logLevel}`);
});

test("GET guilds: 참가 서버 목록 + 재생 여부, 쿼리로 필터링된 구간만", async () => {
  const r = await req<AdminGuilds>("GET", "/api/admin/guilds");
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.total, r.json.playing, r.json.matched, r.json.from, r.json.guilds.length], [3, 1, 3, 0, 3]);
  const alpha = r.json.guilds.find((g) => g.id === "100");
  assert.ok(alpha);
  assert.equal(alpha.name, "AlphaGuild");
  assert.equal(alpha.memberCount, 42);
  assert.equal(alpha.hasPlayer, true);
  assert.equal(r.json.guilds.find((g) => g.id === "200")?.hasPlayer, false);
  const playing = await req<AdminGuilds>("GET", "/api/admin/guilds?playing=1&guilds=5,10");
  assert.deepEqual([playing.json.total, playing.json.matched, playing.json.from, playing.json.guilds.map((g) => g.id)], [3, 1, 0, ["100"]], "재생 중만, 시작이 넘치면 당긴다");
});

// ── 서버 나가기 ──────────────────────────────────────────────

test("POST leave: 재생 중 서버는 플레이어를 버리고(세션 삭제, 끝난 패널) 나간다", async () => {
  const r = await req<{ name: string }>("POST", "/api/admin/guilds/100/leave");
  assert.equal(r.status, 200);
  assert.equal(r.json.name, "AlphaGuild");
  assert.equal(g1.leftCount, 1);
  const disposed = (playerG1.disposed as Array<{ reason: LogText }>).map((one) => ({ ...one, event: one.reason.event, reason: asText(one.reason) }));
  assert.deepEqual(disposed, [{ reason: "운영자 패널에서 서버 나가기", event: "dashboard.operatorLeaveReason", session: "remove", panel: "disconnected", end: "operator-leave" }]);
});

test("POST leave: 플레이어 없는 서버도 정상", async () => {
  const r = await req("POST", "/api/admin/guilds/200/leave");
  assert.equal(r.status, 200);
  assert.equal(g2.leftCount, 1);
});

test("POST leave: 없는 서버 404 / leave 실패 502", async () => {
  assert.equal((await req("POST", "/api/admin/guilds/999/leave")).status, 404);

  const r = await req("POST", "/api/admin/guilds/300/leave");
  assert.deepEqual([r.status, r.json.code, r.json.detail, r.json.errors?.[0]?.code, r.json.errors?.[0]?.rule?.code], [502, "leave-guild-failed", undefined, "leave-guild-failed", "plain"]);
  assert.ok(detailsOf(r.json).includes("Cannot leave"));
});

// ── 커맨드 재배포 ────────────────────────────────────────────

test("POST redeploy-commands: 등록 요청이 받으면 성공 응답", async () => {
  const r = await req<{ success: boolean; count: number; scope: string }>("POST", "/api/admin/redeploy-commands");
  assert.equal(r.status, 200);
  assert.equal(r.json.success, true);
  assert.ok(r.json.count > 0);
  assert.ok(["guild", "global"].includes(r.json.scope));
});

test("POST redeploy-commands: 거절되면 502, 운영자용 원문 필드에 디스코드 메시지와 기동 로그와 같은 원인 안내", async () => {
  const { withConfig } = await import("../helpers/config.ts");
  const before = adminApp.locals.deployCommands;
  const rejected = fake<PutCommands>(async () => Promise.reject(Object.assign(new Error("Missing Access"), { code: 50001 })));
  adminApp.locals.deployCommands = (options) => withConfig({ discord: { guildId: "112233445566778899" } }, () => deployCommands({ ...options, hashPath: HASH_PATH, put: rejected, get: async () => [] }));
  try {
    const r = await req<ProblemReply & { discordCode: number }>("POST", "/api/admin/redeploy-commands");
    assert.equal(r.status, 502);
    assert.equal(r.json.discordCode, 50001);
    assert.deepEqual(r.json.errors?.[0]?.rule, { code: "plain", params: { text: "Missing Access" } });
    const [message, hint] = detailsOf(r.json).split("\n");
    assert.equal(message, "Missing Access");
    assert.match(hint, /^GUILD_ID 서버\(112233445566778899\)에 봇이 없음\. /);
  } finally {
    adminApp.locals.deployCommands = before;
  }
});

// ── 전체 공지 ────────────────────────────────────────────────

test("POST broadcast: 빈 내용 400", async () => {
  const r = await req("POST", "/api/admin/broadcast", { message: "   " });
  assert.equal(r.status, 400);
});

test("POST broadcast: 앱 이모지를 보낼 글로 바꾼 뒤 검사한다(없는 이모지만 있으면 빈 공지)", async () => {
  const r = await req("POST", "/api/admin/broadcast", { message: " <:gone:999999999999999999> " });
  assert.equal(r.status, 400);
  assert.equal(r.json.code, "announce-empty");
});

// message가 객체여도 500(TypeError)이 아니라 검증 오류로 응답한다.
test("POST broadcast: 문자열, 길이, 종류를 검증한다", async () => {
  for (const body of [{ message: { evil: 1 } }, { message: 42 }, {}]) {
    const r = await req("POST", "/api/admin/broadcast", body);
    assert.equal(r.status, 400, JSON.stringify(body));
  }

  const tooLong = await req("POST", "/api/admin/broadcast", { message: "가".repeat(4097) });
  assert.equal(tooLong.status, 400, "embed description 상한(4096)");
  assert.deepEqual([tooLong.json.code, (tooLong.json as { max?: number }).max], ["announce-too-long", 4096]);

  const badType = await req("POST", "/api/admin/broadcast", { message: "안내", type: "없는종류" });
  assert.equal(badType.status, 400, "모르는 종류를 info로 조용히 바꾸지 않는다");

  const ok = await req("POST", "/api/admin/broadcast", { message: "가".repeat(4096) });
  assert.equal(ok.status, 200, "상한 경계는 통과");
});

test("POST broadcast: 한 곳도 못 보내면 성공으로 응답하지 않는다", async () => {
  const guilds = client.guilds.cache;
  client.guilds.cache = new Map(); // 보낼 서버가 없는 상태
  try {
    const r = await req<ProblemReply & { sentCount: number; totalCount: number }>("POST", "/api/admin/broadcast", { message: "아무도 못 받음" });
    assert.deepEqual([r.status, r.json.code, r.json.sentCount, r.json.totalCount], [409, "announce-no-guilds", 0, 0]);
  } finally {
    client.guilds.cache = guilds;
  }
});

test("POST broadcast: 서버마다 알림 채널에 보내고, 채널이 없는 서버는 실패로 센다", async () => {
  for (const g of [g1, g2, gStuck]) g.botChannel.sent.length = 0;

  const r = await req<BroadcastReply>("POST", "/api/admin/broadcast", { message: "점검 안내", type: "maintenance" });
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.success, r.json.sent, r.json.failed, r.json.total, r.json.partial], [true, 2, 1, 3, true]);
  assert.equal(gStuck.botChannel.sent.length, 0);
  assert.equal(g1.botChannel.sent.length, 1);
  assert.equal(g1.botChannel.sent[0].embeds.length, 1);
  // 공지 색은 ANNOUNCE_STYLE: 점검은 경고(노랑)
  assert.equal((g1.botChannel.sent[0].embeds[0] as { toJSON(): { color?: number } }).toJSON().color, 0xfee75c);
});

// ── 설정 문서 (장르, 상태 문구, AI 설정, 프롬프트) ────────────────────────────────
//
// 봇 전체 동작을 바꾸는 경로다. 권한이 새면 가장 크게 새므로 비운영자 차단을 먼저 잠근다.
// 문서는 메모리에만 둔다(저장소를 붙이지 않는다). 함께 쓰기의 트랜잭션은 test/config/documents.test.ts가 본다.

/** 장르 설정을 읽은 응답 */
type GenresConfig = { data: { genres: Record<string, { sources: { type: string; keywords: string[] }[] }> }; revision: number };

/** 지금 저장 번호로 문서를 저장한다(화면이 읽은 뒤 저장하는 것과 같다) */
async function putDoc<T = Reply>(name: string, data: unknown) {
  const current = await req<{ revision: number }>("GET", `/api/admin/config/${name}`);
  return req<T & Reply>("PUT", `/api/admin/config/${name}`, { data, revision: current.json.revision });
}

/** AI 설정과 프롬프트를 지금 저장 번호로 함께 저장한다 */
async function putAi<T = Reply>(data: unknown, sections?: unknown) {
  const current = await req<{ revision: number }>("GET", "/api/admin/config/ai");
  return req<T & Reply>("PUT", "/api/admin/ai/settings", { data, sections, revision: current.json.revision });
}

before(() => {
  useDocument("genres", { defaults: { prefetchCount: 1 }, genres: { 팝: { sources: [{ type: "keyword", keywords: ["pop music"] }] } } });
  useDocument("ai", { provider: "off", baseUrl: "http://127.0.0.1:11434/v1", model: "gemma3n:e2b" });
  // 키는 비밀 표에 프로바이더마다 따로 있다. 대시보드로는 값이 나가지 않는다
  secrets._useKey(Buffer.alloc(32, 6).toString("base64"));
  aiKeys.put("openai", "sk-test-only", assist.keyBinding({ provider: "openai" }));
});

after(() => {
  secrets._useKey();
  useDefaultDocuments();
});

test("설정: 운영자가 아니면 읽지도 쓰지도 못한다", async () => {
  currentUser = { id: "u1" };
  assert.equal((await req("GET", "/api/admin/config/genres")).status, 403);
  assert.equal((await req("PUT", "/api/admin/config/genres", { data: { genres: {} }, revision: 0 })).status, 403);
  currentUser = { id: "owner", username: "owner" };
});

test("설정: 모르는 이름은 404", async () => {
  assert.equal((await req("GET", "/api/admin/config/secrets")).status, 404);
  assert.equal((await req("PUT", "/api/admin/config/secrets", { data: {}, revision: 0 })).status, 404);
});

test("설정: 기본값을 읽는다(저장하지 않는다). 운영자만, 모르는 이름은 404", async () => {
  const before = (await req<{ revision: number }>("GET", "/api/admin/config/genres")).json.revision;
  const { status, json } = await req<{ name: string; data: Record<string, unknown> }>("GET", "/api/admin/config/genres/default");
  assert.equal(status, 200);
  assert.deepEqual(json.data, documents.defaultOf("genres"));
  assert.equal((await req<{ revision: number }>("GET", "/api/admin/config/genres")).json.revision, before, "저장 번호가 그대로");
  assert.equal((await req("GET", "/api/admin/config/secrets/default")).status, 404);
  currentUser = { id: "someone", username: "someone" };
  assert.equal((await req("GET", "/api/admin/config/genres/default")).status, 403);
  currentUser = { id: "owner", username: "owner" };
});

test("설정: 읽으면 현재 값과 저장 번호가 온다", async () => {
  const { status, json } = await req<GenresConfig>("GET", "/api/admin/config/genres");
  assert.equal(status, 200);
  assert.deepEqual(json.data.genres.팝.sources, [{ type: "keyword", keywords: ["pop music"] }]);
  assert.equal(json.revision, documents.revisionOf("genres"));
});

test("설정: 저장하면 값이 바뀌고 저장 번호가 오른다", async () => {
  const { json: before } = await req<GenresConfig>("GET", "/api/admin/config/genres");
  before.data.genres.팝.sources[0].keywords = ["pop music", "top pop"];

  const { status, json } = await req<{ revision: number }>("PUT", "/api/admin/config/genres", { data: before.data, revision: before.revision });
  assert.equal(status, 200);
  assert.equal(json.revision, before.revision + 1);
  assert.deepEqual((documents.get("genres") as GenresConfig["data"]).genres.팝.sources[0].keywords, ["pop music", "top pop"]);
});

test("설정: 저장할 때 출처 주소의 추적 쿼리를 버리고, 응답에도 다듬은 값이 온다", async () => {
  const kept = structuredClone(documents.get("genres"));
  const doc = { defaults: { prefetchCount: 1 }, genres: { 팝: { sources: [{ type: "spotify", url: "https://open.spotify.com/playlist/AAA?si=share" }] } } };
  const { status, json } = await putDoc<{ data: { genres: { 팝: { sources: { url: string }[] } } } }>("genres", doc);
  assert.equal(status, 200);
  assert.equal(json.data.genres.팝.sources[0].url, "https://open.spotify.com/playlist/AAA");
  assert.equal((documents.get("genres") as { genres: { 팝: { sources: { url: string }[] } } }).genres.팝.sources[0].url, "https://open.spotify.com/playlist/AAA");
  assert.equal((await putDoc("genres", kept)).status, 200);
});

// 두 탭, 두 사람이 같은 문서를 고치면 나중 저장이 앞 저장을 모르고 덮는다. 읽은 번호가 낡았으면 거절한다
test("설정: 읽은 뒤 그사이 저장됐으면 409 config-changed, 문서는 그대로", async () => {
  const { json: read } = await req<GenresConfig>("GET", "/api/admin/config/genres");
  assert.equal((await putDoc("genres", read.data)).status, 200, "다른 탭이 먼저 저장했다");
  const kept = structuredClone(documents.get("genres"));

  const stale = await req("PUT", "/api/admin/config/genres", { data: read.data, revision: read.revision });
  assert.deepEqual([stale.status, stale.json.code], [409, "config-changed"]);
  assert.deepEqual(documents.get("genres"), kept);
});

// 봇이 그 설정으로 돌기 때문에 깨진 값을 남기느니 거절한다.
test("설정: 쓸 수 없는 값은 저장 전에 거절한다", async () => {
  const kept = structuredClone(documents.get("genres"));
  const bad = { defaults: {}, genres: { "  ": { sources: [{ type: "keyword", keywords: [] }] } } };
  const { status, json } = await putDoc("genres", bad);
  assert.deepEqual([status, json.code], [400, "config-invalid"]);
  assert.ok((json.errors ?? []).length >= 2, "무엇이 문제인지 모두 알려준다");
  assert.deepEqual(documents.get("genres"), kept, "거절된 저장은 문서를 건드리지 않는다");
});

test("설정: 내용이나 저장 번호가 없으면 400", async () => {
  assert.equal((await req("PUT", "/api/admin/config/genres", {})).status, 400);
  assert.equal((await req("PUT", "/api/admin/config/genres", { data: documents.get("genres") })).status, 400);
});

// ── 소스 편집기 자동완성 ─────────────────────────────────────────────────────

test("자동완성: 받을 수 있는 종류, 필드, 검색어만 저쪽에 묻고, 저쪽이 실패하면 502", async () => {
  const asked: URL[] = [];
  let down = false;
  useFetch(
    fake<typeof fetch>(async (input: string | URL | Request) => {
      asked.push(new URL(String(input)));
      if (down) return { ok: false, status: 503, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ items: [{ name: "rock" }] }) };
    }),
  );
  try {
    const ask = (q: string) => req<{ items?: unknown[]; error?: string }>("GET", `/api/admin/source-suggest?${q}`);
    assert.equal((await ask("type=lastfm&field=tags&q=a")).status, 400, "VocaDB 계열만");
    assert.equal((await ask("type=vocadb&field=songTypes&q=a")).status, 400, "태그와 가수 필드만");
    assert.equal((await ask("type=vocadb&field=tags&q=%20%20")).status, 400, "빈 검색어");
    assert.equal((await ask(`type=vocadb&field=tags&q=${"a".repeat(101)}`)).status, 400, "너무 긴 검색어");
    assert.equal(asked.length, 0, "막은 요청은 저쪽에 가지 않는다");

    const ok = await ask("type=vocadb&field=tags&q=%E3%83%AD%E3%83%83");
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json.items, [{ value: "rock" }]);

    down = true;
    assert.equal((await ask("type=vocadb&field=tags&q=rock")).status, 502);
  } finally {
    useFetch(null);
  }
});

// ── 소스 종류 목록 ────────────────────────────────────────────────────────

// 편집기가 그릴 표는 서버가 준다. 화면이 목록을 따로 들면 소스를 더할 때 한쪽만 고치게 된다.
test("소스 종류: 무엇을 받고 지금 쓸 수 있는지까지 알려준다", async () => {
  // 방영 연도 범위는 평소 AnimeThemes에서 조회한다. 테스트는 바깥에 나가지 않게 미리 채운다
  autoplaySources._seedYearRange({ min: 1963, max: 2026 });
  const { status, json } = await req<{ types: Awaited<ReturnType<typeof autoplaySources.catalog>> }>("GET", "/api/admin/source-types");
  assert.equal(status, 200);

  const types = json.types;
  const byType = Object.fromEntries(types.map((t) => [t.type, t]));
  assert.ok(types.length >= 9, "소스 종류가 다 와야 한다");
  const fieldOf = (type: string, key: string) => {
    const field = byType[type]?.fields.find((f) => f.key === key);
    assert.ok(field, `${type}.${key}`);
    return field;
  };

  // 이름은 내부 코드명이 아니라 그 서비스 표기로
  assert.equal(byType.lbradio.label, "ListenBrainz Radio");
  assert.equal(byType.vocadb.label, "VocaDB");

  // 곡이 많을 때 선택하는 범위. 화면이 "상위 n곡 중에서"를 채운 필드에 따라 계산한다
  assert.deepEqual(byType.vocadb.window, { depth: 30_000, narrow: ["artists", "artistTypes"], narrowDepth: 2000 });
  assert.equal(byType.keyword.window, null);
  // 입력하는 동안 후보를 받는 필드. 화면이 이걸 보고 자동완성을 켠다
  assert.equal(fieldOf("vocadb", "artists").suggest, "artists");
  assert.equal(fieldOf("vocadb", "excludeTags").suggest, "tags");

  // 키가 필요한 것은 무엇이 필요한지 밝힌다(화면이 "키 없음"을 표시한다)
  assert.equal(byType.lbradio.needs, "LISTENBRAINZ_TOKEN");
  assert.equal(byType.keyword.needs, null, "키워드는 키가 필요 없다");
  assert.equal(typeof byType.keyword.usable, "boolean");

  // 필수 필드는 need에서 끌어온다. 화면이 따로 적지 않는다
  assert.equal(fieldOf("keyword", "keywords").required, true);
  assert.equal(fieldOf("youtube", "url").required, true);
  // "둘 중 하나"는 따로 알려 준다
  assert.deepEqual(byType.lbradio.either, [["tags", "prompt"]]);

  // 선택할 값이 정해진 필드는 목록을 같이 준다. 보일 말과 API 값이 다를 수 있어 짝으로 준다
  const media = fieldOf("animethemes", "mediaFormat");
  assert.equal(media.kind, "enumList");
  assert.ok(
    media.options?.some((o) => o.value === "TV Short"),
    "매체 목록에 TV Short가 있어야 한다",
  );
  // 계절 이름 대신 분기로 보여주되, 값은 저쪽 이름 그대로 나가야 한다
  const season = fieldOf("animethemes", "season");
  assert.deepEqual(
    season.options?.map((o) => o.value),
    ["Winter", "Spring", "Summer", "Fall"],
  );
  (season.options ?? []).forEach((one, i) => assert.ok(one.label.startsWith(`${i + 1}분기`), `${one.value} → ${one.label}`));

  // 구간 슬라이더는 선택할 수 있는 양 끝을 서버가 알려 준다. 화면이 올해로 추산하지 않는다
  const year = fieldOf("animethemes", "yearFrom");
  assert.equal(year.kind, "range");
  assert.equal(year.to, "yearTo");
  assert.ok(year.min !== undefined && year.max !== undefined && year.min > 1900 && year.max >= year.min);

  // VocaDB 계열 사이트라도 받는 값이 달라 사이트마다 받는 것만 준다
  const songTypes = (type: string) => fieldOf(type, "songTypes").options?.map((o) => o.value) ?? [];
  assert.ok(songTypes("touhoudb").includes("Arrangement"), "동방은 어레인지를 받는다");
  assert.ok(!songTypes("vocadb").includes("Arrangement"), "보카로는 어레인지를 받지 않는다");
  assert.ok(!byType.touhoudb.fields.some((f) => f.key === "artistTypes"), "동방에는 분류 자체가 없다");
});

// ── AI 보조 ───────────────────────────────────────────────────────────────

// 판정 테스트는 보기 곡이 아니라 진짜 곡으로 테스트한다. 링크 조회는 아무것도 안 보낸다.
test("AI 보조: 유튜브 주소로 후보를 읽는다", async () => {
  const bad = await req<{ candidates: { error?: RuleProblem }[] }>("POST", "/api/admin/ai/judge/lookup", { urls: ["https://example.com/노래"] });
  assert.equal(bad.status, 200);
  assert.deepEqual(bad.json.candidates[0].error, rule("ai-cand-not-youtube"), "못 읽은 줄도 왜 안 됐는지 알려 준다");
  // 읽다 예외를 던진 줄은 yt-dlp 원문이 아니라 그 종류의 안내 제목
  // 맨 위에서 불러오면 테스트 준비보다 먼저 설정을 읽어 다른 테스트가 403이 된다
  const { useExec } = await import("../../src/sources/ytdlp-spawn.ts");
  useExec((() => Promise.reject(Object.assign(new Error("exit 1"), { stderr: "ERROR: [youtube] zzzzzzzzzzz: Video unavailable", exitCode: 1 }))) as unknown as Exec);
  try {
    const gone = await req<{ candidates: { error?: RuleProblem }[] }>("POST", "/api/admin/ai/judge/lookup", { urls: ["https://www.youtube.com/watch?v=zzzzzzzzzzz"] });
    assert.deepEqual(gone.json.candidates[0].error, plain("접근할 수 없거나 존재하지 않는 영상이에요!"));
  } finally {
    useExec(null);
  }

  assert.equal((await req("POST", "/api/admin/ai/judge/lookup", { urls: [] })).status, 400);
  assert.equal((await req("POST", "/api/admin/ai/judge/lookup", { urls: new Array(21).fill("https://youtu.be/x") })).status, 400, "한 번에 20개까지");
});

// 목록 형식, 장르를 고치면 조회를 다시 하지 않고 줄만 다시 그린다.
test("AI 보조: 후보를 프롬프트에 적히는 줄로 그린다", async () => {
  const cands = [
    { url: "a", error: "못 읽음" },
    { url: "b", title: "노래", durationSec: 245 },
  ];
  const got = await req<{ lines: string[] }>("POST", "/api/admin/ai/judge/lines", { candidates: cands, genre: "재즈", list: { lineFormat: "{{index}}. {{title}} ({{duration::m}}분, {{genre}})" } });
  assert.equal(got.status, 200);
  assert.deepEqual(got.json.lines, ["1. 노래 (4분, 재즈)"], "못 읽은 것은 빼고 번호는 남은 것만 센다");

  assert.deepEqual((await req<{ lines: string[] }>("POST", "/api/admin/ai/judge/lines", { candidates: [] })).json.lines, []);
});

// 조회를 안 하고 눌러도 무엇이 나가는지는 보여야 해서 보기 곡으로 돌린다.
test("AI 보조: 선택한 후보가 없으면 보기 곡으로 판정한다", async () => {
  const got = await req<{ body: unknown }>("POST", "/api/admin/ai/judge/run", { candidates: [{ url: "x", error: "못 읽음" }], data: { provider: "off" } });
  assert.equal(got.status, 200);
  assert.ok(got.json.body, "요청은 만들어진다");
});

// 로어북을 붙인 프롬프트는 32kb를 넘으므로 프롬프트가 오가는 경로만 본문 상한이 넓다.
test("AI 보조: 긴 프롬프트도 받는다", async () => {
  // 32kb를 훌쩍 넘는 띄어 쓴 글. 공백 없는 긴 글은 토큰 세기(tik)가 수십 초 걸려 세기 상한에 걸린다
  const long = "가나다 ".repeat(15000);

  const counted = await req<{ total: number }>("POST", "/api/admin/ai/tokens", { provider: "off", model: "", texts: [long] });
  assert.equal(counted.status, 200, "토큰 세기는 긴 글을 받아야 한다");
  assert.ok(counted.json.total > 1000);

  const saved = await putPrompt([{ role: "user", text: `${long} {{list}}` }]);
  assert.equal(saved.status, 200, "저장도 마찬가지다(AI 설정과 한 요청)");

  const other = await putDoc("ai", { provider: "off", extra: long });
  assert.equal(other.status, 413, "딴 길은 여전히 32kb에서 막힌다");
});

/** 그 모델이 받는 필드를 조회한 응답 */
type ModelFields = { known: boolean; fields: { key: string; path: string; widget: string; enum: { value: string }[] }[]; models: unknown[] };

// 값이 본문 어디로 가는지는 모델 프로필이 안다. 화면이 베껴 두면 한쪽만 고치게 된다.
test("AI 보조: 그 모델이 받는 필드를 알려 준다", async () => {
  const { status, json } = await req<ModelFields>("GET", "/api/admin/ai/fields?provider=anthropic&model=claude-opus-5");
  assert.equal(status, 200);
  assert.equal(json.known, true);

  const effort = json.fields.find((f) => f.key === "effort");
  assert.ok(effort);
  assert.equal(effort.path, "output_config.effort", "경로는 본문 맨 위부터다");
  assert.equal(effort.widget, "select", "위젯도 프로필이 정한다");
  assert.ok(effort.enum.some((e) => e.value === "max"));

  assert.ok(json.models.length > 5, "그 프로바이더가 아는 모델 목록도 준다");
});

test("AI 보조: 프로필이 없는 프로바이더, 모델은 빈 손으로", async () => {
  const local = await req<ModelFields>("GET", "/api/admin/ai/fields?provider=ollama&model=gemma3n:e2b");
  assert.equal(local.json.known, false, "로컬은 프로필이 없다");
  assert.deepEqual(local.json.fields, []);

  const unknown = await req<ModelFields>("GET", "/api/admin/ai/fields?provider=anthropic&model=없는모델");
  assert.equal(unknown.json.known, false);
  assert.deepEqual(unknown.json.fields, [], "모르는 모델이라고 예외를 던지지 않는다");
  assert.ok(unknown.json.models.length > 0, "모델 목록은 그대로 준다");
});

test("AI 보조: 비용 계산에 쓸 가격을 아는 모델인지 알려 준다", async () => {
  const priced = async (provider: string, model: string) => (await req<{ priced: boolean }>("GET", `/api/admin/ai/fields?provider=${provider}&model=${model}`)).json.priced;
  assert.equal(await priced("ollama", "gemma3n:e2b"), true, "로컬은 비용이 들지 않는다");
  assert.equal(await priced("custom", "m"), false);
  assert.equal(await priced("anthropic", "claude-opus-5"), false, "가격표에 없으면 모른다");
});

// 키는 비밀 표에 있고 화면으로 내려가면 안 된다. XSS 하나로 새어 나가는 곳이다.
test("AI 보조: 키 값은 내려보내지 않고 있는지만 알려 준다", async () => {
  const { status, json } = await req<{ hasKey: Record<string, boolean>; defaultSections: unknown; settingDefaults: Record<string, unknown> }>("GET", "/api/admin/ai/state");
  // 비운 입력란이 쓰는 값. 화면이 흐리게 보여 준다
  assert.equal(json.settingDefaults.retries, 2);
  assert.deepEqual(json.settingDefaults.retryStatus, [408, 409, 429, 500, 502, 503, 504, 529]);
  assert.equal(status, 200);
  assert.equal(typeof json.hasKey, "object");
  assert.equal(json.hasKey.openai, true, "키를 적어 둔 프로바이더는 있음");
  assert.equal(json.hasKey.groq, false, "안 적은 것은 없음");
  assert.ok(!("apiKey" in json), "값을 담으면 안 된다");
  // 기본 프롬프트는 서버가 준다. 화면이 따로 베껴 두면 한쪽만 고치게 된다
  assert.deepEqual(json.defaultSections, assist.DEFAULT_SECTIONS);

  const body = JSON.stringify(json);
  for (const secret of [process.env.AI_API_KEY, process.env.DISCORD_TOKEN, process.env.CLIENT_SECRET].filter((v): v is string => Boolean(v))) {
    assert.ok(!body.includes(secret), "응답에 비밀이 섞였다");
  }
});

test("AI 보조: 운영자만 본다", async () => {
  currentUser = { id: "u1" };
  assert.equal((await req("GET", "/api/admin/ai/state")).status, 403);
  assert.equal((await req("GET", "/api/admin/ai/fields?provider=anthropic")).status, 403);
  assert.equal((await req("POST", "/api/admin/ai/models", { data: {} })).status, 403);
  assert.equal((await req("POST", "/api/admin/ai/ping", { data: {} })).status, 403);
  assert.equal((await req("GET", "/api/admin/ai/prompt")).status, 403);
  currentUser = { id: "owner", username: "owner" };
});

/** 키를 저장한 응답. 값이 아니라 상태만 */
type Keys = { hasKey: Record<string, boolean>; keyState: Record<string, string> };

// 키는 쓰기 전용이다. 운영자 세션이 털려도 덮어쓰기에 그치고 읽어 갈 수는 없어야 한다.
test("AI 키: 넣을 수는 있어도 되읽을 수는 없다", async () => {
  const saved = await req<Keys>("PUT", "/api/admin/ai/keys", { keys: { groq: "sk-groq-새키" } });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.hasKey.groq, true);
  assert.equal(saved.json.hasKey.openai, true, "적어 보내지 않은 필드는 그대로 둔다");
  assert.ok(!JSON.stringify(saved.json).includes("sk-groq-새키"), "응답에 값이 실리면 안 된다");

  // 비밀 표에는 들어갔다(평문은 끝 네 글자뿐이라 값으로는 찾지 않는다)
  assert.equal(aiKeys.stateOf("groq", assist.keyBinding({ provider: "groq" })), "ok");

  // 어느 통로로도 값이 돌아나오지 않는다
  const state = await req("GET", "/api/admin/ai/state");
  assert.ok(!JSON.stringify(state.json).includes("sk-groq-새키"));

  // 빈 값이면 삭제한다
  assert.equal((await req<Keys>("PUT", "/api/admin/ai/keys", { keys: { groq: "" } })).json.hasKey.groq, false);

  // 모르는 이름, 키를 안 쓰는 프로바이더는 받지 않는다
  assert.equal((await req("PUT", "/api/admin/ai/keys", { keys: { 엉뚱한것: "x" } })).status, 400);
  assert.equal((await req("PUT", "/api/admin/ai/keys", { keys: { ollama: "x" } })).status, 400);

  assert.equal((await req("PUT", "/api/admin/ai/keys", {})).status, 400);
  currentUser = { id: "u1" };
  assert.equal((await req("PUT", "/api/admin/ai/keys", { keys: {} })).status, 403);
  currentUser = { id: "owner", username: "owner" };
});

// 키는 화면이 지금 입력해 둔 주소, 리전에 묶인다. 저장된 설정이 다른 곳을 가리키면 "다시 넣어야 함"으로 보인다
test("AI 키: 버텍스는 JSON 내용만, 묶을 주소가 없으면 거절, 저장된 설정과 다른 곳에 묶였으면 moved", async () => {
  const account = JSON.stringify({ client_email: "bot@p.iam.gserviceaccount.com", private_key: "-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n" });
  const asPath = await req<ProblemReply>("PUT", "/api/admin/ai/keys", { keys: { vertex: "C:/keys/sa.json" }, data: { provider: "vertex" } });
  assert.equal(asPath.status, 400);
  assert.match(detailsOf(asPath.json), /JSON 내용/);
  const noKey = await req<ProblemReply>("PUT", "/api/admin/ai/keys", { keys: { vertex: '{"client_email":"bot@p.iam.gserviceaccount.com"}' }, data: { provider: "vertex" } });
  assert.equal(noKey.status, 400);
  assert.match(detailsOf(noKey.json), /private_key/, "쓸 때 읽는 것과 같은 검사로 저장 전에 거절한다");

  const saved = await req<Keys>("PUT", "/api/admin/ai/keys", { keys: { vertex: account }, data: { provider: "vertex", location: "us-central1" } });
  assert.equal(saved.json.keyState.vertex, "ok", "화면의 리전으로 보면 쓸 수 있다");
  const state = await req<Keys>("GET", "/api/admin/ai/state");
  assert.equal(state.json.keyState.vertex, "moved", "저장된 설정(리전을 안 적음 = global)으로는 쓸 수 없다");
  assert.equal(state.json.hasKey.vertex, false);

  assert.equal((await req("PUT", "/api/admin/ai/keys", { keys: { custom: "sk-x-123456789" }, data: { provider: "custom" } })).status, 400, "custom은 주소가 있어야 묶는다");
  await req("PUT", "/api/admin/ai/keys", { keys: { vertex: "" } });
});

// 넣기, 삭제는 로그인한 지 10분 안이어야 한다(훔친 로그인 쿠키로 키를 교체하지 못하게)
test("AI 키: 로그인한 지 오래됐으면 reauth-required", async () => {
  const app = express();
  app.use(bodyLimit());
  app.use((reqq, _res, next) => {
    reqq.session = fake<typeof reqq.session>({ user: { id: "owner", username: "owner" }, loginAt: Date.now() - 11 * 60_000 });
    next();
  });
  app.use("/api/admin", adminRouter);
  const late = await listenForFetch(app);
  try {
    const res = await requestJson<ProblemReply>(baseUrl(late), "PUT", "/api/admin/ai/keys", { keys: { groq: "sk-groq-늦은키" } });
    assert.equal(res.status, 403);
    assert.equal(res.json.code, "reauth-required");
    assert.equal(aiKeys.stateOf("groq", assist.keyBinding({ provider: "groq" })), "none");
  } finally {
    late.close();
  }
});

// 다시 시작은 실행기가 있을 때만. 응답을 보낸 뒤에 내린다(화면이 응답을 받아야 기다리기 시작한다)
test("다시 시작: 실행기 없이 켰으면 409, 있으면 202를 보낸 뒤 내리고 상태에 알린다", async () => {
  assert.equal((await req<{ env: { launcher: boolean } }>("GET", "/api/admin/status")).json.env.launcher, false);
  const none = await req("POST", "/api/admin/restart");
  assert.deepEqual([none.status, none.json.code], [409, "restart-unavailable"]);

  const asked: string[] = [];
  const announced: unknown[] = [];
  adminApp.locals.restart = (by, options) => void (asked.push(String(by)), announced.push(options?.announce));
  try {
    assert.equal((await req<{ env: { launcher: boolean } }>("GET", "/api/admin/status")).json.env.launcher, true);
    const ok = await req<{ restarting: boolean }>("POST", "/api/admin/restart");
    assert.deepEqual([ok.status, ok.json.restarting], [202, true]);
    assert.equal(asked.length, 1);
    assert.match(asked[0], /owner/, "누가 했는지 로그에 남긴다");
    // 공지는 announce가 true일 때만(그 밖의 값은 알리지 않는다)
    await req("POST", "/api/admin/restart", { announce: true });
    await req("POST", "/api/admin/restart", { announce: "true" });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(announced, [false, true, false]);
    asked.length = 1;

    currentUser = { id: "u1" };
    assert.equal((await req("POST", "/api/admin/restart")).status, 403);
    assert.equal(asked.length, 1);
  } finally {
    currentUser = { id: "owner", username: "owner" };
    adminApp.locals.restart = null;
  }
});

// 비밀값과 달리 최근 로그인을 보지 않는다
test("다시 시작: 로그인한 지 오래됐어도 된다", async () => {
  const asked: string[] = [];
  const app = express();
  app.use((reqq, _res, next) => {
    reqq.session = fake<typeof reqq.session>({ user: { id: "owner", username: "owner" }, loginAt: Date.now() - 11 * 60_000 });
    next();
  });
  app.locals.restart = (by) => void asked.push(String(by));
  app.use("/api/admin", adminRouter);
  const late = await listenForFetch(app);
  try {
    const res = await requestJson<ProblemReply>(baseUrl(late), "POST", "/api/admin/restart");
    assert.deepEqual([res.status, asked.length], [202, 1]);
  } finally {
    late.close();
  }
});

/** 프롬프트를 읽거나 쓴 응답 */
type Sections = { sections: { role: string; text: string }[] };

/** 프롬프트 저장. 지금 AI 설정을 그대로 함께 보낸다(화면의 저장과 같은 한 요청) */
async function putPrompt(sections: { role: string; text: string }[]) {
  return putAi<Sections>(documents.get("ai"), sections);
}

// 프롬프트는 설정과 딴 문서다(섹션 목록). /config/:name 통로를 안 탄다.
test("AI 프롬프트: 따로 읽고, 저장은 AI 설정과 한 요청", async () => {
  assert.equal((await req("PUT", "/api/admin/ai/prompt", { sections: [] })).status, 404, "프롬프트만 저장하는 경로는 없다");
  const saved = await putPrompt([
    { role: "system", text: "기준이다" },
    { role: "user", text: "{{list}}" },
  ]);
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.sections[0], { role: "system", text: "기준이다" });
  assert.deepEqual(documents.get("ai-prompt"), saved.json.sections);

  const read = await req<Sections>("GET", "/api/admin/ai/prompt");
  assert.deepEqual(read.json.sections, saved.json.sections, "읽은 것과 쓴 것이 같아야 한다");

  // 후보를 어디에도 안 넣으면 모델은 무엇을 판정할지 모른다
  const noList = await putPrompt([{ role: "system", text: "목록이 없다" }]);
  assert.equal(noList.status, 400);
  assert.match(detailsOf(noList.json), /\{\{list\}\}/);

  // 블록 안에 끝 표시가 또 나오면 보낼 때 섹션 경계가 깨진다
  const broken = await putPrompt([{ role: "user", text: "{{list}}<|im_end|>" }]);
  assert.equal(broken.status, 400);

  assert.equal((await putPrompt([{ role: "모름", text: "{{list}}" }])).status, 400);
});

// 화면의 저장 버튼 하나가 둘을 고친다. 반만 저장되면 설정과 프롬프트가 어긋난다
test("AI 설정과 프롬프트 한 번에: 둘 다 검사한 뒤 쓰고, 낡은 저장 번호면 아무것도 쓰지 않는다", async () => {
  type Both = { data: { model?: string }; sections: { role: string; text: string }[]; revision: number };
  const prompt = [{ role: "user", text: "{{list}} 판정" }];
  const ok = await putAi<Both>({ provider: "off", model: "한번에" }, prompt);
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.model, "한번에");
  assert.deepEqual(ok.json.sections, prompt);
  assert.equal(ok.json.revision, documents.revisionOf("ai"));
  const model = () => (documents.get("ai") as { model?: string }).model;
  assert.equal(model(), "한번에");

  // 프롬프트가 틀리면 아무것도 쓰지 않는다
  const bad = await putAi({ provider: "off", model: "안-써짐" }, [{ role: "user", text: "목록 없음" }]);
  assert.equal(bad.status, 400);
  assert.equal(model(), "한번에");

  // 다른 탭이 그사이 저장했다: 설정도 프롬프트도 그대로
  const stale = await req("PUT", "/api/admin/ai/settings", { data: { provider: "off", model: "덮임" }, sections: [{ role: "user", text: "{{list}} 덮임" }], revision: ok.json.revision - 1 });
  assert.deepEqual([stale.status, stale.json.code], [409, "config-changed"]);
  assert.equal(model(), "한번에");
  assert.deepEqual(documents.get("ai-prompt"), prompt);

  // 꺼 두면(enabled: false) 프롬프트의 {{list}} 플레이스홀더는 따지지 않는다. 섹션 경계가 깨질 글은 그래도 막는다
  const off = await putAi<Both>({ enabled: false, provider: "openai", model: "" }, [{ role: "user", text: "목록 없음" }]);
  assert.equal(off.status, 200);
  assert.deepEqual(off.json.sections, [{ role: "user", text: "목록 없음" }]);
  assert.equal((await putAi({ enabled: false }, [{ role: "user", text: "<|im_end|>" }])).status, 400);

  assert.equal((await putAi({ provider: "off" })).status, 400, "프롬프트가 없다");
  assert.equal((await req("PUT", "/api/admin/ai/settings", { data: { provider: "off" }, sections: prompt })).status, 400, "저장 번호가 없다");
  currentUser = { id: "u1" };
  assert.equal((await req("PUT", "/api/admin/ai/settings", { data: { provider: "off" }, sections: prompt, revision: 0 })).status, 403);
  currentUser = { id: "owner", username: "owner" };
});

// 저장한 가격이 요청 기록과 통계의 비용에 반영된다. 모델 대신 이 PC에 띄운 가짜 서버를 쓴다
test("AI 보조: 직접 입력한 가격으로 자동재생 판정과 유료 테스트의 비용을 기록하고 통계에 더한다", async () => {
  const llm = express();
  llm.post("/v1/chat/completions", (_req, res) => {
    res.json({ choices: [{ message: { content: '[{"n":1,"song":true,"fits":true}]' } }], usage: { prompt_tokens: 1000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 400 } } });
  });
  const llmServer = await listenForFetch(llm);
  const base = { provider: "custom", baseUrl: `${baseUrl(llmServer)}/v1`, model: "my/model", retries: 0 };
  const sections = [{ role: "user", text: "{{list}}" }];
  const judge = () => assist.filter([{ title: "곡", durationSec: 200 }], { genre: "rock" });
  type Logged = { entries: Array<{ source: string; model: string; costUsd: number | null }> };
  const latest = async () => {
    const [one] = (await req<Logged>("GET", "/api/admin/ai/logs?limit=1")).json.entries;
    return [one.source, one.costUsd];
  };
  try {
    // 가격이 없으면 가격 모름
    assert.equal((await putAi(base, sections)).status, 200);
    await judge();
    assert.deepEqual(await latest(), ["autoplay", null]);

    // (1000 - 400) * 2 + 400 * 0.5 + 100 * 10 = 2400 → 100만으로 나눈다
    const priced = { ...base, prices: { custom: { "my/model": { input: 2, output: 10, cached: 0.5 }, other: { input: 9, output: 9 } } } };
    const saved = await putAi<{ data: { prices: unknown } }>(priced, sections);
    assert.deepEqual(saved.json.data.prices, priced.prices);
    await judge();
    assert.deepEqual(await latest(), ["autoplay", 0.0024]);

    // 유료 테스트는 화면에 입력하고 아직 저장하지 않은 가격을 쓴다. 캐시 입력을 비우면 입력 가격이다: 1000 * 1 + 100 * 1
    await req("POST", "/api/admin/ai/ping", { data: { ...base, prices: { custom: { "my/model": { input: 1, output: 1 } } } } });
    assert.deepEqual(await latest(), ["ping", 0.0011]);

    // 앞의 가격 모름 한 건은 그대로 남는다
    const usage = await req<{ byModel: Array<{ model: string; requests: number; costUsd: number; unpriced: number }> }>("GET", "/api/admin/ai/usage?period=7");
    const row = usage.json.byModel.find((one) => one.model === "my/model");
    assert.ok(row);
    assert.deepEqual([row.requests, row.unpriced, Number(row.costUsd.toFixed(6))], [3, 1, 0.0035]);

    // 한쪽만 입력한 가격은 저장하지 않는다
    const half = await putAi({ ...base, prices: { custom: { "my/model": { input: 2 } } } }, sections);
    assert.equal(half.status, 400);
    assert.deepEqual((documents.get("ai") as { prices: unknown }).prices, priced.prices);
  } finally {
    llmServer.close();
    await putAi({ provider: "off" }, sections);
  }
});

// 켜 두었는데 주소가 비면 매번 실패하고 로그만 쌓인다. 저장 전에 막는다.
test("AI 보조 설정: 켤 때만 주소, 모델을 따진다", async () => {
  const ok = await putDoc("ai", { provider: "off", baseUrl: "", model: "" });
  assert.equal(ok.status, 200, "꺼 둔 설정이 반쯤 비어 있는 것은 문제가 아니다");

  const bad = await putDoc("ai", { provider: "custom", baseUrl: "", model: "" });
  assert.equal(bad.status, 400);
  assert.ok((bad.json.errors ?? []).length >= 2);

  // baseUrl은 custom일 때만 따진다. 나머지는 프로바이더에 박힌 주소로 간다
  const noUrl = await putDoc("ai", { provider: "openai", baseUrl: "", model: "gpt-5" });
  assert.equal(noUrl.status, 200);

  // 버텍스의 리전은 비우면 global이라 막지 않는다
  const noRegion = await putDoc("ai", { provider: "vertex", model: "gemini-3-pro" });
  assert.equal(noRegion.status, 200);

  const notUrl = await putDoc("ai", { provider: "custom", baseUrl: "127.0.0.1:11434", model: "m" });
  assert.equal(notUrl.status, 400, "http:// 로 시작해야 한다");

  const range = await putDoc("ai", { provider: "off", batchSize: 99 });
  assert.equal(range.status, 400);

  // 모르는 프로바이더로 저장되면 조용히 안 돈다
  assert.equal((await putDoc("ai", { provider: "anthropic" })).status, 400);

  // 켜고 끄기(enabled): 켜는데 프로바이더가 없으면 막고, 꺼 두면 덜 채운 필드가 있어도 저장한다
  const onWithout = await putDoc("ai", { provider: "off", enabled: true });
  assert.equal(onWithout.status, 400);
  assert.match(detailsOf(onWithout.json), /켜려면 프로바이더/);
  assert.equal((await putDoc("ai", { enabled: false, provider: "openai", model: "" })).status, 200);
  // 꺼 두었어도 비밀 헤더는 막는다(설정은 평문으로 남고 내보내기에도 담긴다)
  const offSecret = await putDoc("ai", { enabled: false, provider: "openai", extra: "header::Authorization=Bearer sk-몰래" });
  assert.equal(offSecret.status, 400);
  assert.match(detailsOf(offSecret.json), /비밀 헤더/);

  const saved = await putDoc<{ data: { promptNames: string[] } }>("ai", { provider: "openai", baseUrl: "http://127.0.0.1:11434/v1", model: "gemma3n:e2b", promptNames: ["기준", "목록"] });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.data.promptNames, ["기준", "목록"], "섹션 이름은 설정 쪽에 남는다");
});

// 나갈 요청을 만들어만 보고 보내지 않는다. 보내 보는 것(ping)과 구분하는 것이 이 엔드포인트의 요점이다.
test("AI 미리보기: 응답 필드가 없다", async () => {
  const { status, json } = await req<{ url: string; body: { messages: unknown } }>("POST", "/api/admin/ai/preview", { data: { provider: "custom", baseUrl: "http://127.0.0.1:1/v1", model: "m" } });
  assert.equal(status, 200);
  assert.equal(json.url, "http://127.0.0.1:1/v1/chat/completions");
  assert.ok(Array.isArray(json.body.messages));
  assert.ok(!("response" in json) && !("status" in json), "보내지 않았으니 응답이 없다");

  assert.equal((await req("POST", "/api/admin/ai/preview", {})).status, 400);
  currentUser = { id: "u1" };
  assert.equal((await req("POST", "/api/admin/ai/preview", { data: {} })).status, 403);
  currentUser = { id: "owner", username: "owner" };
});

test("소스 종류: 운영자만 볼 수 있다", async () => {
  currentUser = { id: "u1" };
  assert.equal((await req("GET", "/api/admin/source-types")).status, 403);
  currentUser = { id: "owner", username: "owner" };
});

// ── 실시간 로그(SSE) ──────────────────────────────────────────

// 연결을 열어 첫 청크만 읽고 닫는다
async function firstChunk(urlPath: string, headers: Record<string, string> = {}) {
  const ctl = new AbortController();
  const res = await fetch(base + urlPath, { headers, signal: ctl.signal });
  if (res.status !== 200) return { status: res.status, text: await res.text() };
  const reader = res.body!.getReader();
  let text = "";
  const until = Date.now() + 1000;
  while (!/data: /.test(text) && Date.now() < until) {
    const { value, done } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
  }
  ctl.abort();
  return { status: res.status, text };
}

test("GET logs/stream: 마지막으로 받은 줄 뒤부터 보낸다(?after=, Last-Event-ID). 상한을 넘으면 too-many-streams", async () => {
  currentUser = { id: "owner", username: "owner" };
  logSink.record({ level: 30, time: 1, msg: "앞 줄" });
  const mark = `${logSink.boot}.${logSink.lastId}`;
  logSink.record({ level: 30, time: 2, msg: "뒤 줄" });

  const byQuery = await firstChunk(`/api/admin/logs/stream?after=${mark}`);
  assert.equal(byQuery.status, 200);
  assert.match(byQuery.text, /뒤 줄/);
  assert.doesNotMatch(byQuery.text, /앞 줄/);
  const byHeader = await firstChunk("/api/admin/logs/stream?after=0.0", { "Last-Event-ID": mark });
  assert.doesNotMatch(byHeader.text, /앞 줄/, "브라우저가 담아 준 Last-Event-ID가 앞선다");

  const saved = config.dashboard.sse.maxPerUser;
  config.dashboard.sse.maxPerUser = 0;
  try {
    const over = await firstChunk("/api/admin/logs/stream");
    assert.equal(over.status, 429);
    assert.equal((JSON.parse(over.text) as { code: string }).code, "too-many-streams");
  } finally {
    config.dashboard.sse.maxPerUser = saved;
  }
});
