// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/player/player.ts: 반복 모드 × 트랙 전이(자연 종료/스킵/이전곡) 계약
// 지키는 것:
//  1. 한 곡 반복 중 스킵은 현재 곡을 다시 틀고 대기열은 그대로다
//  2. 대기열 반복 중 이전곡은 중단곡을 대기열에 복제하지 않는다
//  3. 한 곡 반복 중 이전곡은 곡을 늘리지 않는다(두 곡이 번갈아 재생되지 않는다)
// onTrackEnd/previous를 프로토타입 메서드로 호출해 실 오디오/연결 없이 상태 전이만 검증한다.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Player } from "../../src/player/player.ts";
import { PlaybackState } from "../../src/player/playback-state.ts";
import type { QueuedTrack } from "../../src/player/track.ts";
import type { Loop } from "../../src/rules/loop-cycle.ts";
import { fake, fakePlayer } from "../helpers/fake.ts";
import type { CurrentPlayback } from "../../src/player/current-playback.ts";

const onTrackEnd = Player.prototype.onTrackEnd;
const previous = Player.prototype.previous;

function makeTrack(title: string, duration = 100): QueuedTrack {
  return { title, requestKey: `https://y/${title}`, pageUrl: "", platform: "youtube", duration };
}

type Options = { loop?: Loop; current?: QueuedTrack | null; queue?: QueuedTrack[]; history?: QueuedTrack[] };

function makePlayer({ loop = "off", current = null, queue = [], history = [] }: Options = {}) {
  // 튼 곡. 가짜 메서드가 this로 읽지 않게 바깥에 둔다
  const played: Array<{ title: string | null | undefined; ms: number }> = [];
  return fakePlayer(
    {
      lifecycle: new PlaybackState(),
      watch: { stopOverflow() {}, stopBuffering() {}, stop() {}, startOverflow() {}, startBuffering() {} },
      idle: { cancelEmpty() {}, scheduleEmpty() {}, stop() {} },
      currentTrack: current,
      // 입력이 온전히 끝난 재생(깨짐 표시 없음) → 곡 끝으로 판정
      playback: current ? { startOffsetMs: 0, resource: { playbackDuration: (current.duration || 0) * 1000 } } : null,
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
      previousTracks: history,
      loop,
      queue,
      autoplay: "off",
      _endReason: null,
      _stopWith: Player.prototype._stopWith,
      reconnect: { end: () => false },
      _clearSilentStop: Player.prototype._clearSilentStop,
      _silentStop: null,
      _restartsOnPrevious: Player.prototype._restartsOnPrevious,
      guild: { id: "g1", client: null },
      releaseAudioProtection() {},
      // 프로토타입을 잇지 않는 목이라 코드가 호출하는 헬퍼(로그 문구용 포함)는 여기 나열한다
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
      audioPlayer: { state: { status: "idle" }, stop() {} },
      async play(ms: number) {
        played.push({ title: this.currentTrack?.title, ms });
        this.playback = { startOffsetMs: ms, resource: { playbackDuration: 0 } };
        return { ok: true };
      },
    },
    { played },
  );
}

const titles = (arr: QueuedTrack[]) => arr.map((t) => t.title);

// ── 한 곡 반복 ────────────────────────────────────────────────

test("한곡 반복: 자연 종료 → 같은 곡 처음부터, 대기열, 기록 불변", async () => {
  const A = makeTrack("A");
  const p = makePlayer({ loop: "track", current: A, queue: [makeTrack("B"), makeTrack("C")] });

  await onTrackEnd.call(p, "idle");

  assert.deepEqual(p.played, [{ title: "A", ms: 0 }]);
  assert.equal(p.currentTrack, A);
  assert.deepEqual(titles(p.queue), ["B", "C"], "대기열 불변");
  assert.equal(p.previousTracks.length, 0, "기록 불변");
});

test("한곡 반복: 스킵도 현재 곡 재시작. 대기열을 진행시키지 않음", async () => {
  const A = makeTrack("A");
  const p = makePlayer({ loop: "track", current: A, queue: [makeTrack("B")] });

  await onTrackEnd.call(p, "skip");

  assert.deepEqual(p.played, [{ title: "A", ms: 0 }], "B로 넘어가지 않는다");
  assert.deepEqual(titles(p.queue), ["B"]);
});

test("한곡 반복: 반복 재생이 이전 곡 기록을 오염시키지 않음 (증식 씨앗 제거)", async () => {
  const p = makePlayer({ loop: "track", current: makeTrack("A"), queue: [] });

  for (let i = 0; i < 3; i++) await onTrackEnd.call(p, "idle");

  assert.equal(p.previousTracks.length, 0, "반복마다 A가 기록에 쌓이지 않는다");
});

test("한곡 반복 + 이전곡: 현재 곡 재시작, 곡 수 불변", async () => {
  const A = makeTrack("A");
  const p = makePlayer({ loop: "track", current: A, queue: [makeTrack("B")], history: [] });

  assert.equal(previous.call(p), true, "기록이 비어 있어도 재시작으로 동작");
  assert.deepEqual(titles(p.queue), ["B"], "previous()가 대기열을 건드리지 않음");
  assert.equal(p._endReason, "previous");

  await onTrackEnd.call(p, "previous");
  assert.deepEqual(p.played, [{ title: "A", ms: 0 }]);
  assert.equal(p.currentTrack, A);
  assert.deepEqual(titles(p.queue), ["B"]);
  assert.equal(p.previousTracks.length, 0);
});

// 대기열 반복에서는 끝난 곡이 대기열 끝으로 돌아가 대기열이 고리가 된다. 이전 곡은 고리 순서를 따른다(기록이 아니다)
test("큐 반복 + 이전곡: 지금 곡 바로 앞(대기열 맨 끝)을 튼다. 기록은 그대로", async () => {
  const [A, B, C, D] = ["A", "B", "C", "D"].map((t) => makeTrack(t));
  // A가 끝나 대기열 끝으로 돌아갔고(기록에도 남음) B를 트는 중에 D를 더했다
  const p = makePlayer({ loop: "queue", current: B, queue: [C, A, D], history: [A] });

  assert.equal(previous.call(p), true);
  await onTrackEnd.call(p, "previous");
  assert.equal(p.currentTrack, D, "기록의 A가 아니라 고리에서 B 바로 앞인 D");
  assert.deepEqual(titles(p.queue), ["B", "C", "A"]);
  assert.deepEqual(titles(p.previousTracks), ["A"], "기록은 그대로");

  assert.equal(previous.call(p), true);
  await onTrackEnd.call(p, "previous");
  assert.equal(p.currentTrack, A);
  assert.deepEqual(titles(p.queue), ["D", "B", "C"]);
});

test("큐 반복 + 이전곡: 대기열이 비었으면(고리에 지금 곡뿐) 지금 곡을 처음부터", async () => {
  const A = makeTrack("A");
  const p = makePlayer({ loop: "queue", current: A, queue: [], history: [] });

  assert.equal(previous.call(p), true, "기록이 없어도 된다");
  await onTrackEnd.call(p, "previous");
  assert.deepEqual(p.played, [{ title: "A", ms: 0 }]);
  assert.equal(p.currentTrack, A);
  assert.deepEqual(titles(p.queue), []);
  assert.equal(p.previousTracks.length, 0);
});

test("한곡 반복 + 대기열 점프(jump): 재시작이 아니라 선택한 곡으로 이동", async () => {
  const [A, B, C] = ["A", "B", "C"].map((t) => makeTrack(t));
  // jump 핸들러가 선택곡 C를 맨 앞으로 옮긴 상태
  const p = makePlayer({ loop: "track", current: A, queue: [C, B] });

  await onTrackEnd.call(p, "jump");

  assert.equal(p.currentTrack, C, "한곡 반복이어도 점프는 대기열 진행");
  assert.deepEqual(titles(p.queue), ["B"]);
  assert.deepEqual(titles(p.previousTracks), ["A"], "떠난 곡은 기록에 들어감");
});

test("skip(reason): 기본은 'skip', 점프는 'jump'를 종료 사유로 세움. 이미 멈추는 중이면 먼저 온 사유를 지킨다", () => {
  const skip = Player.prototype.skip;
  const p = makePlayer({ current: makeTrack("A") });
  skip.call(p);
  assert.equal(p._endReason, "skip");
  skip.call(p, "jump");
  assert.equal(p._endReason, "skip", "끝 처리(Idle)가 꺼내 가기 전에 겹친 멈춤");

  p._endReason = null; // 끝 처리가 꺼내 갔다
  skip.call(p, "jump");
  assert.equal(p._endReason, "jump");
});

// ── 대기열 반복 ─────────────────────────────────────────────────

test("큐 반복 + 이전곡: 복제 없이 총 곡 수 보존", async () => {
  const [A, B, C, D, E] = ["A", "B", "C", "D", "E"].map((t) => makeTrack(t));
  const p = makePlayer({ loop: "queue", current: C, queue: [D, E], history: [A, B] });

  previous.call(p);
  assert.deepEqual(titles(p.queue), ["E", "C", "D"], "고리에서 C 바로 앞인 E가 앞에, 중단곡 C가 그 뒤에");

  await onTrackEnd.call(p, "previous");

  assert.equal(p.currentTrack, E);
  assert.deepEqual(titles(p.queue), ["C", "D"], "중단곡 C는 한 번만 존재(큐 반복 재삽입 없음)");
  assert.deepEqual(titles(p.previousTracks), ["A", "B"], "기록은 건드리지 않고, 끝나지 않은 C는 기록에 안 들어감");
});

test("큐 반복: 자연 종료/스킵은 끝난 곡을 대기열 끝으로 (기존 동작 보존)", async () => {
  const A = makeTrack("A");
  const B = makeTrack("B");
  const p = makePlayer({ loop: "queue", current: A, queue: [B] });

  await onTrackEnd.call(p, "idle");

  assert.equal(p.currentTrack, B);
  assert.deepEqual(titles(p.queue), ["A"], "끝난 A가 대기열 끝으로 순환");
  assert.deepEqual(titles(p.previousTracks), ["A"]);
});

// 대기열 반복 중에는 끝난 곡이 기록과 대기열 끝 양쪽에 들어가 있는 게 정상 상태다.
// 위의 "복제 없이" 테스트는 기록의 곡이 대기열에 없는 상태에서 시작하므로 이 경우는 여기서 본다.
test("큐 반복 + 이전곡: 끝난 곡이 대기열 끝에 다시 들어가 있어도 곡 수가 그대로다", async () => {
  const [A, B, C] = ["A", "B", "C"].map((t) => makeTrack(t));
  const p = makePlayer({ loop: "queue", current: A, queue: [B, C] });

  await onTrackEnd.call(p, "idle");
  assert.deepEqual(titles(p.queue), ["C", "A"], "A가 끝나 대기열 끝으로");

  previous.call(p);
  await onTrackEnd.call(p, "previous");

  assert.equal(p.currentTrack, A);
  assert.deepEqual(titles(p.queue), ["B", "C"], "A가 앞과 끝에 두 번 있으면 안 된다");
});

test("큐 반복 + 이전곡: 복원 뒤(기록과 대기열이 다른 객체)에도 곡 수가 그대로다", async () => {
  const p = makePlayer({ loop: "queue", current: makeTrack("B"), queue: [makeTrack("C"), makeTrack("A")], history: [makeTrack("A")] });

  previous.call(p);
  await onTrackEnd.call(p, "previous");

  assert.equal(p.currentTrack?.title, "A");
  assert.deepEqual(titles(p.queue), ["B", "C"]);
});

// ── 조기 종료 재시도 ──────────────────────────────────────────

test("재시도 예산은 곡마다. 앞 곡이 다 쓰고 일시정지해 둔 뒤 넘긴 다음 곡은 처음부터 재시도한다", async () => {
  const [A, B] = ["A", "B"].map((t) => makeTrack(t));
  const p = makePlayer({ current: A, queue: [B] });
  // 예산을 다 쓰면 그 곡에서 일시정지해 둔다. 사람이 넘긴 것처럼 다음 곡으로 옮긴다
  const parked: Array<string | null | undefined> = [];
  p.park = () => {
    parked.push(p.currentTrack?.title);
    p.currentTrack = p.queue.shift() ?? null;
  };

  for (let i = 0; i < 5; i++) {
    p.playback = fake<CurrentPlayback>({ resource: { playbackDuration: 10_000, playStream: { readableEnded: false } } }); // 매번 10초쯤 가다 패킷 공급이 끊겨 멈춤
    await onTrackEnd.call(p, "idle");
  }

  assert.deepEqual(parked, ["A"]);
  assert.deepEqual(
    p.played.map((x) => x.title),
    ["A", "A", "B", "B"],
    "앞 곡의 소진된 카운터를 물려받으면 B는 재시도 없이 멈춘다",
  );
});

// ── 반복 없음 ─────────────────────────────────────────────────

test("반복 없음: 스킵은 다음 곡 진행 + 기록 (기존 동작 보존)", async () => {
  const A = makeTrack("A");
  const B = makeTrack("B");
  const p = makePlayer({ current: A, queue: [B] });

  await onTrackEnd.call(p, "skip");

  assert.equal(p.currentTrack, B);
  assert.deepEqual(titles(p.queue), []);
  assert.deepEqual(titles(p.previousTracks), ["A"]);
});

test("반복 없음: 이전곡 연타 체인. 중복 없이 기록을 거슬러 올라감", async () => {
  const [A, B, C, D] = ["A", "B", "C", "D"].map((t) => makeTrack(t));
  const p = makePlayer({ current: C, queue: [D], history: [A, B] });

  previous.call(p);
  await onTrackEnd.call(p, "previous");
  assert.equal(p.currentTrack, B);
  assert.deepEqual(titles(p.queue), ["C", "D"]);

  previous.call(p);
  await onTrackEnd.call(p, "previous");
  assert.equal(p.currentTrack, A);
  assert.deepEqual(titles(p.queue), ["B", "C", "D"]);
  assert.equal(p.previousTracks.length, 0, "기록 소진, 각 곡은 어디에도 중복되지 않음");
});
