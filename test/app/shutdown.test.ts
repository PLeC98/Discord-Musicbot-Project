// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/app/shutdown.ts: 종료 신호를 받으면 저장하고 정리한 뒤 나간다.

import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { installShutdown, stopFailedStart, type ShutdownBoundary } from "../../src/app/shutdown.ts";
import { fakeWith } from "../helpers/fake.ts";
import sink from "../../src/infra/log/sink.ts";
import { renderLogText, type LogText } from "../../src/infra/log/log-text.ts";
import { EXIT } from "../../src/app/exit-codes.ts";
import { isShuttingDown, _resetShutdown } from "../../src/infra/shutdown-state.ts";

// attach: 봇을 붙인 뒤(기본)인가, 기동 중 POToken 서버를 기다리는 때인가
// destroy: 봇 내리기(게이트웨이 닫기)가 끝나는 시점을 정한다. 기본값은 즉시 완료다
// notices: 다시 시작 공지(서버마다의 끝). 주면 봇에 붙인다
function setup({ saveFails = false, releaseFails = false, status = async () => {}, attach = true, destroy = async () => {}, notices, job }: { saveFails?: boolean; releaseFails?: boolean; status?: () => Promise<unknown>; attach?: boolean; destroy?: () => Promise<unknown>; notices?: () => Promise<boolean>[]; job?: string } = {}) {
  const steps: string[] = [];
  // 음성 라이브러리가 들고 있는 연결. 정리하면 빠진다(진짜도 destroy가 목록에서 뺀다).
  // destroy(false)는 나가기 요청을 보내지 않는다(채널에 남는다)
  const live = new Map();
  const connection = (id: string, fails = false) => ({
    destroy: (adapterAvailable = true) => {
      if (fails) throw new Error("이미 끊김");
      steps.push(`voice:${id}:${adapterAvailable ? "leave" : "stay"}`);
      live.delete(id);
    },
  });
  live.set("g1", connection("g1"));
  live.set("g9", connection("g9"));
  live.set("g8", connection("g8", true));

  const player = (id: string) => ({
    persistence: {
      save: async (reason: string) => {
        steps.push(`save:${id}:${reason}`);
        if (saveFails) throw new Error("저장 실패");
      },
    },
    voice: {
      release: (reason: LogText) => {
        if (releaseFails) throw new Error("연결 정리 실패");
        steps.push(`release:${id}:${renderLogText(reason)}`);
        live.get(id)?.destroy(false);
      },
    },
    updateVoiceStatus: async (text: string) => {
      steps.push(`status:${id}:${JSON.stringify(text)}`);
      await status();
    },
  });
  const bot = {
    stay: { stop: () => void steps.push("stay:stop") },
    client: { guilds: { cache: new Map([["g1", { name: "서버1" }]]) }, destroy: () => (steps.push("client:destroy"), destroy()) },
    players: new Map([
      ["g1", player("g1")],
      ["g2", null],
    ]),
    ...(notices && { restartNotices: () => (steps.push("notice"), notices()) }),
  };
  const proc = fakeWith<ShutdownBoundary["proc"]>()(Object.assign(new EventEmitter(), { platform: "linux", stdin: { isTTY: false } }));
  let exits = 0;
  let handle: ReturnType<typeof installShutdown> | undefined;
  const exited = new Promise((resolve) => {
    const shutdown = installShutdown({
      potServer: { stop: async () => (steps.push("pot:stop"), "stopped" as const) },
      logFile: { close: () => steps.push("log:close") },
      proc,
      voiceConnections: () => new Map(live),
      ...(job && { stopJob: async () => (steps.push("job:stop"), job) }),
      killAll: () => (
        steps.push("kill"),
        [
          { label: "ffmpeg:playback", pid: 11 },
          { label: "ffmpeg:playback", pid: 12 },
          { label: "yt-dlp", pid: 13 },
        ]
      ),
      exit: (code: number) => {
        exits++;
        resolve(code);
      },
      record: { end: (how) => void steps.push(`record:${how}`) },
    });
    if (attach) shutdown.attach(bot);
    handle = shutdown;
  });
  if (!handle) throw new Error("핸들러를 걸지 못했다");
  return { steps, proc, exited, exits: () => exits, shutdown: handle };
}

test("신호를 받으면 세션을 저장하고, 음성 채널 상태 문구를 지우고, 나가기 요청 없이 연결, 봇, POToken 서버, 자식 프로세스, 로그 파일을 정리하고 0으로 나간다", async () => {
  _resetShutdown();
  const { steps, proc, exited } = setup();
  proc.emit("SIGTERM");
  assert.equal(isShuttingDown(), true, "새 작업을 시작하지 않게 종료 플래그를 곧바로 켠다");
  assert.equal(await exited, 0);
  assert.deepEqual(steps, ["stay:stop", "save:g1:shutdown", 'status:g1:""', "release:g1:프로세스 종료(SIGTERM)", "voice:g1:stay", "voice:g9:stay", "record:shutdown", "client:destroy", "pot:stop", "kill", "log:close"]);
});

test("실행 중인 설치 작업은 남은 자식 프로세스를 정리하기 전에 중단한다(POSIX에서 스크립트가 별도 프로세스 그룹으로 띄운 도구까지 정리되게)", async () => {
  _resetShutdown();
  const { steps, proc, exited } = setup({ job: "ffmpeg-install" });
  proc.emit("SIGTERM");
  assert.equal(await exited, 0);
  assert.deepEqual(steps.slice(-4), ["pot:stop", "job:stop", "kill", "log:close"]);
});

test("봇을 붙이기 전(POToken 서버를 기다리는 동안)에 끄면 실행한 것만 내리고 깨끗이 끝났다고 적는다", async () => {
  const { steps, proc, exited } = setup({ attach: false });
  proc.emit("SIGINT");
  assert.equal(await exited, 0);
  assert.deepEqual(
    steps.filter((s) => !s.startsWith("voice:")),
    ["record:shutdown", "pot:stop", "kill", "log:close"],
    "세션 저장과 봇 내리기는 없다",
  );
});

test("레지스트리에 없는 음성 연결도 나가기 요청 없이 정리한다. 저장, 상태 지우기, 정리가 실패해도 끝까지 간다", async () => {
  const { steps, proc, exited } = setup({ saveFails: true, status: async () => Promise.reject(new Error("권한 없음")) });
  proc.emit("SIGHUP");
  assert.equal(await exited, 0);
  assert.ok(steps.includes("voice:g9:stay"), "레지스트리에 없던 연결");
  assert.equal(steps.at(-2), "kill");
});

test("종료가 중간에 예외를 던져도(연결 정리 실패) 나간다", async () => {
  const { proc, exited } = setup({ releaseFails: true });
  proc.emit("SIGTERM");
  let late: NodeJS.Timeout | undefined;
  const outcome = await Promise.race([exited, new Promise((done) => (late = setTimeout(done, 2000, "나가지 않음")))]);
  clearTimeout(late);
  assert.equal(outcome, 0);
});

test("상태 문구 지우기가 멈춰도 상한만 기다리고 끝낸다", async () => {
  const { steps, proc, exited } = setup({ status: () => new Promise(() => {}) });
  proc.emit("SIGTERM");
  let late: NodeJS.Timeout | undefined;
  const outcome = await Promise.race([exited, new Promise((done) => (late = setTimeout(done, 4000, "상한 없이 기다림")))]);
  clearTimeout(late);
  assert.equal(outcome, 0, "상한(2초) 근처에서 끝난다");
  assert.ok(steps.includes("voice:g1:stay"));
});

test("봇 내리기(게이트웨이를 닫는 프레임)를 기다린 뒤 POToken 서버를 내린다", async () => {
  const { steps, proc, exited } = setup({ destroy: () => new Promise((done) => setTimeout(() => done(steps.push("client:closed")), 20)) });
  proc.emit("SIGTERM");
  assert.equal(await exited, 0);
  assert.deepEqual(steps.slice(steps.indexOf("client:destroy")), ["client:destroy", "client:closed", "pot:stop", "kill", "log:close"]);
});

test("봇 내리기가 멈춰도 상한만 기다리고 warn을 남긴 뒤 끝낸다. 실패해도 끝까지 간다", async () => {
  const from = sink.buffer.length;
  const stuck = setup({ destroy: () => new Promise(() => {}) });
  stuck.proc.emit("SIGTERM");
  let late: NodeJS.Timeout | undefined;
  const outcome = await Promise.race([stuck.exited, new Promise((done) => (late = setTimeout(done, 4000, "상한 없이 기다림")))]);
  clearTimeout(late);
  assert.equal(outcome, 0, "상한(2초) 근처에서 끝난다");
  assert.ok(stuck.steps.includes("pot:stop"));
  assert.ok(sink.buffer.slice(from).some((e) => e.level === "warn" && e.text.includes("디스코드 연결이 2초 안에 닫히지 않아")));

  const failing = setup({ destroy: async () => Promise.reject(new Error("이미 닫힘")) });
  failing.proc.emit("SIGTERM");
  assert.equal(await failing.exited, 0);
  assert.equal(failing.steps.at(-2), "kill");
});

// 대시보드의 다시 시작. 끄기와 같은 정리를 하고 다시 시작 코드로 나간다(실행기가 다시 실행한다)
test("다시 시작은 끄기와 같이 정리하고 다시 시작으로 적은 뒤 다시 시작 코드로 나간다. 그사이 신호가 와도 한 번만", async () => {
  const { steps, proc, exited, exits, shutdown } = setup();
  shutdown.restart("운영자");
  proc.emit("SIGINT");
  assert.equal(await exited, EXIT.restart);
  await new Promise((r) => setImmediate(r));
  assert.equal(exits(), 1);
  assert.deepEqual(steps, ["stay:stop", "save:g1:shutdown", 'status:g1:""', "release:g1:다시 시작(운영자)", "voice:g1:stay", "voice:g9:stay", "record:restart", "client:destroy", "pot:stop", "kill", "log:close"]);
});

test("다시 시작에서 공지를 고르면 세션을 저장하기 전에 보내고 보낸 수를 남긴다. 신호, 공지를 고르지 않은 다시 시작은 보내지 않는다", async () => {
  const from = sink.buffer.length;
  const announced = setup({ notices: () => [Promise.resolve(true), Promise.resolve(false)] });
  announced.shutdown.restart("운영자", { announce: true });
  assert.equal(await announced.exited, EXIT.restart);
  assert.deepEqual(announced.steps.slice(0, 3), ["stay:stop", "notice", "save:g1:shutdown"]);
  assert.ok(sink.buffer.slice(from).some((e) => e.text === "다시 시작 공지: 재생 중인 서버 2곳 중 1곳에 보냄"));

  const quiet = setup({ notices: () => [Promise.resolve(true)] });
  quiet.shutdown.restart("운영자");
  await quiet.exited;
  const signal = setup({ notices: () => [Promise.resolve(true)] });
  signal.proc.emit("SIGTERM");
  await signal.exited;
  assert.ok(!quiet.steps.includes("notice") && !signal.steps.includes("notice"));
});

test("공지가 예외를 던지거나 거절하거나 멈춰도 상한만 기다리고 세션을 저장한 뒤 나간다", async () => {
  for (const notices of [
    () => {
      throw new Error("채널 찾기 실패");
    },
    () => [Promise.reject(new Error("보내기 실패"))],
  ]) {
    const { steps, shutdown, exited } = setup({ notices });
    shutdown.restart("운영자", { announce: true });
    assert.equal(await exited, EXIT.restart);
    assert.ok(steps.includes("save:g1:shutdown"), steps.join());
  }
  const from = sink.buffer.length;
  const stuck = setup({ notices: () => [Promise.resolve(true), new Promise<boolean>(() => {})] });
  stuck.shutdown.restart("운영자", { announce: true });
  let late: NodeJS.Timeout | undefined;
  const outcome = await Promise.race([stuck.exited, new Promise((done) => (late = setTimeout(done, 5000, "상한 없이 기다림")))]);
  clearTimeout(late);
  assert.equal(outcome, EXIT.restart, "상한(3초) 근처에서 끝난다");
  assert.ok(stuck.steps.includes("save:g1:shutdown"));
  assert.ok(sink.buffer.slice(from).some((e) => e.text === "다시 시작 공지: 재생 중인 서버 2곳 중 1곳에 보냄(3초 안에 끝나지 않은 1곳은 그대로 진행)"));
});

test("신호가 두 번 들어와도(Windows의 Ctrl+C) 한 번만 정리한다", async () => {
  const { steps, proc, exited, exits } = setup();
  proc.emit("SIGINT");
  proc.emit("SIGINT");
  assert.equal(await exited, 0);
  await new Promise((r) => setImmediate(r));
  assert.equal(exits(), 1);
  assert.equal(steps.filter((s) => s.startsWith("save:")).length, 1);
});

test("기동이 실패하면 기동 실패로 적고, 봇, POToken 서버, 자식 프로세스, 로그 파일을 내리고, 곧바로가 아니라 잠시 뒤 받은 코드로 나간다", async () => {
  const steps: string[] = [];
  let potStopped: (() => void) | null = null;
  const exited = new Promise((resolve) => {
    stopFailedStart(
      { destroy: () => steps.push("client:destroy") },
      {
        potServer: { stop: () => (steps.push("pot:stop"), new Promise<"stopped">((done) => (potStopped = () => done("stopped")))) },
        logFile: { close: () => steps.push("log:close") },
        killAll: () => (
          steps.push("kill"),
          [
            { label: "ffmpeg:playback", pid: 11 },
            { label: "ffmpeg:playback", pid: 12 },
            { label: "yt-dlp", pid: 13 },
          ]
        ),
        exit: (code: number) => {
          steps.push(`exit:${code}`);
          resolve(code);
        },
        record: { end: (how) => void steps.push(`record:${how}`) },
      },
      75,
      0,
    );
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(steps, ["record:startup-failed", "client:destroy", "pot:stop"], "POToken 서버가 꺼지기를 기다리는 동안 나가지 않는다");
  potStopped!();
  assert.equal(await exited, 75);
  assert.deepEqual(steps, ["record:startup-failed", "client:destroy", "pot:stop", "kill", "log:close", "exit:75"]);
});

test("깨끗한 종료는 단계마다 info 한 줄을 차례로 남기고, 남은 자식 프로세스는 이름별 개수로 적는다", async () => {
  const from = sink.buffer.length;
  const { proc, exited } = setup();
  proc.emit("SIGINT");
  await exited;
  const lines = sink.buffer.slice(from).filter((e) => e.category === "core");
  assert.deepEqual(
    lines.filter((e) => e.level !== "info").map((e) => e.text.split(" Error")[0]),
    ["음성 연결 정리 실패: g8"],
    "실패만 info가 아니다(가짜 연결 g8이 일부러 실패한다)",
  );
  const steps = lines.filter((e) => e.level === "info" && !e.text.startsWith("음성 연결 정리: ")).map((e) => e.text);
  const last = steps.pop();
  assert.deepEqual(steps, ["종료 시작: 프로세스 종료(SIGINT)", "세션 저장: 서버 1곳", "음성 채널 상태 문구 지움: 1곳", "디스코드 연결 닫음", "POToken 서버 내림", "남은 자식 프로세스 정리: 3개 (ffmpeg:playback 2 · yt-dlp 1)"]);
  assert.equal(last, "종료 완료");
});
