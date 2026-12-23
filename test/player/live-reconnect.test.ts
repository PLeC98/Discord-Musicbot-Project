// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/player/live-reconnect.ts: 끊긴 라이브를 열릴 때까지 되풀이해 연다. 실패의 종류와 다음 곡이 있는지에 따라 그만두고, 기다리는 동안 누른 버튼, 정리, 음성 복구를 놓치지 않는다

import * as h from "../helpers/player-harness.ts";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import * as playerEvents from "../../src/player/events.ts";
import { SsrfError } from "../../src/infra/safe-url.ts";
import { codedError } from "../../src/rules/error-kind.ts";
import { playState, soundAttached } from "../../src/ui/player-status.ts";
import { fake } from "../helpers/fake.ts";
import { testText } from "../helpers/log-text.ts";
import type { CurrentPlayback } from "../../src/player/current-playback.ts";
import type { Player } from "../../src/player/player.ts";

const { behavior } = h;
const tracks = await import("../helpers/tracks.ts");
const URL_LIVE = "https://radio.test/live.mp3";
const MINUTE = 60_000;

const notices: string[] = [];
playerEvents.on("notice", (_player, code) => notices.push(code));

beforeEach(() => {
  h.reset();
  notices.length = 0;
});

const refused = (status: number) => codedError("direct-unavailable", testText("열지 못함"), { cause: Object.assign(new Error(`HTTP ${status}`), { status }) });
const body = () => Object.assign(new PassThrough(), { live: true, bounded: false, endless: true });

function cached(id: string) {
  const track = tracks.youtube(id);
  h.seedCache(`yt:${id}`, track);
  return track;
}

/** 라디오를 듣던 중에 끊긴 플레이어. answers가 다시 열 때마다의 답이다(마지막 것을 되풀이한다) */
function dropped(answers: Array<unknown>, onSleep?: (at: number, player: Player) => void) {
  const p = h.makePlayer();
  const clock = h.fastReconnect(p, (at) => onSleep?.(at, p));
  const radio = tracks.direct(URL_LIVE, { isLive: true, liveStatus: "is_live" });
  p.currentTrack = radio;
  p.playback = fake<CurrentPlayback>({ track: radio, live: true, input: { exitCode: 0, broken: testText("라디오 연결이 닫힘") }, resource: { playbackDuration: 90_000, playStream: { destroy() {} } } });
  behavior.stream = () => ({ url: URL_LIVE, platform: "direct", liveStatus: "is_live" });
  const tries: number[] = [];
  behavior.directStream = () => {
    const answer = answers[Math.min(tries.length, answers.length - 1)];
    tries.push(clock.at);
    if (answer instanceof Error) throw answer;
    return body();
  };
  return { p, radio, clock, tries };
}

test("첫 시도가 실패해도 바로 넘기지 않는다. 송출이 돌아오면 같은 방송을 잇는다", async () => {
  for (const error of [refused(404), refused(403), refused(503), codedError("direct-unavailable", testText("열지 못함"), { cause: new SsrfError(testText("DNS 실패")) }), codedError("unsupported-link", testText("웹 페이지"))]) {
    const { p, radio, tries } = dropped([error, error, "열림"]);
    const next = cached("aaaaaaaaaaa");
    p.queue = [next];

    await p.onTrackEnd("idle");
    h.dispose(p);

    assert.equal(p.currentTrack, radio, error.message);
    assert.deepEqual(p.queue, [next]);
    assert.deepEqual(tries, [1000, 3000, 6000]);
    assert.equal(p.reopening, false);
    assert.deepEqual(notices, []);
  }
});

test("다음 곡이 있으면 15초 안에 넘기고, 다시 연결하지 못했다고 알린다. 실패로 세지 않는다", async () => {
  const { p, radio, clock } = dropped([refused(404)]);
  const next = cached("bbbbbbbbbbb");
  p.queue = [next];

  await p.onTrackEnd("idle");
  h.dispose(p);

  assert.equal(p.currentTrack, next);
  assert.equal(p.previousTracks.at(-1), radio);
  assert.ok(clock.at >= 6000 && clock.at <= 15_000, `${clock.at}ms`);
  assert.deepEqual(notices, ["live-lost"]);
  assert.equal(p.failedTracks, 0);
});

test("다음 곡이 없으면 10분, 24/7 자리면 6시간까지 기다린다. 한 번만 알린다", async () => {
  for (const [seated, limit] of [
    [false, 10 * MINUTE],
    [true, 360 * MINUTE],
  ] as const) {
    notices.length = 0;
    const { p, clock, tries } = dropped([refused(404)]);
    p.idle.seated = () => seated;

    await p.onTrackEnd("idle");
    h.dispose(p);

    assert.equal(p.currentTrack, null);
    assert.ok(clock.at > limit - 6 * MINUTE && clock.at <= limit, `${clock.at / MINUTE}분`);
    assert.ok(tries.length < 100, `${tries.length}번`);
    assert.deepEqual(notices, ["live-reconnecting", "live-lost"]);
  }
});

test("오래 기다리는 중에 곡을 추가하면 곧 그 곡으로 넘어간다", async () => {
  const next = cached("ccccccccccc");
  const { p, clock } = dropped([refused(404)], (at, player) => {
    if (at >= 2 * MINUTE && !player.queue.length && player.reopening) player.queue = [next];
  });

  await p.onTrackEnd("idle");
  h.dispose(p);

  assert.equal(p.currentTrack, next);
  assert.ok(clock.at < 2 * MINUTE + 2000, `${clock.at}ms`);
});

test("방송이 끝난 것이 확실하면(410) 바로 넘기고 알리지 않는다. 봇 쪽이 막혔으면 되풀이하지 않고 일시정지해 둔다", async () => {
  const gone = dropped([refused(410)]);
  const next = cached("ddddddddddd");
  gone.p.queue = [next];
  await gone.p.onTrackEnd("idle");
  h.dispose(gone.p);
  assert.equal(gone.p.currentTrack, next);
  assert.equal(gone.tries.length, 1);
  assert.deepEqual(notices, []);

  const blocked = dropped([codedError("encoder-unavailable", testText("워커 없음"))]);
  blocked.p.queue = [next];
  await blocked.p.onTrackEnd("idle");
  h.dispose(blocked.p);
  assert.equal(blocked.p.currentTrack, blocked.radio);
  assert.equal(blocked.p.lifecycle.parked, true);
  assert.equal(blocked.tries.length, 1);
});

test("기다리는 동안 다음 곡, 이전 곡, 대기열 점프를 누르면 곧바로 따른다", async () => {
  for (const press of ["skip", "previous", "jump"] as const) {
    const before = cached("eeeeeeeeeee");
    const next = cached("fffffffffff");
    let pressed = false;
    const { p, radio, clock } = dropped([refused(404)], (at, player) => {
      if (at < MINUTE || pressed) return;
      pressed = true;
      player.queue = press === "previous" ? [] : [next];
      if (press === "previous") player.previous();
      else player.skip(press);
    });
    p.previousTracks = [before];

    await p.onTrackEnd("idle");
    h.dispose(p);

    assert.equal(p.currentTrack, press === "previous" ? before : next, press);
    if (press === "previous") assert.deepEqual(p.queue, [radio]);
    assert.ok(clock.at < MINUTE + 2000, `${press}: ${clock.at}ms`);
    assert.deepEqual(notices.splice(0), ["live-reconnecting"], "누른 것이라 연결하지 못했다고 알리지 않는다");
  }
});

test("기다리는 동안 24/7 자리에서 정지하면 곡 없이 기다린다. 봇이 나가면 더 열지 않는다", async () => {
  let done = false;
  const stopped = dropped([refused(404)], (at, player) => {
    if (at < MINUTE || done) return;
    done = true;
    void player.stopStaying();
  });
  await stopped.p.onTrackEnd("idle");
  h.dispose(stopped.p);
  assert.equal(stopped.p.currentTrack, null);
  assert.equal(stopped.p._halting, false);
  assert.ok(stopped.clock.at < MINUTE + 2000);

  let left = false;
  const gone = dropped([refused(404)], (at, player) => {
    if (at < MINUTE || left) return;
    left = true;
    void player.dispose({ reason: testText("나가기"), session: "keep", end: "leave" });
  });
  await gone.p.onTrackEnd("idle");
  h.dispose(gone.p);
  assert.equal(gone.p.lifecycle.phase, "disposed");
  assert.ok(gone.tries.every((at) => at < MINUTE + 1000));
});

test("음성 복구 중에는 열지도 그만두지도 않는다. 복구되면 곧바로 연다", async () => {
  let recovering = false;
  const { p, radio, tries } = dropped([refused(404), "열림"], (at, player) => {
    if (at >= 2000 && at < 5 * MINUTE) recovering = true;
    else if (at >= 5 * MINUTE && recovering) {
      recovering = false;
      void player.onVoiceRecovered();
    }
  });
  Object.defineProperty(p, "isVoiceRecovering", { get: () => recovering });
  const next = cached("ggggggggggg");
  p.queue = [next];

  await p.onTrackEnd("idle");
  h.dispose(p);

  assert.equal(p.currentTrack, radio);
  assert.equal(tries.length, 2);
  assert.ok(tries[1] >= 5 * MINUTE && tries[1] < 5 * MINUTE + 2000, `${tries[1]}ms`);
});

test("다시 여는 동안 화면에는 곡이 재생 중으로 보인다", async () => {
  const seen = new Set<string>();
  const { p } = dropped([refused(404), "열림"], (_at, player) => seen.add(`${soundAttached(player)} ${playState(player)}`));

  await p.onTrackEnd("idle");
  h.dispose(p);

  assert.deepEqual([...seen], ["true playing"]);
});

test("HLS: 끊기기 전 목록의 맨 끝 세그먼트는 다시 열기가 몇 번 실패해도 다음 시도에 전달된다", async () => {
  const { p } = dropped([]);
  (p.playback as CurrentPlayback).newestPart = () => "7 /s7.ts";
  const after: unknown[] = [];
  behavior.directStream = (_url, opts) => {
    after.push(opts?.reopen?.after);
    if (after.length < 3) throw refused(404);
    return Object.assign(body(), { newestPart: () => "9 /s9.ts" });
  };

  await p.onTrackEnd("idle");
  h.dispose(p);

  assert.deepEqual(after, ["7 /s7.ts", "7 /s7.ts", "7 /s7.ts"]);
  assert.equal(p.playback?.newestPart?.(), "9 /s9.ts");
});
