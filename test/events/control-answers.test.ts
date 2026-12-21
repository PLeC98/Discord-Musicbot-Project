// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/discord/interactions/control-answers.ts: 볼륨은 명령과 입력 창이 한 절차. 시간이 걸리는 조작(처음부터, 위치 이동)은 받아들이면 "하는 중"을 Components V2로 먼저 보내고 결과로 고친다.
// 거절은 본인에게만 안내. 받아들인 뒤에 예외를 던지면 그 메시지를 안내로 바꾼다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { MessageFlags, Status, type Guild, type GuildMember } from "discord.js";
import fs from "node:fs";
import path from "node:path";
import { answerPause, answerReplay, answerSeek, answerStop, answerVolume } from "../../src/discord/interactions/control-answers.ts";
import { LIFETIME, lifetimesOf } from "../../src/ui/delivery.ts";
import { command, run } from "../helpers/commands.ts";
import { failureShow } from "../../src/ui/failure-notice.ts";
import { noticeFrame } from "../../src/ui/frame.ts";
import { textsOf } from "../helpers/cv2.ts";
import { fake, fakePlayer, fakeBot } from "../helpers/fake.ts";
import { openTempStore } from "../helpers/temp-store.ts";
import { useDefaultDocuments } from "../helpers/config-docs.ts";
import { interactionKind } from "../helpers/interaction-kind.ts";
import { remember } from "../helpers/tagged-audio.ts";
import { textFor } from "../../src/ui/text/index.ts";
const errors = textFor("ko").errors;

useDefaultDocuments();
// 권한 판정이 서버 설정(DJ 역할)을 읽는다
const store = openTempStore("control-answers-");
after(() => store.close());

const guild = fake<Guild>({ id: "g1", members: { me: { voice: { channel: { id: "vc1" } } } } });
const member = fake<GuildMember>({ id: "u1", guild, permissions: { has: () => true }, voice: { channel: { id: "vc1" } }, roles: { cache: new Map() }, toString: () => "<@u1>" });

type Payload = { components: Array<{ toJSON(): unknown }>; flags: unknown; files?: Array<{ name: string }> };

function asked() {
  const log: Array<[string, string[], unknown]> = [];
  // 채널에 보낸 첨부 이름
  const sentFiles: string[][] = [];
  const it = {
    ...interactionKind("command"),
    member,
    replied: false,
    reply: async (p: Payload) => {
      log.push(["reply", textsOf(p), p.flags]);
      it.replied = true;
      return { resource: { message: { id: "r1" } } };
    },
    editReply: async (p: Payload) => log.push(["editReply", textsOf(p), p.flags]),
    deleteReply: async () => log.push(["deleteReply", [], null]),
    channel: { send: async (p: Payload) => (log.push(["send", textsOf(p), p.flags]), p.files && sentFiles.push(p.files.map((file) => file.name)), { id: "c1", delete: async () => {} }) },
  };
  return { it: fake<Parameters<typeof answerReplay>[0]>(it), log, sentFiles };
}

function player(over: object = {}) {
  const seeks: string[] = [];
  const p = fakePlayer({
    guild,
    currentTrack: { title: "곡", pageUrl: "https://u.test", duration: 300, thumbnail: null },
    isLive: false,
    isPlayStarting: false,
    seek: async (ms: number, reason: string) => seeks.push(`${ms}:${reason}`),
    ...over,
  });
  return { p, seeks };
}

const CV2 = [MessageFlags.IsComponentsV2];
const MINE = [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral];

test("처음부터: 하는 중을 본인에게만 먼저 보내고, 처음으로 옮긴 뒤 그 메시지를 삭제하고 결과는 모두에게 새로", async () => {
  const { it, log } = asked();
  const { p, seeks } = player();
  await answerReplay(it, p);
  assert.deepEqual(seeks, ["0:replay"]);
  assert.deepEqual(log, [
    ["reply", ["🔄 처음부터 다시 트는 중..."], MINE],
    ["deleteReply", [], null],
    ["send", ["### 🔄 곡을 되감았어요!\n**[곡](https://u.test)**을 처음부터 재생할게요.", "-# 👤 요청한 사람 <@u1>"], CV2],
  ]);
  assert.deepEqual(lifetimesOf(it), [LIFETIME.result]);
});

test("처음부터: 직접 링크 곡은 결과에 찾아 둔 파일 태그 앨범 아트를 첨부해 건다(패널과 같게)", async (t) => {
  const url = "https://files.test/replay-art.mp3";
  if (!(await remember(url))) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  const { it, sentFiles } = asked();
  const { p } = player({ currentTrack: { title: "파일", pageUrl: url, requestKey: url, audioUrl: url, duration: 300, thumbnail: null, platform: "direct" } });
  await answerReplay(it, p);
  assert.deepEqual(sentFiles, [["art.jpg"]]);
});

test("위치 이동: 하는 중을 먼저, 옮긴 위치를 작은 글씨로. 곡 길이를 넘으면 받아들이지 않고 안내", async () => {
  const { it, log } = asked();
  const { p, seeks } = player();
  await answerSeek(it, p, 90_000);
  assert.deepEqual(seeks, ["90000:seek"]);
  assert.deepEqual(log, [
    ["reply", ["🔄 위치를 옮기는 중..."], MINE],
    ["deleteReply", [], null],
    ["send", ["### ⏩ 위치를 옮겼어요!\n⏱️ 옮긴 위치: `1:30`"], CV2],
  ]);

  const beyond = asked();
  await answerSeek(beyond.it, p, 400_000);
  assert.deepEqual(beyond.log, [["reply", ["### ✏️ 곡이 그만큼 길지 않아요!\n곡 길이(5:00)보다 뒤로 이동할 수는 없어요."], MINE]]);
  assert.equal(failureShow(beyond.it), null, "받아들이지 않았으면 자리를 바꿀 안내도 없다");
  assert.deepEqual(lifetimesOf(beyond.it), [LIFETIME.warning], "거절은 경고 수명");
});

test("볼륨: 바꾼 결과를 모두에게. 명령과 패널의 입력 창이 이 하나를 호출한다", async () => {
  const { it, log } = asked();
  const levels: number[] = [];
  const { p } = player({ volume: 80, setVolume: (v: number) => (levels.push(v), v) });
  await answerVolume(it, p, 35);
  assert.deepEqual(levels, [35]);
  assert.deepEqual(log, [["reply", ["### 🔊 볼륨을 조절했어요!\n**80%** → **35%**", "-# 👤 요청한 사람 <@u1>"], CV2]]);

  const root = path.join(import.meta.dirname, "..", "..");
  for (const file of ["src/discord/commands/volume.ts", "src/discord/interactions/panel-inputs.ts"]) assert.match(fs.readFileSync(path.join(root, file), "utf8"), /answerVolume\(/, file);
});

test("받아들인 뒤에 예외를 던지면 하는 중 메시지를 안내로 바꾼다", async () => {
  const { it, log } = asked();
  const { p } = player({
    seek: async () => {
      throw new Error("boom");
    },
  });
  await assert.rejects(answerReplay(it, p));
  const show = failureShow(it);
  assert.ok(show);
  await show(errors.notice("processing-failed"));
  assert.deepEqual(log.at(-1), ["editReply", ["### ❌ 예상치 못한 오류예요!\n처리 중에 오류가 발생했어요. 오류가 반복되면 봇 운영자에게 알려주세요."], CV2]);
  assert.deepEqual(lifetimesOf(it), [LIFETIME.error], "오류로 바꾼 자리는 오류 수명");
});

test("수명: 조작 결과는 결과 수명, 정지, 나가기는 더 오래", async () => {
  const volume = asked();
  await answerVolume(volume.it, player({ volume: 80, setVolume: (v: number) => v }).p, 35);
  assert.deepEqual(lifetimesOf(volume.it), [LIFETIME.result]);

  const stop = asked();
  await answerStop(stop.it, player({ queue: [], _trackLabel: () => "곡", dispose: async () => {} }).p);
  assert.deepEqual(lifetimesOf(stop.it), [LIFETIME.farewell]);

  const leave = asked();
  const { p } = player({ queue: [], getCurrentTime: () => 0, dispose: async () => {} });
  await run(await command("leave"), Object.assign(leave.it, { guild }), fakeBot({ players: new Map([["g1", p]]) }));
  assert.deepEqual(lifetimesOf(leave.it), [LIFETIME.farewell]);
  assert.ok(LIFETIME.farewell > LIFETIME.result);
});

test("정지, 나가기: 결과는 정리(끝난 패널 그리기)가 끝나기 전에 응답한다", async () => {
  for (const name of ["stop", "leave"]) {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const order: string[] = [];
    const { it, log } = asked();
    const { p } = player({ queue: [], _trackLabel: () => "곡", getCurrentTime: () => 0, dispose: () => gate.then(() => void order.push("disposed")) });
    const answering = name === "stop" ? answerStop(it, p) : run(await command("leave"), Object.assign(it, { guild }), fakeBot({ players: new Map([["g1", p]]) }));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(log.length, 1, `${name}: 정리가 끝나기 전에 응답했다`);
    assert.deepEqual(order, [], name);
    release();
    await answering;
    assert.deepEqual(order, ["disposed"], name);
    assert.equal(log.length, 1, `${name}: 정리 뒤에 다시 응답하지 않는다`);
  }
});

test('▶(실패로 일시정지해 둔 곡): 곡을 다시 열기 전에 본인에게 "다시 트는 중"으로 응답하고, 결과는 자리표시자를 지우고 모두에게 알린다. 응답한 사이 곡이 바뀌면 자리표시자를 안내로 바꾼다', async () => {
  const order: string[] = [];
  const { it, log } = asked();
  const { p } = player({ parked: true, retryParked: async () => void order.push(`retry(답 ${log.length}개 뒤)`), pause: { userPaused: false, heldBy: null } });
  await answerPause(it, p);
  assert.deepEqual(order, ["retry(답 1개 뒤)"], "다시 열기 전에 응답했다");
  assert.deepEqual(log[0][0], "reply");
  assert.deepEqual(log[0][2], [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral], "자리표시자는 본인에게 보낸다");
  assert.match(log[0][1].join(), /다시 트는 중/);
  assert.deepEqual(
    log.slice(1).map((one) => one[0]),
    ["deleteReply", "send"],
    "결과는 자리표시자를 지우고 채널에 보낸다",
  );

  const changed = asked();
  const moving = player({ parked: true, retryParked: async () => assert.fail("다시 열지 않는다") });
  changed.it.reply = async (payload: never) => {
    changed.log.push(["reply", textsOf(payload), null]);
    Object.assign(changed.it, { replied: true });
    moving.p.currentTrack = { title: "다른 곡" } as never;
    return { resource: { message: { id: "r1" } } } as never;
  };
  await answerPause(changed.it, moving.p);
  assert.deepEqual(
    changed.log.map((one) => one[0]),
    ["reply", "editReply"],
    "자리표시자를 안내로 바꾼다",
  );
  assert.deepEqual(changed.log[1][1], textsOf(noticeFrame(errors.notice("track-changed"))));

  const plain = asked();
  await answerPause(plain.it, player({ pause: { userPaused: false, heldBy: null, setUser: () => {} } }).p);
  assert.notDeepEqual(plain.log[0]?.[2], [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral], "보통 곡은 자리표시자를 보내지 않는다");
  assert.equal(plain.log.length, 1, "결과 하나만");
});

test('/leave(플레이어 없이 음성에만 남음): 나가기 전에 본인에게 "나가는 중"을 보내고, 나간 결과는 자리표시자를 지우고 모두에게 알린다. 나가지 못하면 자리표시자를 안내로 바꾼다', async () => {
  for (const fails of [false, true]) {
    const { it, log } = asked();
    const at: number[] = [];
    // 샤드가 끊겨 있어 REST로 바로 나간다(게이트웨이 경로는 player/voice-leave 테스트)
    const lingering = fake<Guild>({
      id: "g1",
      name: "서버",
      shard: { status: Status.Disconnected },
      voiceStates: { fetch: async () => ({ channelId: "vc1" }) },
      members: {
        me: {
          voice: {
            channel: { id: "vc1" },
            channelId: "vc1",
            disconnect: async () => {
              at.push(log.length);
              if (fails) throw Object.assign(new Error("Missing Permissions"), { code: 50013 });
            },
          },
        },
      },
    });
    await run(await command("leave"), Object.assign(it, { guild: lingering }), fakeBot({ players: new Map() }));
    assert.deepEqual(at, [1], "나가기 전에 응답한다");
    assert.equal(log[0][0], "reply");
    assert.deepEqual(log[0][2], [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral], "하는 중은 본인에게");
    assert.match(log[0][1].join(), /나가는 중/);
    if (fails) {
      assert.deepEqual(log.slice(1), [["editReply", textsOf(noticeFrame(errors.notice("leave-failed"))), [MessageFlags.IsComponentsV2]]], "자리표시자를 안내로 바꾼다");
    } else {
      assert.deepEqual(
        log.slice(1).map((one) => one[0]),
        ["deleteReply", "send"],
        "결과는 자리표시자를 지우고 채널에",
      );
    }
  }
});
