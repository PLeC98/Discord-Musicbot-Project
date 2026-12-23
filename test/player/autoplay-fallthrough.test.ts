// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/player/player.ts: 자동재생이 곡을 선택하지 못한 뒤의 상태.
// 후보가 0이어도(키워드 검색이 한 시간짜리 믹스만 줄 때) 대기열 소진 처리를 건너뛰지 않는다. 건너뛰면 끝난 곡이 currentTrack에 남아 패널이 멈춘다

import { test } from "node:test";
import assert from "node:assert/strict";
import { Player } from "../../src/player/player.ts";
import { PlaybackState } from "../../src/player/playback-state.ts";

const onTrackEnd = Player.prototype.onTrackEnd;

import { fakePlayer } from "../helpers/fake.ts";
import { useDefaultDocuments } from "../helpers/config-docs.ts";

useDefaultDocuments();

function makeTrack(title: string, duration = 100) {
  return { title, url: `https://y/${title}`, duration };
}

// 대기열 소진 처리까지 도는 하네스. playback-loop 테스트의 것은 반복 전이용이라 여기까지 오지 않는다.
function makePlayer({ autoplay = "off", current = makeTrack("A"), picked = false }: { autoplay?: string; current?: ReturnType<typeof makeTrack> | null; picked?: boolean } = {}) {
  const calls = { idleLeave: 0, playbackEnd: [] as string[], autoplay: 0, voiceStatus: 0 };
  return fakePlayer(
    {
      lifecycle: new PlaybackState(),
      watch: { stopOverflow() {}, stopBuffering() {}, stop() {}, startOverflow() {}, startBuffering() {} },
      currentTrack: current,
      playback: current ? { resource: { playbackDuration: (current.duration || 0) * 1000 } } : null,
      heldPositionMs: 0,
      retry: { used: 0, stalled: 0 },
      failedTracks: 0,
      failedLabels: [],
      _laterEnd: null,
      _runLaterEnd: Player.prototype._runLaterEnd,
      _scheduleEnd: Player.prototype._scheduleEnd,
      _closeEnd: Player.prototype._closeEnd,
      _toIdleOnEnd: Player.prototype._toIdleOnEnd,
      _endScheduled: false,
      _endWaiters: new Set(),
      _resetFailures: Player.prototype._resetFailures,
      previousTracks: [],
      loop: "off",
      queue: [],
      autoplay,
      _endReason: null,
      _stopWith: Player.prototype._stopWith,
      reconnect: { end: () => false },
      textChannel: null,
      persistence: { removeSession() {} },
      guild: { id: "g1", client: {} },
      _trackLabel: Player.prototype._trackLabel,
      getCurrentTime: Player.prototype.getCurrentTime,
      _describeEnd: Player.prototype._describeEnd,
      _recoverDrop: Player.prototype._recoverDrop,
      _countFailure: Player.prototype._countFailure,
      _playNext: Player.prototype._playNext,
      _continueAutoplay: Player.prototype._continueAutoplay,
      finishQueue: Player.prototype.finishQueue,
      warmer: { stop() {} },
      _cancelRest() {},
      _tellSkipped: Player.prototype._tellSkipped,
      showIdleVoiceStatus: Player.prototype.showIdleVoiceStatus,
      audioPlayer: { stop() {} },
      releaseAudioProtection() {},
      async updateVoiceStatus() {
        calls.voiceStatus++;
      },
      idle: {
        cancelEmpty() {},
        scheduleEmpty() {
          calls.idleLeave++;
        },
      },
      async playAutoplayNow() {
        calls.autoplay++;
        if (!picked) return false;
        this.currentTrack = makeTrack("자동재생곡");
        return true;
      },
      async play() {},
    },
    { calls },
  );
}

test("자동재생이 곡을 선택하지 못하면 대기열 소진 흐름으로 떨어진다", async () => {
  const p = makePlayer({ autoplay: "pop", picked: false });

  await onTrackEnd.call(p, "idle");

  assert.equal(p.calls.autoplay, 1, "자동재생을 시도는 한다");
  assert.equal(p.currentTrack, null, "끝난 곡을 들고 있으면 패널과 대기열이 멈춘다");
  assert.equal(p.calls.idleLeave, 1, "퇴장 예약까지 정상 종료 경로를 탄다");
  assert.equal(p.calls.voiceStatus, 1);
  assert.equal(p.autoplay, "pop", "한 번 못 찾았다고 장르를 꺼버리면 안 된다. 다음 곡에서 다시 시도한다");
});

test("자동재생이 곡을 선택하면 종료 흐름을 타지 않는다", async () => {
  const p = makePlayer({ autoplay: "pop", picked: true });

  await onTrackEnd.call(p, "idle");

  assert.equal(p.calls.autoplay, 1);
  assert.equal(p.currentTrack?.title, "자동재생곡");
  assert.equal(p.calls.idleLeave, 0, "다음 곡을 틀었으니 퇴장을 예약하면 안 된다");
});

test("자동재생이 꺼져 있으면 종전대로 대기열 소진", async () => {
  const p = makePlayer({ autoplay: "off" });

  await onTrackEnd.call(p, "idle");

  assert.equal(p.calls.autoplay, 0);
  assert.equal(p.currentTrack, null);
  assert.equal(p.calls.idleLeave, 1);
});
