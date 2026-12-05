// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/player/player.ts: 일시정지 의도가 버퍼링을 넘어 살아남는가.
// @discordjs/voice의 pause()는 재생 중일 때만 받는다. play(resource) 직후는 버퍼링이라, 그때 건 일시정지는
// 조용히 무시되고 곡이 재생된다(다시 시작 뒤 일시정지 상태를 복원할 때가 그렇다).

import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Player } from "../../src/player/player.ts";
import { fakePlayer } from "../helpers/fake.ts";
import { PauseState } from "../../src/player/pause-state.ts";

// @discordjs/voice와 같은 규칙: 상태가 바뀌면 그 상태 이름으로 이벤트, pause()는 playing에서만, unpause()는 paused에서만
class FakeAudio extends EventEmitter {
  state: { status: string };

  constructor(status: string) {
    super();
    this.state = { status };
  }

  to(next: string) {
    const old = this.state;
    this.state = { status: next };
    this.emit(next, old, this.state);
  }

  pause() {
    if (this.state.status !== "playing") return false;
    this.to("paused");
    return true;
  }

  unpause() {
    if (this.state.status !== "paused") return false;
    this.to("playing");
    return true;
  }
}

function makePlayer(status: string) {
  const audio = new FakeAudio(status);
  const pause = new PauseState(
    () => audio as never,
    () => {},
  );
  const p = fakePlayer({
    guild: { id: "g1" },
    audioPlayer: audio,
    pause,
    currentTrack: null,
    onAudioIdle() {},
    _trackLabel: Player.prototype._trackLabel,
    _showTrackInVoiceStatus: Player.prototype._showTrackInVoiceStatus,
    _onAudioState: Player.prototype._onAudioState,
  });
  Object.defineProperty(p, "paused", { get: () => pause.silent });
  Player.prototype._listenToAudioPlayer.call(p);
  // 가짜 오디오 플레이어의 상태를 옮기는 핸들
  return Object.assign(p, { audio });
}

test("버퍼링 중에 건 일시정지는 재생으로 넘어오는 순간 걸린다(다시 시작 뒤 복원에서도)", () => {
  const p = makePlayer("buffering");
  p.pause.setUser(true);
  assert.equal(p.paused, true, "의도는 받아 둔다");

  p.audio.to("playing");
  assert.equal(p.audio.state.status, "paused", "버퍼링 중에 건 일시정지가 걸려 있다");
  assert.equal(p.paused, true);
});

test("버퍼링 중에 풀었으면 그대로 재생한다", () => {
  const p = makePlayer("buffering");
  p.pause.setUser(true);
  p.pause.setUser(false);
  assert.equal(p.paused, false);

  p.audio.to("playing");
  assert.equal(p.audio.state.status, "playing");
});

test("사람의 멈춤이나 억제 사유가 하나라도 남아 있으면 계속 멈춘다", () => {
  const p = makePlayer("buffering");
  p.pause.setUser(true);
  p.pause.setHolds(["alone"]);
  p.pause.setHolds([]);

  p.audio.to("playing");
  assert.equal(p.audio.state.status, "paused");
});

test("멈춘 채 새 곡이 시작돼도(이동, 다음 곡) 멈춘 상태를 지킨다", () => {
  const p = makePlayer("idle");
  p.pause.setUser(true);
  p.audio.to("buffering");
  p.audio.to("playing");
  assert.equal(p.audio.state.status, "paused");
});

test("멈출 이유가 없는 재생은 건드리지 않는다", () => {
  const p = makePlayer("buffering");
  p.audio.to("playing");
  assert.equal(p.audio.state.status, "playing");
  assert.equal(p.paused, false);
});
