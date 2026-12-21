// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/player/voice-link.ts: 음성 연결 상태 기계. 전이 표의 행마다 테스트 하나.
// 음성 라이브러리의 joinVoiceChannel, entersState는 가짜로 넘기고, 연결의 전이는 가짜 연결에 stateChange를 쏘아 흉내 낸다.

import { test, beforeEach, afterEach } from "node:test";
import { beginShutdown, _resetShutdown } from "../../src/infra/shutdown-state.ts";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { VoiceConnectionStatus, VoiceConnectionDisconnectReason } from "@discordjs/voice";
import type { DiscordGatewayAdapterLibraryMethods } from "@discordjs/voice";
import { ChannelType, PermissionFlagsBits, Status, type VoiceBasedChannel } from "discord.js";
import { VoiceLink, type VoiceHost, type VoiceLib } from "../../src/player/voice-link.ts";
import { fake } from "../helpers/fake.ts";
import { inGuild, currentGuild } from "../../src/infra/guild-context.ts";
import { HOLD_MS } from "../../src/infra/voice-adapter.ts";
import sink from "../../src/infra/log/sink.ts";
import { writeAuditReason } from "../../src/player/events.ts";
import { testText } from "../helpers/log-text.ts";

// 가짜 연결. 파기한 방식, 구독한 것, 재연결한 곳을 적는다
class FakeConnection extends EventEmitter {
  // 게이트웨이로 보낸 것(참가, 나가기)
  sent: unknown[] = [];
  state: { status: string; reason?: number; closeCode?: number; adapter?: { sendPayload(p: unknown): boolean } } = { status: VoiceConnectionStatus.Signalling, adapter: { sendPayload: (p) => (this.sent.push(p), true) } };
  joinConfig = { selfDeaf: true, selfMute: false }; // 라이브러리 기본값
  rejoinAttempts = 0; // 라이브러리가 Ready 없이 자동으로 다시 참가한 횟수
  // 받아 둔 음성 서버 정보로 재연결한 횟수. serverInfo가 없으면 라이브러리처럼 아무것도 하지 않는다
  reattaches = 0;
  serverInfo = true;
  configureNetworking() {
    if (!this.serverInfo) return;
    this.reattaches++;
    this.state = { ...this.state, status: VoiceConnectionStatus.Connecting };
  }
  destroyed: Array<"leave" | "stay"> = [];
  subscribed: unknown[] = [];
  rejoins: unknown[] = [];
  destroy(adapterAvailable = true) {
    this.destroyed.push(adapterAvailable ? "leave" : "stay");
    this.state = { status: VoiceConnectionStatus.Destroyed };
  }
  subscribe(p: unknown) {
    this.subscribed.push(p);
  }
  rejoin(o: unknown) {
    this.rejoins.push(o);
  }
  // 라이브러리처럼 상태를 바꾸고 알린다
  to(status: string, extra: { reason?: number; closeCode?: number; networking?: EventEmitter } = {}) {
    const old = this.state;
    this.state = { status, ...extra };
    this.emit("stateChange", old, this.state);
  }
}

const joins: FakeConnection[] = [];
// 붙기(entersState Ready)의 결과. 테스트가 바꾼다: true면 붙고, false면 곧바로 예외를 던지고(네트워크 오류), "timeout"이면 제한 시간이 지난 것(AbortError), "pending"이면 끝나지 않는다
let joinWorks: Array<boolean | "timeout" | "pending"> = [];
const lib = fake<VoiceLib>({
  joinVoiceChannel: () => {
    const c = new FakeConnection();
    joins.push(c);
    return c;
  },
  entersState: async (connection: FakeConnection) => {
    const ok = joinWorks.length ? joinWorks.shift() : true;
    if (ok === "pending") return new Promise(() => {});
    if (ok === "timeout") throw Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
    if (!ok) throw new Error("Ready 안 옴");
    connection.state = { status: VoiceConnectionStatus.Ready };
    return connection;
  },
});

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
// 조건이 될 때까지 기다린다(시간에 기대면 부하에 따라 흔들린다). 상한을 넘으면 실패
async function until(ok: () => boolean, what: string, limitMs = 1000) {
  const end = Date.now() + limitMs;
  while (!ok()) {
    if (Date.now() > end) assert.fail(`${what}: ${limitMs}ms 안에 되지 않았다`);
    await sleep(2);
  }
}

// 테스트마다 만든 연결. 끝나면 정리해 남은 기다림, 복구가 다음 테스트에 끼어들지 않게 한다
const links: VoiceLink[] = [];

beforeEach(() => {
  joins.length = 0;
  joinWorks = [];
});
afterEach(() => {
  for (const link of links.splice(0)) link.stop();
});

// 플레이어 가짜와 음성 연결. 테스트는 steps로 무엇을 호출했는지 본다
// fetchAs: 디스코드에 채널을 조회했을 때의 응답(기본: 캐시에 있으면 있다). 오류면 예외를 던진다
// atDiscord: 디스코드에 봇의 음성 채널을 조회했을 때의 응답(기본: 캐시와 같다). 오류면 예외를 던진다
function setup({ channel = true, inChannel = "vc1" as string | null, track = true, fetchAs = null as ((id: string) => unknown) | null, atDiscord = undefined as string | null | Error | undefined } = {}) {
  const steps: string[] = [];
  // 억제 사유를 맞춘 때(붙음, 자동 재연결, 복구 끝). 다른 단계의 순서와 섞지 않는다
  const syncs: string[] = [];
  const channels = new Map<string, unknown>();
  if (channel) channels.set("vc1", { id: "vc1", isVoiceBased: () => true });
  channels.set("vc2", { id: "vc2", isVoiceBased: () => true });
  const me = { voice: { channelId: inChannel } };
  const fetch = async (id: string) => {
    if (!fetchAs) return channels.get(id) ?? null;
    const r = fetchAs(id);
    if (r instanceof Error) throw r;
    return r;
  };
  const player = {
    guild: {
      id: "g1",
      name: "서버",
      channels: { cache: channels, fetch },
      voiceAdapterCreator: () => ({}),
      members: { me },
      voiceStates: { fetch: async () => (atDiscord instanceof Error ? Promise.reject(atDiscord) : { channelId: atDiscord === undefined ? me.voice.channelId : atDiscord }) },
    },
    voiceChannel: { id: "vc1", name: "음성" } as { id: string; name?: string; type?: ChannelType },
    audioPlayer: { name: "audioPlayer" },
    connection: null as FakeConnection | null,
    currentTrack: track ? { title: "곡" } : null,
    async dispose(o: { reason: string; session: string; panel?: string; end?: string }) {
      steps.push(`dispose:${o.session}:${o.panel ?? "-"}:${o.end ?? "-"}`);
    },
    async onVoiceRecovered() {
      steps.push("resume");
    },
    syncHolds: () => void syncs.push("sync"),
    movedVoiceStatus: (from: string) => steps.push(`status-moved:${from}`),
    noticeStage: (code: string) => steps.push(`notice:${code}`),
  };
  const link = new VoiceLink(fake<VoiceHost>(player), lib);
  Object.assign(link, { waitStartMs: 10, waitReadyMs: 20, rejoinReplyMs: 5, recoveryRetryDelayMs: 1, attemptSpanMs: 1 });
  links.push(link);
  return { steps, syncs, player, link, me, channels, conn: () => player.connection as FakeConnection };
}

// 붙어 있는 연결 하나
async function ready(o: Parameters<typeof setup>[0] = {}) {
  const s = setup(o);
  await s.link.connect();
  return s;
}

// ── 붙기 ──

test("붙기: 새 연결을 만들어 오디오 플레이어를 구독시키고 Ready가 되면 ready", async () => {
  const { link, conn, player } = setup();
  assert.equal(await link.connect(), true);
  assert.equal(link.state, "ready");
  assert.deepEqual(conn().subscribed, [player.audioPlayer]);
  assert.equal(link.isAlive(), true);
});

test("붙기: Ready가 안 오면 연결을 파기하고 idle로 돌아가 예외를 던진다", async () => {
  const { link, player } = setup();
  joinWorks = [false];
  await assert.rejects(link.connect(), { code: "voice-failed" }, "호출부가 음성 접속 실패로 알리게");
  assert.equal(link.state, "idle");
  assert.equal(player.connection, null);
  assert.deepEqual(joins[0].destroyed, ["leave"]);
  assert.equal(link.isAlive(), false);
});

// ── 끊김과 기다림 ──

test("끊김: 라이브러리가 자동으로 재연결하면(Ready) 우리가 할 일은 없다", async () => {
  const { link, conn } = await ready();
  conn().to(VoiceConnectionStatus.Disconnected, { reason: VoiceConnectionDisconnectReason.EndpointRemoved });
  assert.equal(link.state, "waiting");
  conn().to(VoiceConnectionStatus.Ready);
  assert.equal(link.state, "ready");
  await sleep(40);
  assert.equal(link.state, "ready");
  assert.equal(joins.length, 1, "재연결하지 않았다");
});

test("끊김: 재연결을 시작했으면(Signalling, Connecting) Ready까지 조금 더 기다린다", async () => {
  const { link, conn } = await ready();
  conn().to(VoiceConnectionStatus.Disconnected, { reason: VoiceConnectionDisconnectReason.WebSocketClose, closeCode: 4014 });
  conn().to(VoiceConnectionStatus.Connecting);
  await sleep(15);
  assert.equal(link.state, "waiting", "처음 기다림(10ms)이 지나도 재연결 중이면 계속 기다린다");
  conn().to(VoiceConnectionStatus.Ready);
  assert.equal(link.state, "ready");
});

test("끊김이 연달아 와도 기다림은 하나다", async () => {
  const { link, conn } = await ready();
  conn().to(VoiceConnectionStatus.Disconnected, { reason: VoiceConnectionDisconnectReason.EndpointRemoved });
  const timer = link.waitTimer;
  conn().to(VoiceConnectionStatus.Disconnected, { reason: VoiceConnectionDisconnectReason.EndpointRemoved });
  assert.equal(link.waitTimer, timer, "새 기다림을 걸지 않는다");
  assert.equal(conn().listenerCount("stateChange"), 1, "리스너가 쌓이지 않는다");
});

test("끊김: 수동 해제면 아무것도 안 한다", async () => {
  const { link, conn } = await ready();
  conn().to(VoiceConnectionStatus.Disconnected, { reason: VoiceConnectionDisconnectReason.Manual });
  assert.equal(link.state, "ready");
});

test("기다려도 재연결되지 않으면: 봇이 채널에 있으면 재생 중이 아니어도 우리가 재연결한다", async () => {
  const { link, conn, steps } = await ready({ track: false });
  conn().to(VoiceConnectionStatus.Disconnected, { reason: VoiceConnectionDisconnectReason.AdapterUnavailable });
  await until(() => steps.length > 0, "재연결해 이어 틀기");
  assert.equal(link.state, "ready");
  assert.equal(conn().reattaches, 1, "받아 둔 음성 서버 정보로 재연결했다");
  assert.deepEqual(steps, ["resume"]);
});

test("기다려도 재연결되지 않았는데 봇이 채널에 없으면(퇴장 알림이 늦음) 강제 퇴장으로 버린다", async () => {
  const { link, conn, me, steps } = await ready();
  me.voice.channelId = null;
  conn().to(VoiceConnectionStatus.Disconnected, { reason: VoiceConnectionDisconnectReason.WebSocketClose, closeCode: 4014 });
  await until(() => steps.length > 0, "버리기");
  assert.deepEqual(steps, ["dispose:remove:disconnected:kicked"]);
  assert.equal(link.state, "closed");
  assert.equal(joins.length, 1, "재연결하지 않았다");
});

test("붙은 채 라이브러리가 다시 붙기 시작해도(Ready → Signalling, Connecting) 곧 Ready면 할 일이 없다(옮겨질 때)", async () => {
  for (const status of [VoiceConnectionStatus.Signalling, VoiceConnectionStatus.Connecting]) {
    joins.length = 0;
    const { link, conn, steps } = await ready();
    conn().to(status);
    assert.equal(link.state, "ready", "끊김으로 보지 않는다");
    conn().to(VoiceConnectionStatus.Ready);
    assert.equal(link.waitTimer, null, `${status}: 시간 한도를 푼다`);
    await sleep(40);
    assert.deepEqual(steps, []);
    assert.equal(conn().reattaches, 0, "재연결하지 않았다");
  }
});

test("붙은 채 라이브러리가 다시 붙기 시작해 시간 안에 Ready가 안 되면: 봇이 채널에 있으면 우리가 재연결, 없으면 강제 퇴장", async () => {
  const stuck = await ready();
  stuck.conn().to(VoiceConnectionStatus.Signalling);
  await until(() => stuck.steps.length > 0, "재연결해 이어 틀기");
  assert.deepEqual(stuck.steps, ["resume"]);
  assert.equal(stuck.conn().reattaches, 1, "받아 둔 음성 서버 정보로 다시 붙는다(서버 정보가 먼저 와 멈춘 것도 풀린다)");
  assert.equal(stuck.link.state, "ready");

  const gone = await ready();
  gone.me.voice.channelId = null;
  gone.conn().to(VoiceConnectionStatus.Connecting);
  await until(() => gone.steps.length > 0, "버리기");
  assert.deepEqual(gone.steps, ["dispose:remove:disconnected:kicked"]);
});

test("붙은 채 다시 붙기의 시간 한도는 하나이고, 끊김, 정리가 뒤따르면 그쪽이 맡는다", async () => {
  const { link, conn } = await ready();
  conn().to(VoiceConnectionStatus.Signalling);
  const deadline = link.libDeadline;
  assert.ok(deadline);
  await sleep(5);
  conn().to(VoiceConnectionStatus.Connecting);
  conn().to(VoiceConnectionStatus.Signalling);
  assert.equal(link.libDeadline, deadline, "Ready 없이 되풀이돼도 늘어나지 않는다");
  const timer = link.waitTimer;
  conn().to(VoiceConnectionStatus.Disconnected, { reason: VoiceConnectionDisconnectReason.AdapterUnavailable });
  assert.equal(link.state, "waiting", "끊김은 지금처럼 기다림으로");
  assert.notEqual(link.waitTimer, timer);

  const stopped = await ready();
  stopped.conn().to(VoiceConnectionStatus.Signalling);
  stopped.link.stop();
  await sleep(40);
  assert.deepEqual(stopped.steps, [], "멈춘 뒤에는 아무것도 안 한다");
});

test("음성 서버가 닫혀 라이브러리가 다시 참가하면(Signalling) 짧게만 기다리고 우리가 재연결한다. 재개하다 닫혀도 같다", async () => {
  for (const code of [1006, 4006]) {
    for (const resumed of [false, true]) {
      const s = await ready();
      s.link.waitReadyMs = 60_000;
      const net = new EventEmitter();
      s.conn().to(VoiceConnectionStatus.Ready, { networking: net });
      if (resumed) s.conn().to(VoiceConnectionStatus.Connecting, { networking: net });
      net.emit("close", code);
      s.conn().to(VoiceConnectionStatus.Signalling);
      await until(() => s.steps.length > 0, `${code} 재연결`);
      assert.deepEqual(s.steps, ["resume"]);
      assert.equal(s.conn().reattaches, 1);
    }
  }
});

test("짧게 기다리지 않는 때: 재개하거나 새 음성 서버에 붙는 중(Connecting), 재연결하지 말라는 닫힘(4021, 4022), 닫히지 않은 다시 참가", async () => {
  const lib = async (code: number | null, ...statuses: string[]) => {
    const s = await ready();
    s.link.waitReadyMs = 60_000;
    const net = new EventEmitter();
    s.conn().to(VoiceConnectionStatus.Ready, { networking: net });
    if (code) net.emit("close", code);
    for (const status of statuses) s.conn().to(status);
    await sleep(30);
    assert.deepEqual([s.link.state, s.conn().reattaches], ["ready", 0], `${code} ${statuses.join(" → ")}`);
  };
  await lib(null, VoiceConnectionStatus.Connecting);
  await lib(4021, VoiceConnectionStatus.Signalling);
  await lib(4022, VoiceConnectionStatus.Signalling);
  await lib(null, VoiceConnectionStatus.Signalling);
  await lib(4006, VoiceConnectionStatus.Signalling, VoiceConnectionStatus.Connecting); // 음성 서버 정보가 왔다
});

// ── 우리가 재연결하기 ──

test("파기됨, 오류: 붙어 있다가 파기되거나 오류가 나면 재연결하고 끊긴 위치에서 이어 튼다", async () => {
  const broken = await ready();
  broken.conn().to(VoiceConnectionStatus.Destroyed);
  await until(() => broken.steps.length > 0, "이어 틀기");
  assert.equal(broken.link.state, "ready");
  assert.deepEqual(broken.steps, ["resume"]);

  const failing = await ready();
  failing.conn().emit("error", new Error("Cannot perform IP discovery - socket closed"));
  await until(() => failing.steps.length > 0, "이어 틀기");
  assert.deepEqual(failing.steps, ["resume"]);
});

test("네트워크 오류는 오류 줄 없이 복구 시작 줄이 원인과 함께 남긴다. 중간 시도의 실패는 debug", async () => {
  const { link, conn } = await ready();
  joinWorks = [false, true];
  const from = sink.buffer.length;
  conn().emit("error", Object.assign(new Error("getaddrinfo ENOTFOUND x.discord.media"), { code: "ENOTFOUND" }));
  await until(() => link.state === "ready", "재연결");
  const lines = sink.buffer.slice(from).filter((e) => e.level !== "debug");
  assert.deepEqual(
    lines.map((e) => e.level),
    ["warn", "info"],
    "복구 시작과 복구 완료만",
  );
  assert.ok(lines[0].text.includes("네트워크 오류(getaddrinfo ENOTFOUND"));
});

test("재연결: 디스코드가 봇을 이 채널에 있다고 보거나 묻지 못하면, 새 참가 없이 받아 둔 음성 서버 정보로 재연결한다(같은 채널 참가에는 응답이 없다)", async () => {
  for (const atDiscord of ["vc1", Object.assign(new Error("getaddrinfo ENOTFOUND discord.com"), { code: "ENOTFOUND" })]) {
    joins.length = 0;
    const { link, conn } = await ready({ atDiscord });
    const old = conn();
    link.recover(testText("테스트"));
    await until(() => link.state === "ready", "재연결");
    assert.equal(conn(), old, "같은 연결");
    assert.equal(old.reattaches, 1);
    assert.deepEqual(old.destroyed, [], "나가기 요청을 보내지 않는다");
    assert.equal(joins.length, 1, "새로 참가하지 않는다");
  }
});

test("재연결: 디스코드가 봇을 채널에서 뺐거나 받아 둔 정보가 없으면, 옛 연결을 리스너를 떼고 파기한 뒤 새로 참가한다. 봇이 아직 채널에 있을 때만 나가기 요청을 보낸다. 옛 연결이 늦게 알린 것은 보지 않는다", async () => {
  for (const variant of ["빠짐", "정보 없음"]) {
    const { link, conn } = await ready(variant === "빠짐" ? { atDiscord: null } : {});
    const old = conn();
    old.serverInfo = variant !== "정보 없음";
    link.recover(testText("테스트"));
    await until(() => link.state === "ready", "재연결");
    assert.notEqual(conn(), old, variant);
    assert.deepEqual(old.destroyed, [variant === "빠짐" ? "stay" : "leave"], `${variant}: 채널에 있는 채로는 같은 채널 참가에 응답이 없다`);
    assert.equal(old.listenerCount("stateChange"), 0);
    old.emit("stateChange", { status: "ready" }, { status: VoiceConnectionStatus.Destroyed });
    await sleep(10);
    assert.equal(joins.length, 2, "옛 연결이 파기됐다고 또 재연결하지 않는다");
    joins.length = 0;
  }
});

test("재연결: 디스코드에 닿는데도 받아 둔 정보로 제한 시간 안에 못 붙으면(정보가 낡음) 남은 시도는 새로 참가한다. 곧바로 난 실패, 닿지 못한 실패는 세지 않는다. 다음 복구는 다시 받아 둔 정보부터", async () => {
  joins.length = 0;
  const flaky = await ready({ atDiscord: "vc1" });
  joinWorks = [false, true];
  flaky.link.recover(testText("테스트"));
  await until(() => flaky.link.state === "ready", "재연결");
  assert.equal(flaky.conn().reattaches, 2, "곧바로 난 실패(네트워크가 아직 불안정)는 정보가 낡은 것이 아니다");
  assert.equal(joins.length, 1);

  joins.length = 0;
  const known = await ready({ atDiscord: "vc1" });
  const old = known.conn();
  joinWorks = ["timeout", true];
  known.link.recover(testText("테스트"));
  await until(() => known.link.state === "ready", "재연결");
  assert.equal(old.reattaches, 1);
  assert.equal(joins.length, 2, "두 번째 시도는 새로 참가");
  assert.equal(known.link.reattachRefused, true);

  known.link.recover(testText("다음"));
  await until(() => known.link.state === "ready", "재연결");
  assert.equal(known.conn().reattaches, 1, "새 복구는 받아 둔 정보부터");

  joins.length = 0;
  const offline = await ready({ atDiscord: Object.assign(new Error("getaddrinfo ENOTFOUND discord.com"), { code: "ENOTFOUND" }) });
  joinWorks = ["timeout", true];
  offline.link.recover(testText("테스트"));
  await until(() => offline.link.state === "ready", "재연결");
  assert.equal(offline.conn().reattaches, 2, "닿지 못해 실패한 것은 정보를 버릴 이유가 아니다");
  assert.equal(joins.length, 1);
});

test("재연결: 받아 둔 정보를 음성 서버가 거절하면(4006) 제한 시간을 기다리지 않고 같은 시도에서 나갔다가 새로 참가한다. 그 나감 알림은 쫓겨난 것이 아니다", async () => {
  joins.length = 0;
  const s = await ready({ atDiscord: "vc1" });
  const old = s.conn();
  joinWorks = ["pending", "pending"];
  s.link.recover(testText("테스트"));
  await until(() => old.reattaches === 1, "받아 둔 정보로 재연결");
  const net = new EventEmitter();
  old.to(VoiceConnectionStatus.Connecting, { networking: net });
  net.emit("close", 4006);
  await until(() => joins.length === 2, "새로 참가");
  assert.equal(s.link.recoveryAttempts, 1);
  assert.deepEqual(old.destroyed, ["leave"]);
  assert.deepEqual(s.link.closeWaiters, []);
  assert.deepEqual(s.link.onBotState(state("vc1"), state(null)), { left: false, moved: false });
  assert.deepEqual([s.link.state, s.steps], ["recovering", []]);
});

test("재연결: 1006(코드 없이 끊김)과 재연결하지 말라는 닫힘(4014, 4021, 4022)은 받아 둔 정보의 거절로 보지 않는다", async () => {
  for (const code of [1006, 4014, 4021, 4022]) {
    joins.length = 0;
    const s = await ready({ atDiscord: "vc1" });
    joinWorks = ["pending"];
    s.link.recover(testText("테스트"));
    await until(() => s.conn().reattaches === 1, "받아 둔 정보로 재연결");
    const net = new EventEmitter();
    s.conn().to(VoiceConnectionStatus.Connecting, { networking: net });
    net.emit("close", code);
    await sleep(10);
    assert.deepEqual([joins.length, s.conn().destroyed, s.link.reattachRefused], [1, [], false], `${code}`);
  }
});

test("복구: 곧바로 실패한 시도도 한 시도만큼의 시간을 쓴다(네트워크가 끊긴 동안 시도를 다 써 버리지 않게)", async () => {
  const { link } = await ready();
  link.attemptSpanMs = 80;
  joinWorks = [false, true];
  const started = Date.now();
  link.recover(testText("테스트"));
  await until(() => link.state === "ready", "재연결");
  assert.ok(Date.now() - started >= 70, `두 번째 시도까지 ${Date.now() - started}ms`);
});

test("복구는 한 번에 하나. 복구 중에 또 호출하면 아무것도 안 한다", async () => {
  const { link, conn } = await ready();
  joinWorks = [false, false, true];
  link.recover(testText("하나"));
  link.recover(testText("둘"));
  await until(() => link.state === "ready", "재연결");
  assert.equal(link.recoveryAttempts, 3, "한 복구가 세 번 시도했다(두 번째 호출이 새로 시작하지 않았다)");
  assert.equal(conn().reattaches, 3);
  assert.equal(link.state, "ready");
});

test("다섯 번 모두 실패하면 세션을 저장하고 버린다", async () => {
  const { link, steps } = await ready();
  joinWorks = [false, false, false, false, false];
  link.recover(testText("테스트"));
  await until(() => steps.length > 0, "포기하고 버리기");
  assert.deepEqual(steps, ["dispose:save:disconnected:voice-lost"]);
  assert.equal(link.state, "closed");
  assert.equal(link.isAlive(), false);
  assert.ok(link.lastRecoveryError, "포기 줄에 담을 마지막 시도의 원인이 있다");
});

// 시도가 끝날 때마다 게이트웨이 상태를 바꾼다. after[n]: n 회차가 끝난 뒤의 상태
function gatewayDuring(link: VoiceLink, player: { guild: object }, first: Status, after: Record<number, Status>) {
  const shard = { status: first };
  Object.assign(player.guild, { shard });
  const rejoin = link._rejoin.bind(link);
  link._rejoin = async (active) => {
    const joined = await rejoin(active);
    shard.status = after[link.recoveryAttempts] ?? shard.status;
    return joined;
  };
}

test("복구: 게이트웨이가 끊긴 동안의 실패는 세지 않고 계속한다. 끊김을 보면 앞서 센 실패도 지운다. 돌아온 뒤 다섯 번 실패하면 포기", async () => {
  const { link, player, steps } = await ready();
  // 1회차는 게이트웨이가 끊김을 알기 전(센다), 2 ~ 7회차는 끊긴 동안, 8회차부터 돌아옴
  gatewayDuring(link, player, Status.Ready, { 1: Status.Reconnecting, 4: Status.Resuming, 7: Status.Ready });
  joinWorks = Array(12).fill(false);
  const from = sink.buffer.length;
  link.recover(testText("테스트"));
  await until(() => steps.length > 0, "포기하고 버리기");
  assert.equal(link.recoveryAttempts, 12, "끊긴 동안 여섯 번, 앞서 센 한 번은 세지 않았다");
  assert.deepEqual(steps, ["dispose:save:disconnected:voice-lost"]);
  assert.equal(sink.buffer.slice(from).filter((e) => e.text.includes("게이트웨이 연결이 끊겨 있어")).length, 1, "세지 않는다는 줄은 한 번");

  const back = await ready();
  gatewayDuring(back.link, back.player, Status.Connecting, { 6: Status.Ready });
  joinWorks = [...Array(7).fill(false), true];
  back.link.recover(testText("테스트"));
  await until(() => back.steps.length > 0, "이어 틀기");
  assert.deepEqual(back.steps, ["resume"], "몇 분짜리 장애 뒤에도 게이트웨이가 돌아오면 붙는다");
  assert.equal(back.link.recoveryAttempts, 8);
});

test("복구: 게이트웨이가 다시 붙지 않는 닫힘(Disconnected)이면 지금처럼 센다", async () => {
  const { link, player, steps } = await ready();
  gatewayDuring(link, player, Status.Disconnected, {});
  joinWorks = Array(5).fill(false);
  link.recover(testText("테스트"));
  await until(() => steps.length > 0, "포기하고 버리기");
  assert.equal(link.recoveryAttempts, 5);
  assert.deepEqual(steps, ["dispose:save:disconnected:voice-lost"]);
});

test("복구 중에 채널이 사라졌으면 채널 사라짐으로 버린다", async () => {
  const { link, channels, steps } = await ready();
  channels.delete("vc1");
  link.recover(testText("테스트"));
  await until(() => steps.length > 0, "버리기");
  assert.deepEqual(steps, ["dispose:remove:disconnected:channel-gone"]);
});

test("복구 중에 정리하면 늦게 돌아온 성공이 상태를 건드리지 않는다", async () => {
  const { link, steps } = await ready();
  link.recover(testText("테스트"));
  link.release(testText("종료"));
  await sleep(10);
  assert.equal(link.state, "closed");
  assert.deepEqual(steps, []);
});

test("복구 중에 정리하면: 디스코드를 조회하는 사이 정리됐으면 새로 참가하지 않는다(아무도 치우지 않는 연결이 남지 않는다)", async () => {
  const { link, player } = await ready();
  let answer: ((voice: { channelId: string | null }) => void) | null = null;
  player.guild.voiceStates.fetch = () => new Promise((done) => (answer = done));
  link.recover(testText("테스트"));
  await until(() => answer !== null, "디스코드 조회");
  link.disconnect(testText("정리"));
  answer!({ channelId: null });
  await sleep(10);
  assert.equal(joins.length, 1, "새로 참가하지 않았다");
  assert.equal(player.connection, null);
  assert.equal(link.state, "closed");
});

// ── 게이트웨이: 봇 자신의 음성 상태 ──

const state = (channelId: string | null, extra: object = {}) => ({ channelId, serverMute: false, serverDeaf: false, suppress: false, channel: null, ...extra });

test("봇이 채널에서 빠졌다: 채널이 있으면 강제 퇴장, 없으면 채널 사라짐. 끝난 뒤에는 늦은 끊김을 보지 않는다", async () => {
  const kicked = await ready();
  assert.deepEqual(kicked.link.onBotState(state("vc1"), state(null)), { left: true, moved: false });
  await until(() => kicked.steps.length > 0, "버리기");
  assert.deepEqual(kicked.steps, ["dispose:remove:disconnected:kicked"]);
  kicked.conn().to(VoiceConnectionStatus.Disconnected, { reason: VoiceConnectionDisconnectReason.WebSocketClose, closeCode: 4014 });
  assert.equal(kicked.link.state, "closed");

  const gone = await ready();
  gone.channels.delete("vc1");
  gone.link.onBotState(state("vc1"), state(null));
  await until(() => gone.steps.length > 0, "버리기");
  assert.deepEqual(gone.steps, ["dispose:remove:disconnected:channel-gone"]);
});

test("스테이지에서 빠졌다: 음성 서버가 모두를 끊었으면(4022, 빠짐 알림 뒤에 온다) 스테이지 종료, 한 명만 끊었으면(4014) 강제 퇴장, 코드가 오지 않으면 둘 다", async () => {
  // before: 빠짐 알림 전에 온 닫힘 코드, after: 뒤에 온 코드
  const leave = async ({ before = null as number | null, after = null as number | null }) => {
    const s = await ready();
    s.player.voiceChannel = { id: "vc1", name: "무대", type: ChannelType.GuildStageVoice } as typeof s.player.voiceChannel;
    s.link.closeWaitMs = 30;
    const net = new EventEmitter();
    s.conn().to(VoiceConnectionStatus.Ready, { networking: net });
    if (before) net.emit("close", before);
    s.link.onBotState(state("vc1"), state(null));
    if (after) setTimeout(() => net.emit("close", after), 5);
    await until(() => s.steps.length > 0, "버리기");
    return s.steps;
  };
  assert.deepEqual(await leave({ after: 4022 }), ["dispose:remove:disconnected:stage-ended"]);
  assert.deepEqual(await leave({ before: 4014 }), ["dispose:remove:disconnected:kicked"]);
  assert.deepEqual(await leave({}), ["dispose:remove:disconnected:stage-disconnect"]);
});

test("채널에서 빠진 뒤 음성 서버가 닫히면(4014가 아님) 라이브러리가 같은 채널로 다시 참가하기 전에 나가기 요청 없이 파기한다", async () => {
  const s = await ready();
  s.player.voiceChannel = { id: "vc1", name: "무대", type: ChannelType.GuildStageVoice } as typeof s.player.voiceChannel;
  const net = new EventEmitter();
  s.conn().to(VoiceConnectionStatus.Ready, { networking: net });
  const c = s.conn();
  s.link.onBotState(state("vc1"), state(null));
  net.emit("close", 4022);
  assert.deepEqual(c.destroyed, ["stay"]);
  await until(() => s.steps.length > 0, "버리기");
  assert.deepEqual(s.steps, ["dispose:remove:disconnected:stage-ended"]);

  // 붙어 있는 동안의 닫힘은 라이브러리에 맡긴다
  const live = await ready();
  const liveNet = new EventEmitter();
  live.conn().to(VoiceConnectionStatus.Ready, { networking: liveNet });
  liveNet.emit("close", 4022);
  assert.deepEqual(live.conn().destroyed, []);
});

test("라이브러리가 Ready 없이 다섯 번 다시 참가한 뒤의 닫힘(4021 등)이면 다시 참가하기 전에 나가기 요청 없이 부숴 우리 복구로 넘긴다", async () => {
  const s = await ready();
  const net = new EventEmitter();
  s.conn().to(VoiceConnectionStatus.Ready, { networking: net });
  const c = s.conn();
  c.rejoinAttempts = 4;
  net.emit("close", 4021);
  assert.deepEqual(c.destroyed, [], "다섯 번 전에는 라이브러리에 맡긴다");

  const net2 = new EventEmitter();
  c.to(VoiceConnectionStatus.Ready, { networking: net2 });
  c.rejoinAttempts = 5;
  const from = sink.buffer.length;
  net2.emit("close", 4021);
  assert.deepEqual(c.destroyed, ["stay"]);
  assert.ok(sink.buffer.slice(from).some((e) => e.level === "warn" && e.text.includes("라이브러리 자동 재연결을 중단하고")));

  const closing = await ready();
  const net3 = new EventEmitter();
  closing.conn().to(VoiceConnectionStatus.Ready, { networking: net3 });
  closing.conn().rejoinAttempts = 9;
  net3.emit("close", 4014);
  assert.deepEqual(closing.conn().destroyed, [], "4014는 라이브러리가 다시 참가하지 않는다");
});

test("일반 음성 채널에서 빠지면 닫힘 코드와 상관없이 강제 퇴장이다(기다리지 않는다)", async () => {
  const s = await ready();
  const net = new EventEmitter();
  s.conn().to(VoiceConnectionStatus.Ready, { networking: net });
  s.link.onBotState(state("vc1"), state(null));
  net.emit("close", 4022);
  await until(() => s.steps.length > 0, "버리기");
  assert.deepEqual(s.steps, ["dispose:remove:disconnected:kicked"]);
});

test("채널 삭제 알림보다 빠짐 알림이 먼저 와 캐시에 채널이 남아 있어도, 디스코드가 없다고(10003) 하면 채널 사라짐이다. 묻지 못하면 강제 퇴장", async () => {
  const deleted = await ready({ fetchAs: () => Object.assign(new Error("Unknown Channel"), { code: 10003 }) });
  deleted.link.onBotState(state("vc1"), state(null));
  await until(() => deleted.steps.length > 0, "버리기");
  assert.deepEqual(deleted.steps, ["dispose:remove:disconnected:channel-gone"]);

  const offline = await ready({ fetchAs: () => Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }) });
  offline.link.onBotState(state("vc1"), state(null));
  await until(() => offline.steps.length > 0, "버리기");
  assert.deepEqual(offline.steps, ["dispose:remove:disconnected:kicked"]);
});

test("재연결 중에 봇이 채널에서 빠졌다는 알림은 쫓겨난 것이 아니다(게이트웨이가 끊겼던 것). 복구를 이어 간다", async () => {
  const { link, conn, steps } = await ready();
  conn().to(VoiceConnectionStatus.Disconnected, { reason: VoiceConnectionDisconnectReason.AdapterUnavailable });
  assert.equal(link.state, "waiting");
  assert.deepEqual(link.onBotState(state("vc1"), state(null)), { left: false, moved: false });
  await until(() => steps.length > 0, "재연결해 이어 틀기");
  assert.deepEqual(steps, ["resume"]);
  assert.equal(link.state, "ready");
});

test("4014로 끊겨 기다리는 중에 봇이 채널에서 빠졌다는 알림은 쫓겨난 것이다(음성 서버의 닫힘이 게이트웨이 알림보다 먼저 왔다)", async () => {
  const { link, conn, steps } = await ready();
  conn().to(VoiceConnectionStatus.Disconnected, { reason: VoiceConnectionDisconnectReason.WebSocketClose, closeCode: 4014 });
  assert.equal(link.state, "waiting");
  assert.deepEqual(link.onBotState(state("vc1"), state(null)), { left: true, moved: false });
  await until(() => steps.length > 0, "버리기");
  assert.deepEqual(steps, ["dispose:remove:disconnected:kicked"]);
  assert.equal(joins.length, 1, "재연결하지 않는다");
});

// 게이트웨이 새 세션: 디스코드가 봇의 음성 상태를 지우고 음성 서버는 4014로 닫는다. 빠짐 알림은 오지 않을 때가 많다
function renewedAt(link: VoiceLink, player: { guild: object }, at: number) {
  Object.assign(player.guild, { shardId: 0 });
  link.lib = { ...lib, newSessionAt: (shardId: number) => (shardId === 0 ? at : null) };
}

test("4014로 끊겨 봇이 채널에서 빠졌어도 그 앞뒤에 같은 샤드가 게이트웨이 새 세션을 받았으면 강제 퇴장이 아니라 다시 참가한다(빠짐 알림이 없을 때, 있을 때)", async () => {
  const silent = await ready();
  renewedAt(silent.link, silent.player, Date.now());
  silent.me.voice.channelId = null;
  silent.conn().to(VoiceConnectionStatus.Disconnected, { reason: VoiceConnectionDisconnectReason.WebSocketClose, closeCode: 4014 });
  await until(() => silent.steps.length > 0, "다시 참가해 이어 틀기");
  assert.deepEqual(silent.steps, ["resume"]);
  assert.equal(silent.link.state, "ready");

  const told = await ready();
  told.conn().to(VoiceConnectionStatus.Disconnected, { reason: VoiceConnectionDisconnectReason.WebSocketClose, closeCode: 4014 });
  renewedAt(told.link, told.player, Date.now());
  told.me.voice.channelId = null;
  assert.deepEqual(told.link.onBotState(state("vc1"), state(null)), { left: false, moved: false });
  await until(() => told.steps.length > 0, "다시 참가해 이어 틀기");
  assert.deepEqual(told.steps, ["resume"]);
});

test("새 세션이 경계 앞이면(연결이 마지막으로 Ready 된 때 앞, 4014의 30초 앞) 지금처럼 강제 퇴장이다", async () => {
  for (const [label, ago, readyAgo] of [
    ["Ready 앞", 1_000, 500],
    ["30초 앞", 31_000, 60_000],
  ] as const) {
    const { link, conn, me, player, steps } = await ready();
    renewedAt(link, player, Date.now() - ago);
    link.readyAt = Date.now() - readyAgo;
    me.voice.channelId = null;
    conn().to(VoiceConnectionStatus.Disconnected, { reason: VoiceConnectionDisconnectReason.WebSocketClose, closeCode: 4014 });
    await until(() => steps.length > 0, "버리기");
    assert.deepEqual(steps, ["dispose:remove:disconnected:kicked"], label);
  }
});

// 응답 없는 참가 하나. atDiscord는 디스코드가 보는 봇의 음성 채널(REST). 오류면 예외를 던진다
function stuckJoin(atDiscord: string | null | Error) {
  const s = setup();
  s.player.guild = { ...s.player.guild, voiceStates: { fetch: async () => (atDiscord instanceof Error ? Promise.reject(atDiscord) : { channelId: atDiscord }) } } as never;
  const c = new FakeConnection();
  s.player.connection = c;
  s.link.state = "joining";
  return { ...s, c };
}
const LEAVE = { op: 4, d: { guild_id: "g1", channel_id: null, self_deaf: true, self_mute: false } };

test("참가 요청에 응답이 없으면 처음에는 다시 보낸다. 다시 보내도 응답이 없고 디스코드가 봇이 그 채널에 있다고 하면 게이트웨이로 나갔다가 다시 참가한다", async () => {
  const s = stuckJoin("vc1");
  await s.link._unstick(s.c as never, "vc1", 0);
  assert.deepEqual(s.c.sent, [], "처음에는 나가지 않는다(끊긴 동안 보낸 요청이 사라졌을 수 있다)");
  assert.equal(s.c.rejoins.length, 1);
  assert.ok(s.link.stuckTimer, "다시 지켜본다");

  await s.link._unstick(s.c as never, "vc1", 1);
  assert.deepEqual(s.c.sent, [LEAVE]);
  assert.equal(s.c.rejoins.length, 2, "나감 뒤에 다시 참가");

  // 그 나감 알림 한 번은 쫓겨난 것이 아니다. 그 뒤의 빠짐은 쫓겨난 것
  assert.deepEqual(s.link.onBotState(state("vc1"), state(null)), { left: false, moved: false });
  await sleep(10);
  assert.deepEqual(s.steps, [], "버리지 않는다");
  assert.equal(s.link.state, "joining");
  s.link.onBotState(state("vc1"), state(null));
  await until(() => s.steps.length > 0, "버리기");
  assert.deepEqual(s.steps, ["dispose:remove:disconnected:kicked"]);
});

test("응답 없는 참가: 봇이 그 채널에 없으면(10065, 다른 채널) 나가지 않고 참가만 다시 보낸다. 디스코드에 묻지 못하면(네트워크) 아무것도 보내지 않고 기다린다", async () => {
  for (const at of [Object.assign(new Error("Unknown Voice State"), { code: 10065 }), "vc2"]) {
    const s = stuckJoin(at);
    await s.link._unstick(s.c as never, "vc1", 1);
    assert.deepEqual(s.c.sent, []);
    assert.equal(s.c.rejoins.length, 1);
  }
  const offline = stuckJoin(Object.assign(new Error("getaddrinfo ENOTFOUND discord.com"), { code: "ENOTFOUND" }));
  await offline.link._unstick(offline.c as never, "vc1", 1);
  assert.deepEqual(offline.c.sent, []);
  assert.deepEqual(offline.c.rejoins, []);
  assert.ok(offline.link.stuckTimer, "다시 지켜본다");

  const ready = stuckJoin("vc1");
  ready.c.state = { status: VoiceConnectionStatus.Ready };
  await ready.link._unstick(ready.c as never, "vc1", 1);
  assert.deepEqual(ready.c.rejoins, [], "붙었으면 할 일이 없다");

  // 조회하는 사이에 붙었다
  const meanwhile = stuckJoin("vc1");
  meanwhile.player.guild = { ...meanwhile.player.guild, voiceStates: { fetch: async () => ((meanwhile.c.state = { status: VoiceConnectionStatus.Ready }), { channelId: "vc1" }) } } as never;
  await meanwhile.link._unstick(meanwhile.c as never, "vc1", 1);
  assert.deepEqual([meanwhile.c.sent, meanwhile.c.rejoins], [[], []]);

  // 게이트웨이가 나가기 요청을 받지 못했다. 나간 것으로 치지 않고 다시 지켜본다
  const unsent = stuckJoin("vc1");
  unsent.c.state = { status: VoiceConnectionStatus.Signalling, adapter: { sendPayload: () => false } };
  await unsent.link._unstick(unsent.c as never, "vc1", 1);
  assert.deepEqual(unsent.c.rejoins, []);
  assert.equal(unsent.link.selfLeave, null);
  assert.ok(unsent.link.stuckTimer);
});

test("멈추면(플레이어를 버림) 응답 없는 참가를 지켜보던 것도 멈춘다", () => {
  const s = stuckJoin("vc1");
  s.link._armUnstick(s.c as never, "vc1", 0);
  s.link.stop();
  assert.equal(s.link.stuckTimer, null);
});

test("붙기가 끝나면 직접 나간 표시를 지운다(늦게 온 진짜 빠짐을 넘기지 않게)", async () => {
  const { link } = setup();
  link.selfLeave = "vc1";
  await link.connect();
  assert.equal(link.selfLeave, null);
});

test("봇이 옮겨졌다: 재연결하지 않고 기록만 맞춘다. 곧바로 원래 채널로 되돌아오면 목적지로 한 번 다시 옮긴다", async () => {
  const { link, player, conn, steps } = await ready();
  const vc2 = fake<VoiceBasedChannel>({ id: "vc2" });
  assert.equal(link.onBotState(state("vc1"), state("vc2", { channel: vc2 })).moved, true);
  assert.equal(player.voiceChannel.id, "vc2");
  assert.deepEqual(conn().rejoins, []);
  assert.deepEqual(steps, ["status-moved:vc1"], "옛 채널의 상태를 지우고 새 채널에 쓴다");

  const back = fake<VoiceBasedChannel>({ id: "vc1" });
  link.lastPlainJoin = { channelId: "vc1", at: Date.now() }; // 라이브러리가 옛 채널로 고치지 않은 참가 요청을 보냈다(어댑터가 늦었다)
  link.onBotState(state("vc2"), state("vc1", { channel: back }));
  assert.deepEqual(conn().rejoins, [{ channelId: "vc2", selfDeaf: true, selfMute: false }], "붙을 때의 귀막음과 음소거를 그대로");
  assert.equal(joins.length, 1, "새 연결을 만들지 않는다");
  assert.deepEqual(steps, ["status-moved:vc1"], "되돌림은 이동이 아니다. 목적지로 다시 옮겨진 알림이 맞춘다");
});

test("사람이 빠르게 되돌린 이동은 그대로 따른다(고치지 않은 참가 요청이 나가지 않았다)", async () => {
  const { link, player, conn } = await ready();
  link.onBotState(state("vc1"), state("vc2", { channel: fake<VoiceBasedChannel>({ id: "vc2" }) }));
  link.lastPlainJoin = null; // 어댑터가 라이브러리의 옛 요청을 고쳐 보냈거나 요청이 없었다
  link.onBotState(state("vc2"), state("vc1", { channel: fake<VoiceBasedChannel>({ id: "vc1" }) }));
  assert.deepEqual(conn().rejoins, []);
  assert.equal(player.voiceChannel.id, "vc1");
});

test("어댑터가 고치지 않고 내보낸 참가 요청만 되돌림 판단에 적는다", (t) => {
  const { link, player } = setup();
  let gateway: DiscordGatewayAdapterLibraryMethods | null = null;
  (player.guild as { voiceAdapterCreator: unknown }).voiceAdapterCreator = (methods: DiscordGatewayAdapterLibraryMethods) => ((gateway = methods), { sendPayload: () => true, destroy() {} });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const adapter = link._adapterCreator()({ onVoiceStateUpdate() {}, onVoiceServerUpdate() {}, destroy() {} });
  const join = (channelId: string) => ({ op: 4, d: { guild_id: "g1", channel_id: channelId } });

  adapter.sendPayload(join("vc1"));
  t.mock.timers.tick(HOLD_MS);
  assert.equal(link.lastPlainJoin?.channelId, "vc1");

  link.lastPlainJoin = null;
  adapter.sendPayload(join("vc1"));
  gateway!.onVoiceStateUpdate({ channel_id: "vc2" } as never);
  t.mock.timers.tick(HOLD_MS);
  assert.equal(link.lastPlainJoin, null);
});

test("붙으면 억제 사유를 지금 상태로 맞춘다(이미 음소거된 채로 붙으면 바뀜 알림이 오지 않는다)", async () => {
  const s = setup();
  await s.link.connect();
  assert.deepEqual(s.syncs, ["sync"]);
});

test("음소거, 청중 바뀜은 음성 연결이 다루지 않는다(호출한 쪽이 syncHolds로 맞춘다)", async () => {
  const { link, steps } = await ready();
  steps.length = 0;
  assert.deepEqual(link.onBotState(state("vc1"), state("vc1", { serverMute: true })), { left: false, moved: false });
  assert.deepEqual(steps, []);
});

// 스테이지 채널. perms: 봇이 그 채널에서 가진 권한
const stage = (id: string, perms: bigint[] = []) => fake<VoiceBasedChannel>({ id, type: ChannelType.GuildStageVoice, permissionsFor: () => ({ has: (bit: bigint) => perms.includes(bit) }) });

test("스테이지에 청중으로 접속 시: 멤버 음소거 권한이 있으면 직접 발언자로 승격, 아니면 발언 요청과 안내, 둘 다 없으면 안내만. 모더레이터가 내린 것은 따른다", async () => {
  const calls: string[] = [];
  const enter = async (perms: bigint[], { from = null as string | null, to = "st1" } = {}) => {
    const s = await ready();
    Object.assign(s.me.voice, { setSuppressed: async (v: boolean) => calls.push(`suppressed:${v}`), setRequestToSpeak: async (v: boolean) => calls.push(`request:${v}`) });
    const st = stage(to, perms);
    s.link.onBotState(state(from, from ? { channel: st } : {}), state(to, { channel: st, suppress: true }));
    await new Promise((r) => setImmediate(r));
    return s.steps.filter((x) => x.startsWith("notice:"));
  };
  assert.deepEqual(await enter([PermissionFlagsBits.MuteMembers, PermissionFlagsBits.RequestToSpeak]), []);
  assert.deepEqual(calls.splice(0), ["suppressed:false"]);
  assert.deepEqual(await enter([PermissionFlagsBits.RequestToSpeak]), ["notice:stage-requested"]);
  assert.deepEqual(calls.splice(0), ["request:true"]);
  assert.deepEqual(await enter([]), ["notice:stage-cannot-speak"]);
  assert.deepEqual(await enter([PermissionFlagsBits.MuteMembers], { from: "st1" }), [], "같은 채널에서 청중으로 내려졌다");
  assert.deepEqual(calls, []);
});

test("음성 서버 연결이 붙기 전에는 발언자가 되지 않고 붙은 뒤에 된다(먼저 되면 소리가 들리지 않는다): 옮겨질 때, 처음 참가", async () => {
  const s = await ready();
  const calls: string[] = [];
  Object.assign(s.me.voice, { setSuppressed: async (v: boolean) => calls.push(`suppressed:${v}`) });
  const st = stage("st1", [PermissionFlagsBits.MuteMembers]);
  s.conn().to(VoiceConnectionStatus.Signalling);
  Object.assign(s.me.voice, { channelId: "st1", suppress: true, channel: st });
  s.link.onBotState(state("vc1"), state("st1", { channel: st, suppress: true }));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls, [], "옮겨지는 중");
  s.syncs.length = 0;
  s.conn().to(VoiceConnectionStatus.Connecting);
  s.conn().to(VoiceConnectionStatus.Ready);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls, ["suppressed:false"]);
  assert.deepEqual(s.syncs, ["sync"], "다시 붙으면 억제 사유도 맞춘다");

  // 처음 참가: 들어왔다는 알림이 붙기 전에 온다
  const first = setup({ inChannel: null });
  const firstCalls: string[] = [];
  Object.assign(first.me.voice, { setSuppressed: async (v: boolean) => firstCalls.push(`suppressed:${v}`) });
  const joining = first.link.connect();
  Object.assign(first.me.voice, { channelId: "st1", suppress: true, channel: st });
  first.link.onBotState(state(null), state("st1", { channel: st, suppress: true }));
  assert.deepEqual(firstCalls, [], "참가 중");
  await joining;
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(firstCalls, ["suppressed:false"]);
});

test("이미 청중인 채로 붙으면(이어받기, 복원) 붙은 뒤 사유를 맞추고 발언을 요청한다. 재연결해 다시 요청해도 채널에는 한 번만 알린다", async () => {
  const s = setup();
  const calls: string[] = [];
  const st = stage("st1", [PermissionFlagsBits.RequestToSpeak]);
  Object.assign(s.me.voice, { channelId: "st1", suppress: true, channel: st, setRequestToSpeak: async (v: boolean) => calls.push(`request:${v}`) });
  await s.link.connect();
  s.link.onBotState(state(null), state("st1", { channel: st, suppress: true }));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls, ["request:true"]);
  assert.deepEqual(s.syncs, ["sync"], "청중이라 멈추는 것은 syncHolds가 계산한다");
  assert.deepEqual(
    s.steps.filter((x) => x.startsWith("notice")),
    ["notice:stage-requested"],
  );

  // 게이트웨이가 끊겨 음성 상태가 지워졌다가 복구로 다시 들어오면 다시 요청한다(붙은 뒤에)
  s.conn().to(VoiceConnectionStatus.Disconnected, { reason: VoiceConnectionDisconnectReason.AdapterUnavailable });
  s.link.onBotState(state("st1", { channel: st, suppress: true }), state(null));
  await until(() => calls.length === 2, "다시 요청");
  assert.equal(s.link.state, "ready");
  assert.deepEqual(calls, ["request:true", "request:true"]);
  assert.equal(s.steps.filter((x) => x === "notice:stage-requested").length, 1);
});

// ── 정리 ──

test("release: 나감 메시지 없이 파기하고 닫는다. disconnect: 나감 메시지를 보내며 파기한다", async () => {
  const stay = await ready();
  const c = stay.conn();
  stay.link.release(testText("종료"));
  assert.deepEqual(c.destroyed, ["stay"]);
  assert.equal(c.listenerCount("stateChange"), 0);
  assert.equal(stay.link.state, "closed");

  const leave = await ready();
  const d = leave.conn();
  leave.link.disconnect(testText("나가기"));
  assert.deepEqual(d.destroyed, ["leave"]);
  assert.equal(leave.link.isAlive(), false);
});

test("연결의 전이, 오류는 누가 쏘든 이 서버의 문맥에서 돈다", async () => {
  const seen: Array<string | null> = [];
  const { player } = setup();
  class Probe extends VoiceLink {
    override _onStateChange() {
      seen.push(currentGuild());
    }
    override _onError() {
      seen.push(currentGuild());
    }
  }
  const link = new Probe(fake<VoiceHost>(player), lib);
  links.push(link);
  await link.connect();
  const c = player.connection as FakeConnection;
  inGuild("g-other", () => {
    c.to(VoiceConnectionStatus.Connecting);
    c.emit("error", new Error("오류"));
  });
  assert.deepEqual(seen, ["g1", "g1"]);
});

// ── 서버 헤드셋 끄기 ──

// 봇의 음성 상태를 서버 헤드셋 끄기를 볼 수 있게 채운다. 건 것은 deafs에 적는다
function deafenable(me: { voice: object }, { serverDeaf = false, allowed = true, channelId = "vc1", fails = null as unknown } = {}) {
  const deafs: Array<[boolean, string | undefined]> = [];
  me.voice = {
    channelId,
    serverDeaf,
    channel: { id: channelId, permissionsFor: () => ({ has: (flag: bigint) => allowed && flag === PermissionFlagsBits.DeafenMembers }) },
    setDeaf: async (on: boolean, reason?: string) => {
      if (fails) throw fails;
      deafs.push([on, reason]);
    },
  };
  return deafs;
}

test("서버 헤드셋 끄기: 붙은 뒤 권한이 있고 아직 걸리지 않았으면 건다. 걸려 있거나, 권한이 없거나, 다른 채널이면 걸지 않는다", async () => {
  const cases = [
    { o: {}, want: 1 },
    { o: { serverDeaf: true }, want: 0 },
    { o: { allowed: false }, want: 0 },
    { o: { channelId: "vc2" }, want: 0 },
  ];
  for (const { o, want } of cases) {
    const { link, me } = setup();
    const deafs = deafenable(me, o);
    await link.connect();
    await sleep(0);
    assert.equal(deafs.length, want, JSON.stringify(o));
    if (want) assert.equal(deafs[0][0], true);
  }
});

test("서버 헤드셋 끄기: 감사 로그 사유는 조립이 건 쪽이 그 서버의 언어로 만든다. 걸지 않았으면 사유 없이", async (t) => {
  t.after(() => writeAuditReason(null));
  const reasons: Array<string | undefined> = [];
  for (const writer of [null, (guildId: string, why: string) => `${why}@${guildId}`]) {
    writeAuditReason(writer);
    const { link, me } = setup();
    const deafs = deafenable(me);
    await link.connect();
    await sleep(0);
    reasons.push(deafs[0]?.[1]);
  }
  assert.deepEqual(reasons, [undefined, "deafen@g1"]);
});

test("서버 헤드셋 끄기: 음성 밖이라 못 걸면(40032) 조용히, 다른 실패는 warn", async () => {
  for (const [code, warned] of [
    [40032, false],
    [50013, true],
  ] as const) {
    const { link, me } = setup();
    deafenable(me, { fails: Object.assign(new Error("거절"), { code }) });
    const from = sink.buffer.length;
    await link.connect();
    await sleep(0);
    const warns = sink.buffer.slice(from).filter((e) => e.level === "warn" && e.text.startsWith("서버 헤드셋 끄기 실패"));
    assert.equal(warns.length, warned ? 1 : 0, String(code));
  }
});

test("서버 헤드셋 끄기: 같은 채널에서 사람이 풀면 그 연결 동안은 다시 걸지 않는다. 채널에 새로 들어오면 다시 건다", async () => {
  const { link, me, player } = await ready();
  player.guild.id = "g-undeafened";
  link.onBotState(state("vc1", { serverDeaf: true }), state("vc1", { serverDeaf: false }));
  const deafs = deafenable(me);
  link._settled();
  await sleep(0);
  assert.deepEqual(deafs, [], "모더레이터의 뜻을 따른다(복구와 옮겨짐도 _settled를 거친다)");

  const again = setup();
  again.player.guild.id = "g-undeafened";
  const againDeafs = deafenable(again.me);
  await again.link.connect();
  await sleep(0);
  assert.equal(againDeafs.length, 1, "새 연결은 다시 건다");
});

test("종료가 시작되면 새로 붙지 않고(bot-shutting-down, 연결을 만들지 않는다) 복구도 새 연결 없이 멈춘다", async (t) => {
  t.after(() => _resetShutdown());
  joins.length = 0;
  const fresh = setup();
  beginShutdown();
  await assert.rejects(fresh.link.connect(), { code: "bot-shutting-down" });
  assert.equal(joins.length, 0);
  _resetShutdown();

  const live = await ready({ atDiscord: null });
  joins.length = 0;
  beginShutdown();
  live.link.recover(testText("테스트"));
  await sleep(30);
  assert.equal(joins.length, 0, "새로 참가하지 않는다");
  assert.equal(live.link.recoveryAttempts, 0, "시도하지 않고 멈춘다");
  assert.notEqual(live.link.state, "ready");
});
