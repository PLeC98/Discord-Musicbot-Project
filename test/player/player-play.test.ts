// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/player/player.ts, src/player/start-playback.ts: Player.play()의 지금 동작을 분기마다 고정한다(실행한 ffmpeg와 입력, 오디오 캐시에 쓴 것, 끝난 뒤 상태).
// 옳고 그름이 아니라 바뀐 것을 드러내는 테스트라, 동작을 고칠 때 이 테스트도 같이 고친다

import * as h from "../helpers/player-harness.ts";
import config from "../../src/config/index.ts";
import sink from "../../src/infra/log/sink.ts";
import logger from "../../src/infra/log/logger.ts";
import * as audioCache from "../../src/store/audio-cache.ts";
import * as loudness from "../../src/store/loudness.ts";
import * as guildSettings from "../../src/store/guild-settings.ts";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { renderLogText } from "../../src/infra/log/log-text.ts";
import { AudioSplicer } from "../../src/media/audio-splicer.ts";
import { gainOf } from "../../src/rules/volume-gain.ts";
import { AudioPlayerStatus, StreamType } from "@discordjs/voice";
import { PassThrough, Readable } from "node:stream";
import { EventEmitter } from "node:events";
import { md5 } from "../../src/rules/audio-key-of.ts";
import { codedError, codeOf } from "../../src/rules/error-kind.ts";
import { recordPanel } from "../helpers/panel-events.ts";
import type { FakeChild } from "../helpers/player-harness.ts";
import { asText } from "../../src/infra/log/log-text.ts";
import type { Player } from "../../src/player/player.ts";
import type { QueuedTrack } from "../../src/player/track.ts";
import type { StreamInfo } from "../../src/sources/stream-url.ts";
import type { Layout } from "../../src/rules/seek-index/plan.ts";
import type { Segments, SkipSegment } from "../../src/sources/sponsor-block.ts";
import { testText } from "../helpers/log-text.ts";

const { calls, behavior } = h;

beforeEach(() => h.reset());

const tracks = await import("../helpers/tracks.ts");

const yt = tracks.youtube;
const argsOf = (child: FakeChild) => child.args.join(" ");

// SponsorBlock 응답. 구간만 테스트가 정한다
const segments = (skipSegments: SkipSegment[]): Segments => ({ skipSegments, highlightAt: null, source: "live" });

// 캐시 전환을 요청하면 그 재생의 곡을 적고 전환을 예약했다고 반환하는 플레이어
class SwitchAsked extends h.Player {
  asked: QueuedTrack[] = [];
  override _planCacheSwitch(_splicer: unknown, pb: { track: QueuedTrack }) {
    this.asked.push(pb.track);
    return true;
  }
}

// 한 테스트가 끝나면 타이머를 남기지 않는다
async function playOnce(player: Player, seekMs = 0) {
  try {
    return await player.play(seekMs);
  } finally {
    h.dispose(player);
  }
}

// ── 캐시에서 튼다 ──────────────────────────────────────────────────────

test("캐시 파일이 있으면 스트림을 받지 않고 파일로 튼다", async () => {
  const track = yt("aaaaaaaaaaa");
  const file = h.seedCache("yt:aaaaaaaaaaa", track, { durationSec: 201 });
  const p = h.makePlayer();
  p.currentTrack = track;
  behavior.stream = () => assert.fail("캐시가 있으면 스트림을 묻지 않는다");

  const r = await playOnce(p);

  assert.equal(r.ok, true);
  assert.equal(calls.spawns.length, 1);
  assert.equal(calls.spawns[0].label, "playback");
  assert.match(argsOf(calls.spawns[0]), new RegExp(`-i ${file.replace(/[\\.]/g, "\\$&")}`));
  assert.equal(calls.downloads.length, 0, "이미 있으니 다운로드하지 않는다");
  assert.equal(calls.fetches.length, 0);
  assert.equal(h.fakeAudioOf(p).played.length, 1);
  assert.equal(calls.resources[0].input.source, calls.spawns[0].stdout, "파일 분기는 스플라이서를 끼우지 않는다");
  // 캐시에 적힌 길이는 캐시된 음원을 잰 값이다. 보이던 값(180)과 2초 넘게 다르니 표시도 바꾼다
  assert.equal(p.currentTrack.duration, 201);
  assert.equal(p.playback?.lengthMs, 201_000, "곡 끝 판정은 이 음원의 길이를 본다");
  assert.equal(p.lifecycle.phase, "playing");
});

test("재생 단계: 틀지 못하면 idle로 돌아오고, 정지하면 disposed", async () => {
  const p = h.makePlayer();
  const r = await playOnce(p); // 대기열이 비었다
  assert.equal(r.ok, false);
  assert.equal(p.lifecycle.phase, "idle");
  assert.equal(p.isPlayStarting, false);

  await p.dispose({ reason: testText("정지"), session: "remove", end: "stop" });
  assert.equal(p.lifecycle.phase, "disposed");
});

test("캐시에서 틀어도 오디오 캐시에 재생을 적는다", async () => {
  const track = yt("bbbbbbbbbbb");
  h.seedCache("yt:bbbbbbbbbbb", track);
  const p = h.makePlayer();
  p.currentTrack = track;

  await playOnce(p);

  assert.equal(h.audioRow("yt:bbbbbbbbbbb")?.play_count, 1);
  const row = h.lookupRow(track.requestKey);
  assert.equal(row?.audio_url, "https://www.youtube.com/watch?v=bbbbbbbbbbb");
  assert.equal(row?.title_verified, 0, "캐시 분기는 영상 제목을 못 받아 확인 안 됨으로 적는다");
});

test("같은 곡을 이어 틀면(위치 이동, 구간 건너뛰기, 복구) 재생 횟수를 세지 않는다. 새로 틀면 센다", async () => {
  const track = yt("ccccccccccc");
  h.seedCache("yt:ccccccccccc", track);
  const p = h.makePlayer();
  p.currentTrack = track;
  try {
    await p.play(0);
    await p.seek(30_000, "highlight");
    await p.seek(30_000, "dashboard");
    await p.play(60_000, { continued: true });
    assert.equal(h.audioRow("yt:ccccccccccc")?.play_count, 1, "처음 한 번만");
    await p.play(0); // 한 곡 반복, 다음 곡처럼 새로 튼다
    assert.equal(h.audioRow("yt:ccccccccccc")?.play_count, 2);
  } finally {
    h.dispose(p);
  }
});

test("캐시 파일은 키 경로에서만 찾는다. 다른 경로의 파일은 쓰지 않고 스트림으로 튼다", async () => {
  const track = yt("ccccccccccc");
  const other = h.writeCacheFile("yt:다른-자리");
  const p = h.makePlayer();
  p.currentTrack = track;
  behavior.stream = () => ({ url: "https://media.test/cc", duration: 100 });

  await playOnce(p);

  assert.equal(calls.spawns[0].label, "stream");
  assert.ok(!calls.spawns[0].args.includes(other));
});

test("캐시로 튼 곡은 퇴거에서 보호한다", async () => {
  const track = yt("ddddddddddd");
  h.seedCache("yt:ddddddddddd", track);
  const p = h.makePlayer();
  p.currentTrack = track;

  await playOnce(p);

  assert.equal(audioCache._protectedKeys.get(p.guild.id), "yt:ddddddddddd");
  assert.ok(audioCache._liveKeys().has("yt:ddddddddddd"));
  p.releaseAudioProtection();
});

test("인코딩 워커를 쓸 수 없으면 ffmpeg를 띄우기 전에 encoder-unavailable로 실패한다", async () => {
  const track = yt("ccccccccccc");
  h.seedCache("yt:ccccccccccc", track);
  const p = h.makePlayer();
  p.currentTrack = track;
  behavior.encoder = () => false;

  const r = await playOnce(p);

  assert.equal(r.ok, false);
  assert.equal(codeOf(r.error), "encoder-unavailable");
  assert.equal(calls.spawns.length, 0);
});

// ── 스트림으로 튼다 ────────────────────────────────────────────────────

test("캐시가 없으면 스트림을 파이프로 먹이고 뒤에서 캐시를 다운로드한다", async () => {
  const track = yt("eeeeeeeeeee");
  const p = h.makePlayer();
  p.currentTrack = track;
  behavior.stream = () => ({ url: "https://media.test/a", duration: 190, platform: "youtube", httpHeaders: { "User-Agent": "yt-dlp" } });

  const r = await playOnce(p);

  assert.equal(r.ok, true);
  assert.equal(calls.fetches.length, 1, "길이를 모르는 주소는 단일 GET");
  assert.equal(calls.fetches[0].url, "https://media.test/a");
  assert.deepEqual(calls.fetches[0].init.headers, { "User-Agent": "yt-dlp" }, "yt-dlp가 준 헤더를 그대로");
  assert.equal(calls.spawns.length, 1);
  assert.equal(calls.spawns[0].label, "stream");
  assert.ok(calls.spawns[0].args.includes("pipe:0"));
  assert.equal(calls.downloads.length, 1, "재생과 동시에 캐시를 다운로드한다");
  assert.ok(calls.resources[0].input.source instanceof AudioSplicer, "스트림 분기는 갭리스 전환을 위해 스플라이서를 끼운다");
  assert.equal(p.currentTrack.duration, 180, "보이던 길이를 지킨다(스트림이 준 길이도 출처가 준 값이다)");
  assert.equal(p.playback?.lengthMs, 190_000, "곡 끝 판정은 트는 음원의 길이(스트림이 준 값)를 본다");
});

test("캐시 상한보다 긴 곡은 스트림으로만 틀고 캐시를 다운로드하지 않는다. 길이는 스트림이 알려 준 것을 본다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("lllllllllll");
  behavior.stream = () => ({ url: "https://media.test/long", duration: 2 * 3600 });

  const r = await playOnce(p);

  assert.equal(r.ok, true);
  assert.equal(calls.fetches.length, 1);
  assert.equal(calls.downloads.length, 0, "기본 상한 60분");
  assert.ok(calls.resources[0].input.source instanceof AudioSplicer, "다운로드 없이도 스트림 분기로 연다");
});

test("단일 GET: 응답 헤더 대기에 신호를 걸고, 무응답 감시를 거친 본문이 ffmpeg에 그대로 들어간다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("hhhhhhhhhhh");
  behavior.stream = () => ({ url: "https://media.test/c", duration: 100 });
  behavior.fetch = () => ({ ok: true, status: 200, body: Readable.from([Buffer.from("앞부분")]) });

  await playOnce(p);
  await new Promise((done) => setImmediate(done));

  assert.ok(calls.fetches[0].init.signal instanceof AbortSignal);
  assert.equal(Buffer.concat(calls.spawns[0].written).toString(), "앞부분");
});

test("헤더를 안 준 스트림은 브라우저 User-Agent로 받는다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("fffffffffff");
  behavior.stream = () => ({ url: "https://media.test/b", duration: 100 });

  await playOnce(p);

  assert.match(calls.fetches[0].init.headers["User-Agent"] ?? "", /Mozilla/);
});

test("전체 길이(clen)를 아는 주소는 청크로 나눠 받는다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("ggggggggggg");
  behavior.stream = () => ({ url: "https://rr1.googlevideo.com/videoplayback?clen=4096&x=1", duration: 100 });

  await playOnce(p);

  assert.equal(calls.fetches.length, 0);
  assert.equal(calls.chunked.length, 1);
  assert.equal(calls.chunked[0].totalBytes, 4096);
});

// ── 긴 곡의 위치 이동: 인덱스로 키프레임 바이트부터(media/seek-start) ──

const LONG = "https://rr1.googlevideo.com/videoplayback?clen=120000000&x=1";
const found = (over: Partial<{ startByte: number; startedAtMs: number }> = {}) => ({
  ok: true as const,
  start: { header: Buffer.from("HEAD"), startByte: 90_000_000, startedAtMs: 4_490_000, expectStart: { bytes: 4, check: () => true }, ...over },
});

test("위치 이동: 색인이 있으면 청크 스트림을 헤더, 키프레임 바이트로 열고, ffmpeg는 키프레임과의 차이만 -ss로 건너뛴다", async () => {
  const p = h.makePlayer();
  // 곡 길이는 스트림이 알려 준 것이 먼저다(표시 길이와 다를 수 있다)
  p.currentTrack = yt("seekidx0001", { duration: 100 });
  behavior.stream = () => ({ url: LONG, duration: 6000 });
  behavior.seekStart = () => found();

  const r = await playOnce(p, 4_500_000);

  assert.equal(r.ok, true);
  assert.deepEqual(
    calls.seeks.map((q) => [q.url, q.totalBytes, q.startMs, q.durationMs]),
    [[LONG, 120_000_000, 4_500_000, 6_000_000]],
  );
  const [opts] = calls.chunked;
  assert.deepEqual([opts.startByte, typeof opts.expectStart?.check], [90_000_000, "function"]);
  const args = calls.spawns[0].args;
  assert.equal(args[args.indexOf("-ss") + 1], "10.000000");
  // 헤더는 받은 바이트 앞에 붙어 ffmpeg로 먼저 간다
  calls.chunkedStreams[0].write("BODY");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(Buffer.concat(calls.spawns[0].written).toString(), "HEADBODY");
});

test("위치 이동: 인덱스 문제로 열리지 않으면 처음부터 다시 연다. 주소, 네트워크 문제면 다시 열지 않는다", async () => {
  for (const [what, failure, opens] of [
    ["인덱스 문제", Object.assign(new Error("받은 첫 바이트가 키프레임이 아닙니다"), { permanent: true, seekMismatch: true }), 2],
    ["주소 문제", Object.assign(new Error("Range 요청 실패: HTTP 404"), { permanent: true, status: 404 }), 1],
  ] as const) {
    h.reset();
    const p = h.makePlayer();
    p.currentTrack = yt("seekidx0002", { duration: 6000 });
    behavior.stream = () => ({ url: LONG, duration: 6000 });
    behavior.seekStart = () => found();
    behavior.chunked = (opts) => {
      if (opts.startByte) throw failure;
    };
    behavior.download = () => Promise.reject(new Error("받기도 실패"));

    await playOnce(p, 4_500_000);

    assert.equal(calls.chunked.length, opens, what);
    if (opens === 2) assert.equal(calls.chunked[1].startByte, undefined, "둘째는 처음부터");
  }
});

test("위치 이동 뒤 입력이 깨져 그 위치부터 다시 열 때도 같은 주소로 색인을 다시 물어 키프레임부터 받는다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("seekidx0005", { duration: 6000 });
  behavior.stream = () => ({ url: LONG, duration: 6000 });
  behavior.seekStart = (q) => found({ startedAtMs: q.startMs - 5000 });
  try {
    assert.equal((await p.play(4_500_000)).ok, true);
    Object.assign(p.playback!.resource!, { playbackDuration: 30_000 });
    p.playback!.input!.mark(testText("입력 스트림 오류: ECONNRESET"));

    await p.onTrackEnd("idle");

    assert.deepEqual(
      calls.seeks.map((q) => [q.url, q.startMs]),
      [
        [LONG, 4_500_000],
        [LONG, 4_530_000],
      ],
    );
    assert.equal(calls.chunked.length, 2);
    assert.equal(calls.chunked[1].startByte, 90_000_000, "다시 연 것도 키프레임부터");
  } finally {
    h.dispose(p);
  }
});

test("위치 이동: 처음 위치(0)는 색인을 묻지 않고, 색인이 없으면 처음부터 받는다. 헤더 요청이 한도를 넘으면 warn", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("seekidx0003", { duration: 6000 });
  behavior.stream = () => ({ url: LONG, duration: 6000 });
  await playOnce(p);
  assert.equal(calls.seeks.length, 0);

  h.reset();
  const q = h.makePlayer();
  q.currentTrack = yt("seekidx0004", { duration: 6000 });
  behavior.stream = () => ({ url: LONG, duration: 6000 });
  behavior.seekStart = () => ({ ok: false, why: "헤더 요청이 3초를 넘김", slow: true });
  const from = sink.buffer.length;
  await playOnce(q, 4_500_000);
  assert.equal(calls.chunked[0].startByte, undefined);
  const lines = sink.buffer.slice(from).map((e) => `${e.level} ${e.text}`);
  assert.ok(
    lines.some((l) => /^warn 인덱스 불러오기 실패\(처음부터 스트리밍\): .* \| 헤더 요청이 3초를 넘김$/.test(l)),
    lines.join(" / "),
  );
});

test("위치 이동: 색인 요청의 주소가 거절되면(4xx) 처음부터 받지 않는다. 앞 광고 시간이면 기다렸다 색인으로 다시 연다. 5xx는 지금처럼 처음부터", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("seekidx0005", { duration: 6000 });
  behavior.stream = () => ({ url: LONG, duration: 6000, availableAt: Date.now() / 1000 + 0.2 });
  let asks = 0;
  behavior.seekStart = () => (++asks === 1 ? { ok: false, why: "헤더 요청이 HTTP 403", refused: 403 } : found());
  behavior.download = () => Promise.reject(new Error("받기 실패")); // 캐시로 넘어가 가려지지 않게 한다
  const from = sink.buffer.length;
  try {
    const r = await playOnce(p, 4_500_000);
    assert.equal(r.ok, true);
    assert.equal(asks, 2, "기다린 뒤 색인을 다시 묻는다");
    assert.deepEqual(
      calls.chunked.map((c) => c.startByte),
      [90_000_000],
      "처음부터 받는 요청을 보내지 않았다",
    );
    assert.ok(!sink.buffer.slice(from).some((e) => e.text.startsWith("탐색 인덱스 조회 실패")), "처음부터 받는다는 줄을 남기지 않는다");
  } finally {
    h.dispose(p);
  }

  h.reset();
  const q = h.makePlayer();
  q.currentTrack = yt("seekidx0006", { duration: 6000 });
  behavior.stream = () => ({ url: LONG, duration: 6000 });
  behavior.seekStart = () => ({ ok: false, why: "헤더를 받지 못함: 헤더 요청이 HTTP 503", failed: true });
  await playOnce(q, 4_500_000);
  assert.equal(calls.chunked[0].startByte, undefined, "5xx는 처음부터");
});

// 방송이 끝나고 다시보기를 다 만들기 전(post_live)의 유튜브 소리는 세그먼트 목록뿐이다. 주소 하나로 열면 첫 세그먼트(2초)만 틀고 끝난다
test("세그먼트 목록으로만 주는 소리는 위치가 든 세그먼트부터 받아 파이프로 넘기고, 세그먼트 안의 나머지만 -ss로 건너뛴다", async () => {
  const fragments = { base: "https://rr1.googlevideo.com/videoplayback?live=1&x=1", count: 10 };
  const p = h.makePlayer();
  p.currentTrack = yt("pppppppppp1", { duration: 20 });
  behavior.stream = () => ({ url: fragments.base, duration: 20, protocol: "http_dash_segments", liveStatus: null, fragments });

  await playOnce(p, 5_000);

  assert.equal(calls.fragments.length, 1);
  assert.deepEqual({ ...calls.fragments[0], headers: undefined }, { fragments, durationMs: 20_000, startMs: 5_000, headers: undefined });
  const args = argsOf(calls.spawns[0]);
  assert.ok(args.includes("-i pipe:0"), args);
  assert.ok(args.includes("-ss 1.000"), `세그먼트 하나가 2초라 5초는 셋째 세그먼트(4초)부터 받고 1초를 건너뛴다: ${args}`);
  assert.equal(asText(p.playback?.input?.kind ?? ""), "세그먼트");
  assert.equal(p.playback?.live, false);
});

test("주소로 여는 스트림(HLS, DASH)인데 주소가 http(s)가 아니면 ffmpeg에 넘기지 않는다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("fffffffffff", { duration: 20 });
  behavior.stream = () => ({ url: "file:///etc/passwd", duration: 20, protocol: "m3u8_native", liveStatus: null });
  await playOnce(p).catch(() => undefined);
  assert.deepEqual(
    calls.spawns.map((child) => argsOf(child)).filter((args) => args.includes("file:")),
    [],
  );
});

// 유튜브는 앞 광고가 붙은 응답이면 광고가 끝날 때까지 본편 요청을 403으로 막는다. yt-dlp는 그 시각을 available_at으로 준다
test("앞 광고로 막힌 스트림(403)은 광고가 끝나는 시각까지 기다렸다 한 번 더 연다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("ddddddddddd");
  behavior.stream = () => ({ url: "https://rr1.googlevideo.com/videoplayback?clen=4096&x=2", duration: 100, availableAt: Date.now() / 1000 + 0.2 });
  let opens = 0;
  behavior.chunked = () => {
    opens++;
    if (opens === 1) throw Object.assign(new Error("Range 요청 실패: HTTP 403"), { status: 403 });
  };
  behavior.download = () => Promise.reject(new Error("받기 실패")); // 캐시로 넘어가 가려지지 않게 한다
  const started = Date.now();

  const r = await playOnce(p);

  assert.equal(r.ok, true);
  assert.equal(calls.chunked.length, 2, "곧바로 한 번, 기다린 뒤 한 번");
  assert.ok(Date.now() - started >= 150, "광고가 끝나는 시각까지 기다렸다");
  assert.equal(calls.downloads.length, 1);
});

// 다시 쓴 주소(받아 둔 영상 정보, 직전 재생)는 추출한 IP에 묶여 망을 옮기면 안 열린다
test("다시 쓴 주소가 열리지 않으면 새로 받아 한 번 더 연다. 위치 이동 때 다시 쓸 주소도 새 것이다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("rfrfrfrfrfr");
  const asked: boolean[] = [];
  behavior.stream = (_track, options) => {
    asked.push(options?.fresh === true);
    return options?.fresh ? { url: "https://rr1.googlevideo.com/videoplayback?clen=4096&n=new", duration: 100 } : { url: "https://rr1.googlevideo.com/videoplayback?clen=4096&n=old", duration: 100, reused: true };
  };
  behavior.chunked = (opts) => {
    if (opts.url.endsWith("n=old")) throw Object.assign(new Error("Range 요청 실패: HTTP 403"), { status: 403 });
  };
  behavior.download = () => Promise.reject(new Error("받기 실패")); // 캐시로 넘어가 가려지지 않게 한다
  const from = sink.buffer.length;

  const r = await playOnce(p);

  assert.equal(r.ok, true);
  assert.deepEqual(asked, [false, true]);
  assert.deepEqual(
    calls.chunked.map((c) => c.url.slice(-5)),
    ["n=old", "n=new"],
  );
  assert.equal(p.playback?.stream?.url, "https://rr1.googlevideo.com/videoplayback?clen=4096&n=new");
  assert.ok(sink.buffer.slice(from).some((e) => e.text.startsWith("재사용한 스트림 URL이 열리지 않아 주소를 새로 받음")));
});

test("다시 쓴 주소가 열리지 않아 새로 받았는데 분기가 다르면(파이프 → m3u8) 그 자리에서 열지 않고 캐시 폴백에 맡긴다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("rgrgrgrgrgr");
  behavior.stream = (_track, options) => (options?.fresh ? { url: "https://manifest.googlevideo.com/hls/x.m3u8", protocol: "m3u8_native", duration: 100 } : { url: "https://rr1.googlevideo.com/videoplayback?clen=4096&n=old", duration: 100, reused: true });
  behavior.chunked = () => {
    throw Object.assign(new Error("Range 요청 실패: HTTP 403"), { status: 403 });
  };
  behavior.download = () => Promise.reject(new Error("받기 실패"));
  const from = sink.buffer.length;

  const r = await playOnce(p);

  assert.equal(r.ok, false, "목록 글자를 소리로 받지 않는다");
  assert.equal(calls.fetches.length, 0, "새 m3u8을 파이프로 받지 않았다");
  assert.ok(sink.buffer.slice(from).some((e) => e.text.startsWith("새로 받은 스트림의 분기가 처음과 달라")));
});

test("다시 쓰지 않은 주소가 열리지 않으면 새로 묻지 않고 지금처럼 캐시로 넘긴다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("nfnfnfnfnfn");
  let asks = 0;
  behavior.stream = () => (asks++, { url: "https://rr1.googlevideo.com/videoplayback?clen=4096&n=one", duration: 100 });
  behavior.chunked = () => {
    throw Object.assign(new Error("Range 요청 실패: HTTP 403"), { status: 403 });
  };
  behavior.download = () => Promise.reject(new Error("받기 실패"));

  const r = await playOnce(p);

  assert.equal(r.ok, false);
  assert.equal(asks, 1);
});

test("앞 광고로 막힌 것이 아니면(시각 없음, 지남, 403 아님, 60초 넘게 남음) 기다리지 않고 그대로 실패로 넘긴다", async () => {
  const soon = () => Date.now() / 1000 + 0.1;
  const cases = [
    { availableAt: null, status: 403 },
    { availableAt: Date.now() / 1000 - 5, status: 403 },
    { availableAt: soon(), status: 404 },
    { availableAt: Date.now() / 1000 + 120, status: 403 },
  ];
  for (const { availableAt, status } of cases) {
    h.reset();
    const p = h.makePlayer();
    p.currentTrack = yt("eeeeeeeeeee");
    behavior.stream = () => ({ url: "https://rr1.googlevideo.com/videoplayback?clen=4096&x=3", duration: 100, availableAt });
    behavior.chunked = () => {
      throw Object.assign(new Error(`Range 요청 실패: HTTP ${status}`), { status });
    };
    behavior.download = () => Promise.reject(new Error("받기도 실패"));

    const r = await playOnce(p);

    assert.equal(r.ok, false, JSON.stringify({ availableAt, status }));
    assert.equal(calls.chunked.length, 1, "다시 열지 않는다");
  }
});

test("앞 광고로 막힌 스트림은 길이를 모르는 주소(단일 GET)에서도 기다렸다 다시 연다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("fffffffffff");
  behavior.stream = () => ({ url: "https://media.test/ad", duration: 100, availableAt: Date.now() / 1000 + 0.1 });
  let gets = 0;
  behavior.fetch = () => (++gets === 1 ? { ok: false, status: 403, body: null } : { ok: true, status: 200, body: new PassThrough() });
  behavior.download = () => Promise.reject(new Error("받기 실패")); // 캐시로 넘어가 가려지지 않게 한다

  const r = await playOnce(p);

  assert.equal(r.ok, true);
  assert.equal(calls.fetches.length, 2);
});

test("직접 링크는 SafeUrl을 거치는 DirectLink로 연다", async () => {
  const p = h.makePlayer();
  p.currentTrack = tracks.direct("https://files.test/a.mp3");
  behavior.stream = () => ({ url: "https://files.test/a.mp3", platform: "direct" });

  await playOnce(p);

  assert.deepEqual(calls.directStreams, ["https://files.test/a.mp3"]);
  assert.equal(calls.fetches.length, 0);
});

test("직접 링크는 이어 받았다는 알림(HLS 세그먼트)을 받아 스트림 재연결 줄을 남긴다", async () => {
  const p = h.makePlayer();
  p.currentTrack = tracks.direct("https://files.test/live.m3u8");
  behavior.stream = () => ({ url: "https://files.test/live.m3u8", platform: "direct" });
  let told: ((info: { attempts: number; downtimeMs: number; starvedMs: number }) => void) | undefined;
  behavior.directStream = (_url, opts) => {
    told = opts?.onResumed;
    return Object.assign(new PassThrough(), { live: false, bounded: false });
  };
  await playOnce(p);
  assert.ok(told, "이어 받음 콜백을 넘긴다");
  const from = sink.buffer.at(-1)?.id ?? -1;
  told({ attempts: 2, downtimeMs: 1500, starvedMs: 0 });
  assert.ok(sink.buffer.some((e) => e.id > from && e.level === "info" && e.text.startsWith("스트림 재연결:") && e.text.includes("재시도 2회")));
  h.dispose(p);
});

test("직접 링크는 끝이 있고 크기, 길이를 알 때만 동시에 다운로드한다. 모르면 스트림으로만 튼다", async () => {
  for (const [bounded, downloads] of [
    [true, 1],
    [false, 0],
  ] as const) {
    h.reset();
    const p = h.makePlayer();
    p.currentTrack = tracks.direct("https://files.test/a.mp3");
    behavior.stream = () => ({ url: "https://files.test/a.mp3", platform: "direct" });
    behavior.directStream = () => Object.assign(new PassThrough(), { live: false, bounded });

    const r = await playOnce(p);

    assert.equal(r.ok, true);
    assert.equal(calls.downloads.length, downloads, `bounded=${bounded}`);
    assert.equal(p.playback?.live, false, "크기를 몰라도 라이브는 아니다(끝나면 끝, 위치 이동은 된다)");
  }
});

test("이을 수 있는 직접 링크 파일은 연 응답을 첫 청크로 청크 스트림에 넘긴다(검증값, 받는 함수 그대로, 주소는 첫 응답의 최종 주소). 동시에 다운로드도 한다", async () => {
  const p = h.makePlayer();
  p.currentTrack = tracks.direct("https://files.test/big.mp3");
  behavior.stream = () => ({ url: "https://files.test/big.mp3", platform: "direct" });
  const fetch = async () => ({ status: 206, headers: {}, body: null });
  // 재생 목록, 리다이렉트를 따라간 뒤의 주소. 이어받기 Range는 처음 주소(목록)가 아니라 이 주소로 간다
  const body = Object.assign(new PassThrough(), { live: false, bounded: true, resumable: { url: "https://cdn.test/real.mp3", totalBytes: 9_000_000, validator: '"v1"', fetch } });
  behavior.directStream = () => body;

  const r = await playOnce(p);

  assert.equal(r.ok, true);
  const [opts] = calls.chunked;
  assert.deepEqual([opts.url, opts.totalBytes, opts.first === body, opts.ifRange, opts.fetchImpl === fetch], ["https://cdn.test/real.mp3", 9_000_000, true, '"v1"', true]);
  assert.equal(calls.downloads.length, 1, "청크 스트림으로 감싸도 끝이 있는 입력이다");
});

// ── 직접 링크 파일의 먼 위치: 형식의 인덱스로 그 앞 위치부터(media/seek-start의 seekDirect) ──

const FILE_BYTES = 9_000_000;
/** 첫 응답(앞부분 70KB를 이미 받은 것). 위치를 옮기면 앞 64KB를 읽어 형식을 본다 */
function directBody(validator: string | null = '"v1"') {
  const fetch = async () => ({ status: 206, headers: {}, body: null });
  const body = Object.assign(new PassThrough(), { live: false, bounded: true, resumable: { url: "https://cdn.test/real.m4a", totalBytes: FILE_BYTES, validator, fetch } });
  body.write(Buffer.alloc(70_000, 7));
  return body;
}
const directLayout = (over: Partial<Layout> = {}): Layout => ({ format: "mp4", head: Buffer.from("HEAD"), zeros: 3, startByte: 6_000_000, endByte: 8_900_000, startedAtMs: 299_500.25, clock: "source", expectStart: null, durationMs: 600_000, ...over });

test("직접 링크 파일의 먼 위치: 첫 응답 앞부분으로 인덱스를 조회하고, 그 위치부터 받아 헤더와 0을 앞에 붙인다. mp4는 입력 앞 -ss로 고른 샘플까지", async () => {
  const p = h.makePlayer();
  p.currentTrack = tracks.direct("https://files.test/a.pls");
  behavior.stream = () => ({ url: "https://files.test/a.pls", platform: "direct" });
  const body = directBody();
  behavior.directStream = () => body;
  behavior.seekDirect = () => ({ ok: true, layout: directLayout() });

  const r = await playOnce(p, 300_000);

  assert.equal(r.ok, true);
  const [asked] = calls.directSeeks;
  assert.deepEqual([asked.url, asked.head.length >= 64 * 1024, asked.totalBytes, asked.startMs, asked.ifRange], ["https://cdn.test/real.m4a", true, FILE_BYTES, 300_000, '"v1"']);
  assert.equal(body.destroyed, true, "첫 응답은 닫는다");
  const [opts] = calls.chunked;
  assert.deepEqual([opts.url, opts.startByte, opts.endByte, opts.first], ["https://cdn.test/real.m4a", 6_000_000, 8_900_000, undefined]);
  const args = calls.spawns[0].args;
  assert.ok(args.indexOf("-ss") < args.indexOf("-i") && args.lastIndexOf("-ss") > args.indexOf("-i"), args.join(" "));
  assert.deepEqual([args[args.indexOf("-ss") + 1], args[args.lastIndexOf("-ss") + 1]], ["299.500250", "0.499750"]);
  calls.chunkedStreams[0].write("BODY");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(Buffer.concat(calls.spawns[0].written).toString(), "HEAD\0\0\0BODY");
});

test("직접 링크 파일의 먼 위치: 시작 시각이 디코딩된 첫 샘플이면(Vorbis) 시각을 샘플 수로 다시 매긴 뒤 출력 쪽 -ss로 나머지만 자른다", async () => {
  const p = h.makePlayer();
  p.currentTrack = tracks.direct("https://files.test/a.ogg");
  behavior.stream = () => ({ url: "https://files.test/a.ogg", platform: "direct" });
  behavior.directStream = () => directBody();
  behavior.seekDirect = () => ({ ok: true, layout: directLayout({ format: "ogg", clock: "samples", zeros: 0 }) });

  assert.equal((await playOnce(p, 300_000)).ok, true);
  const args = calls.spawns[0].args;
  assert.equal(args.indexOf("-ss"), args.lastIndexOf("-ss"), "입력 앞 -ss는 없다");
  assert.ok(args.indexOf("-i") < args.indexOf("-af") && args.indexOf("-af") < args.indexOf("-ss"), args.join(" "));
  assert.deepEqual([args[args.indexOf("-af") + 1], args[args.indexOf("-ss") + 1]], ["asetpts=N/SR/TB", "0.499750"]);
});

test("직접 링크 파일의 먼 위치: 인덱스로 못 열면 첫 응답을 그대로 처음부터 쓴다(읽은 앞부분은 되돌려 넣는다). 검증값이 없으면 묻지 않는다", async () => {
  for (const validator of ['"v1"', null]) {
    h.reset();
    const p = h.makePlayer();
    p.currentTrack = tracks.direct("https://files.test/a.mp3");
    behavior.stream = () => ({ url: "https://files.test/a.mp3", platform: "direct" });
    const body = directBody(validator);
    behavior.directStream = () => body;
    behavior.seekDirect = () => ({ ok: false, why: "mp3가 VBR" });

    assert.equal((await playOnce(p, 300_000)).ok, true);
    assert.equal(calls.directSeeks.length, validator ? 1 : 0, String(validator));
    const [opts] = calls.chunked;
    assert.equal(opts.first, body);
    assert.equal(opts.startByte, undefined);
    assert.equal((body.read(70_000) as Buffer).length, 70_000, "앞부분이 그대로 남아 있다");
    const args = calls.spawns[0].args;
    assert.equal(args[args.indexOf("-ss") + 1], "300.000000");
  }
});

test("직접 링크 파일의 먼 위치: 선택한 위치가 인덱스 문제로 열리지 않으면 처음부터 Range로 받는다", async () => {
  const p = h.makePlayer();
  p.currentTrack = tracks.direct("https://files.test/a.flac");
  behavior.stream = () => ({ url: "https://files.test/a.flac", platform: "direct" });
  behavior.directStream = () => directBody();
  behavior.seekDirect = () => ({ ok: true, layout: directLayout({ format: "flac", clock: "stream", zeros: 0 }) });
  behavior.chunked = (opts) => {
    if (opts.startByte) throw Object.assign(new Error("받은 첫 바이트가 키프레임이 아닙니다"), { permanent: true, seekMismatch: true });
  };

  assert.equal((await playOnce(p, 300_000)).ok, true);
  assert.equal(calls.chunked.length, 2);
  assert.deepEqual([calls.chunked[1].startByte, calls.chunked[1].first, calls.chunked[1].url], [undefined, undefined, "https://cdn.test/real.m4a"]);
  const args = calls.spawns[0].args;
  assert.equal(args.indexOf("-ss"), args.lastIndexOf("-ss"), "입력 앞 -ss는 없다");
  assert.equal(args[args.indexOf("-ss") + 1], "300.000000");
});

// ── moov가 뒤에 있는 mp4: 파이프로는 처음부터도 열리지 않아 moov를 앞으로 옮긴다 ──

const box = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
};
/** ftyp + mdat(payload) + moov(오디오 트랙 하나, 청크 하나). stco는 mdat 내용의 시작을 가리킨다 */
function moovAtEndFile(payload = Buffer.alloc(300_000, 9)) {
  const ftyp = box("ftyp", Buffer.from("M4A \0\0\0\0M4A ", "latin1"));
  const mdat = box("mdat", payload);
  const mdhd = Buffer.alloc(24);
  mdhd.writeUInt32BE(44100, 12);
  mdhd.writeUInt32BE(44100 * 60, 16);
  const hdlr = Buffer.alloc(25);
  hdlr.write("soun", 8, "latin1");
  const stco = Buffer.alloc(12);
  stco.writeUInt32BE(1, 4);
  stco.writeUInt32BE(ftyp.length + 8, 8);
  const moov = box("moov", box("trak", box("mdia", box("mdhd", mdhd), box("hdlr", hdlr), box("minf", box("stbl", box("stco", stco))))));
  return { file: Buffer.concat([ftyp, mdat, moov]), ftyp, payload, mdatStart: ftyp.length, moovLength: moov.length };
}
function bodyOf(file: Buffer, validator: string | null) {
  const fetch = async () => ({ status: 206, headers: {}, body: null });
  const body = Object.assign(new PassThrough(), { live: false, bounded: true, resumable: { url: "https://cdn.test/a.m4a", totalBytes: file.length, validator, fetch } });
  body.end(file);
  return body;
}

test("moov가 뒤에 있는 mp4를 처음부터: 검증값이 있으면 moov를 앞으로 옮기는 스트림을 조회하고 mdat 내용부터 Range로 받는다", async () => {
  const { file, mdatStart } = moovAtEndFile();
  const p = h.makePlayer();
  p.currentTrack = tracks.direct("https://files.test/a.m4a");
  behavior.stream = () => ({ url: "https://files.test/a.m4a", platform: "direct" });
  behavior.directStream = () => bodyOf(file, '"v1"');
  behavior.seekDirect = (q) => ({ ok: true, layout: { format: "mp4", head: Buffer.from("MOVED"), zeros: 0, startByte: q.fromStart ? mdatStart + 8 : -1, endByte: mdatStart + 8 + 300_000, startedAtMs: 0, clock: "stream", expectStart: null, durationMs: 0 } });

  assert.equal((await playOnce(p)).ok, true);
  assert.equal(calls.directSeeks[0].fromStart, true);
  assert.deepEqual([calls.chunked[0].startByte, calls.chunked[0].first], [mdatStart + 8, undefined]);
});

test("moov가 뒤에 있는 mp4를 처음부터: Range로 못 옮기면 캐시하는 곡은 캐시를 기다려 그것으로 튼다", async () => {
  const { file } = moovAtEndFile();
  const p = h.makePlayer();
  p.currentTrack = tracks.direct("https://files.test/a.m4a");
  behavior.stream = () => ({ url: "https://files.test/a.m4a", platform: "direct" });
  behavior.directStream = () => bodyOf(file, null);
  behavior.download = () => "/cache/a.opus";

  assert.equal((await playOnce(p)).ok, true);
  assert.equal(calls.directSeeks.length, 0, "검증값이 없으면 묻지 않는다");
  assert.equal(calls.chunked.length, 0, "원본을 파이프로 넣지 않는다");
  assert.ok(calls.spawns[0].args.includes("/cache/a.opus"), calls.spawns[0].args.join(" "));
});

test("moov가 뒤에 있는 mp4를 처음부터: 캐시하지 않는 곡은 끝까지 받아 moov를 얻고 다시 받아 옮긴 moov 뒤에 mdat 내용을 잇는다", async () => {
  const { file, ftyp, payload, moovLength } = moovAtEndFile();
  const p = h.makePlayer();
  p.currentTrack = tracks.direct("https://files.test/a.m4a");
  behavior.stream = () => ({ url: "https://files.test/a.m4a", platform: "direct", duration: 7200 });
  config.cache.maxTrackSec = 60;
  let opens = 0;
  behavior.directStream = () => (opens++, bodyOf(file, null));

  assert.equal((await playOnce(p)).ok, true);
  assert.equal(opens, 3, "처음 연 것, moov를 찾느라 끝까지 받은 것, 다시 받은 것");
  assert.equal(calls.downloads.length, 0);
  await new Promise((resolve) => setTimeout(resolve, 50));
  const written = Buffer.concat(calls.spawns[0].written);
  // ftyp, moov(앞으로 옮김), mdat 헤더, mdat 내용
  assert.equal(written.length, file.length);
  assert.ok(written.subarray(0, ftyp.length).equals(ftyp));
  assert.equal(written.toString("latin1", ftyp.length + 4, ftyp.length + 8), "moov");
  const mdatData = ftyp.length + moovLength + 8;
  assert.equal(written.toString("latin1", mdatData - 4, mdatData), "mdat");
  assert.ok(written.subarray(mdatData).equals(payload));
  const stco = written.indexOf("stco", 0, "latin1");
  assert.equal(written.readUInt32BE(stco + 12), mdatData, "청크 위치를 옮긴 만큼 더했다");
});

test("직접 링크가 열리지 않으면 그때 다운로드를 시작해 기다린다", async () => {
  const p = h.makePlayer();
  const track = tracks.direct("https://files.test/c.mp3");
  p.currentTrack = track;
  behavior.stream = () => ({ url: "https://files.test/c.mp3", platform: "direct" });
  behavior.directStream = () => {
    throw new Error("열리지 않음");
  };
  behavior.download = () => Promise.reject(new Error("받기도 실패"));

  const r = await playOnce(p);

  assert.equal(r.ok, false);
  assert.equal(calls.downloads.length, 1, "다운로드해서 틀 길을 연다");
});

test("직접 지정한 직접 링크가 여는 순간 사라졌으면 이번 재생은 지정을 건너뛰고 원래 링크로 한 번 더 연다", async () => {
  const p = h.makePlayer();
  const track = yt("origdirect1", { audioUrl: "https://files.test/dead.mp3", audioFoundBy: "pinned" });
  p.currentTrack = track;
  behavior.stream = (t) => (t.audioUrl?.startsWith("https://files.test/") ? { url: t.audioUrl, platform: "direct" } : { url: "https://media.test/orig", duration: 100 });
  behavior.directStream = () => {
    throw codedError("direct-unavailable", testText("재생할 수 없는 링크입니다"), { cause: Object.assign(new Error("요청 실패: HTTP 404"), { status: 404 }) });
  };
  behavior.download = () => Promise.reject(new Error("받기도 실패"));

  const r = await playOnce(p);

  assert.equal(r.ok, true);
  assert.deepEqual([track.audioUrl, track.audioFoundBy], ["https://www.youtube.com/watch?v=origdirect1", "given"]);
  p.releaseAudioProtection();
});

test("인터넷 라디오는 라이브로 튼다. 다운로드해 두지 않는다", async () => {
  const p = h.makePlayer();
  p.currentTrack = tracks.direct("https://radio.test/live.mp3", { isLive: true, liveStatus: "is_live" });
  behavior.stream = () => ({ url: "https://radio.test/live.mp3", platform: "direct", liveStatus: "is_live" });

  await playOnce(p);

  assert.equal(p.playback?.live, true);
  assert.equal(p.isLive, true, "위치 이동과 반복을 막는다");
  assert.equal(calls.downloads.length, 0);
  assert.deepEqual(calls.directStreams, ["https://radio.test/live.mp3"]);
});

test("인터넷 라디오의 연결이 닫히면 응답이 정상으로 끝나도 끊긴 것으로 기록한다. 끝이 있는 라이브는 기록하지 않는다", async () => {
  for (const [endless, want] of [
    [true, "라디오 연결이 닫힘"],
    [false, null],
  ] as const) {
    const p = h.makePlayer();
    p.currentTrack = tracks.direct("https://radio.test/live.mp3", { isLive: true, liveStatus: "is_live" });
    behavior.stream = () => ({ url: "https://radio.test/live.mp3", platform: "direct", liveStatus: "is_live" });
    const body = Object.assign(new PassThrough(), { live: true, bounded: false, endless });
    behavior.directStream = () => body;

    await playOnce(p);
    body.end(Buffer.alloc(64));
    await new Promise((resolve) => setTimeout(resolve, 20));

    const broken = p.playback?.input?.broken;
    assert.equal(broken ? renderLogText(broken) : null, want, `endless=${endless}`);
  }
});

test("출처 이름을 platform에 쓰는 음원 곡도 서술자가 direct면 DirectLink로 연다", async () => {
  const p = h.makePlayer();
  p.currentTrack = { id: "amq:1", title: "애니", pageUrl: "https://anilist.co/anime/1", requestKey: "amq:1", audioUrl: "https://nawdist.test/a.mp3", platform: "anisongdb", duration: 0 };
  behavior.stream = () => ({ url: "https://nawdist.test/a.mp3", platform: "direct" });

  await playOnce(p);

  assert.deepEqual(calls.directStreams, ["https://nawdist.test/a.mp3"]);
});

test("스트림이 실패해도 그사이 캐시 다운로드가 끝났으면 파일로 넘어간다", async () => {
  const track = yt("hhhhhhhhhhh");
  const p = h.makePlayer();
  p.currentTrack = track;
  behavior.stream = () => ({ url: "https://media.test/c", duration: 100 });
  behavior.fetch = () => {
    h.writeCacheFile("yt:hhhhhhhhhhh");
    throw new Error("끊김");
  };
  const from = sink.buffer.length;

  const r = await playOnce(p);

  assert.equal(r.ok, true);
  assert.equal(calls.spawns.length, 1, "스트림 ffmpeg는 실행하지 않고 파일만");
  assert.equal(calls.spawns[0].label, "playback");
  assert.ok(
    sink.buffer.slice(from).some((e) => e.text.startsWith("스트림 열기 실패(캐시 파일로 재생)")),
    "넘어간 것을 남긴다(조용히 넘어가면 스트림 쪽 결함이 가려진다)",
  );
});

test("스트림도 캐시도 안 되면 실패를 반환하고 멈춘다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("iiiiiiiiiii");
  behavior.stream = () => ({ url: "https://media.test/d", duration: 100 });
  behavior.fetch = () => {
    throw new Error("끊김");
  };
  behavior.download = () => Promise.reject(new Error("받기도 실패"));

  const r = await playOnce(p);

  assert.equal(r.ok, false);
  assert.equal(r.code, "play-failed");
  assert.ok(r.error, "문장은 화면이 만든다. 오류를 그대로 넘긴다");
  assert.equal(p.currentTrack, null, "대기열이 비어 있으면 현재 곡을 비운다");
  assert.ok(h.fakeAudioOf(p).stops >= 1, "말하는 중 상태를 푼다");
  assert.equal(audioCache._protectedKeys.has(p.guild.id), false, "고르며 건 캐시 보호를 푼다");
});

test("곡을 고르는 순간부터 캐시 보호를 건다(재생을 시작하기 전, 스트림을 여는 동안에도)", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("ppppppppppp");
  let protectedWhileOpening = false;
  behavior.stream = () => {
    protectedWhileOpening = audioCache._liveKeys().has("yt:ppppppppppp");
    return { url: "https://media.test/p", duration: 100 };
  };

  await playOnce(p);

  assert.equal(protectedWhileOpening, true, "그사이 퇴거가 고른 파일을 삭제하지 않게");
  p.releaseAudioProtection();
});

test("캐시하지 않는 곡은 스트림이 안 열리면 기다릴 다운로드가 없어 그 오류로 실패한다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("mmmmmmmmmmm");
  behavior.stream = () => ({ url: "https://media.test/long2", duration: 2 * 3600 });
  behavior.fetch = () => {
    throw new Error("끊김");
  };

  const r = await playOnce(p);

  assert.equal(r.ok, false);
  assert.equal(r.code, "play-failed");
  assert.equal((r.error as Error).message, "끊김");
  assert.equal(calls.downloads.length, 0);
});

test("스트림 주소를 못 불러오면 실패", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("jjjjjjjjjjj");
  behavior.stream = () => {
    throw new Error("yt-dlp 실패");
  };

  const r = await playOnce(p);

  assert.equal(r.ok, false);
  assert.equal(calls.spawns.length, 0);
});

// ── HLS, 라이브 ───────────────────────────────────────────────────────

test("HLS(다시보기)는 주소를 ffmpeg에 주고, 캐시는 뒤에서 다운로드한다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("kkkkkkkkkkk");
  behavior.stream = () => ({ url: "https://hls.test/v.m3u8", protocol: "m3u8_native", liveStatus: "was_live", duration: 300 });

  await playOnce(p, 5000);

  const args = calls.spawns[0].args;
  assert.equal(calls.spawns[0].label, "stream");
  assert.equal(args[args.indexOf("-i") + 1], "https://hls.test/v.m3u8");
  assert.ok(args.includes("-reconnect"));
  assert.ok(args.includes("-ss"), "다시보기는 위치를 옮길 수 있다");
  assert.equal(calls.fetches.length, 0, "Node가 받지 않는다");
  assert.equal(calls.downloads.length, 1);
  assert.equal(p.playback?.live, false);
  assert.equal(p.isLive, false);
  assert.equal(calls.resources[0].input.source, calls.spawns[0].stdout, "HLS 분기는 스플라이서를 끼우지 않는다");
});

test("라이브는 위치 0으로 열고, 캐시를 다운로드하지 않는다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("lllllllllll");
  behavior.stream = () => ({ url: "https://hls.test/live.m3u8", protocol: "m3u8", liveStatus: "is_live" });

  await p.play(7000);
  h.dispose(p);

  assert.ok(!calls.spawns[0].args.includes("-ss"), "라이브에는 옮길 자리가 없다");
  assert.equal(calls.downloads.length, 0, "끝이 없어 다운로드를 시작하면 파일이 무한히 분다");
  assert.equal(p.playback?.live, true);
  assert.equal(p.isLive, true, "재생 시점의 답을 따른다");
  assert.equal(p.currentTrack.isLive, undefined, "트랙은 담을 때의 답 그대로");
});

test("DASH도 주소를 ffmpeg에 주되 HLS 옵션은 붙이지 않는다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("dddddddddd1");
  behavior.stream = () => ({ url: "https://dash.test/v.mpd", protocol: "http_dash_segments", duration: 300 });

  await playOnce(p);

  const args = calls.spawns[0].args;
  assert.equal(args[args.indexOf("-i") + 1], "https://dash.test/v.mpd");
  assert.ok(!args.includes("-seg_max_retry"), "HLS 디먹서 옵션이라 붙이면 ffmpeg가 멈춘다");
  assert.equal(calls.fetches.length, 0, "Node가 받지 않는다");
  assert.equal(calls.downloads.length, 1);
  assert.equal(p.playback?.transport?.list, "dash");
});

test("ffmpeg가 HLS를 못 열면 실패", async () => {
  h.caps.ok = false;
  const p = h.makePlayer();
  p.currentTrack = yt("mmmmmmmmmmm");
  behavior.stream = () => ({ url: "https://hls.test/v.m3u8", protocol: "m3u8_native" });

  const r = await playOnce(p);

  assert.equal(r.ok, false);
});

// ── 스포티파이 ─────────────────────────────────────────────────────────

const spotifyTrack = () => tracks.spotify("sp1");

test("스포티파이: 동등물을 찾아 그 영상의 캐시가 있으면 파일로 튼다", async () => {
  h.seedCache("yt:nnnnnnnnnnn", yt("nnnnnnnnnnn"));
  const p = h.makePlayer();
  p.currentTrack = spotifyTrack();
  behavior.equivalent = () => "https://www.youtube.com/watch?v=nnnnnnnnnnn";
  behavior.stream = () => assert.fail("캐시가 있으면 스트림을 묻지 않는다");

  await playOnce(p);

  assert.equal(calls.spawns[0].label, "playback");
  assert.equal(p.currentTrack.audioUrl, "https://www.youtube.com/watch?v=nnnnnnnnnnn");
  const row = h.lookupRow("https://open.spotify.com/track/sp1");
  assert.equal(row?.audio_url, "https://www.youtube.com/watch?v=nnnnnnnnnnn", "스포티파이 곡 → 영상 을 링크 데이터에 적는다");
});

test("스포티파이: 영상 ID를 몰라 동등물을 먼저 찾고 SponsorBlock을 묻는다. 구간은 이번 재생에 둔다", async () => {
  const p = h.makePlayer();
  p.currentTrack = spotifyTrack();
  behavior.equivalent = () => "https://www.youtube.com/watch?v=s1sssssssss";
  behavior.sponsor = () => segments([]);
  behavior.stream = () => ({ url: "https://media.test/s", duration: 200 });

  await playOnce(p);

  assert.deepEqual(calls.steps.slice(0, 2), ["equivalent", "sponsor"]);
  assert.deepEqual(p.sponsor, segments([]));
  assert.equal(Object.hasOwn(p.currentTrack ?? {}, "sponsor"), false, "트랙에는 붙이지 않는다");
});

test("스포티파이: 동등물의 캐시가 없으면 스트림으로", async () => {
  const p = h.makePlayer();
  p.currentTrack = spotifyTrack();
  behavior.equivalent = () => "https://www.youtube.com/watch?v=ooooooooooo";
  behavior.stream = () => ({ url: "https://media.test/sp", duration: 200 });

  await playOnce(p);

  assert.equal(calls.spawns[0].label, "stream");
});

test("스포티파이: 동등물을 못 찾으면 실패", async () => {
  const p = h.makePlayer();
  p.currentTrack = spotifyTrack();

  const r = await playOnce(p);

  assert.equal(r.ok, false);
});

// ── 위치, 인트로, 제목 ───────────────────────────────────────────────

test("위치를 옮기면 직전 주소의 만료가 남은 곡을 받을 만큼 넉넉할 때만 그 주소를 다시 쓴다. 위치는 -ss가 정한다", async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  for (const [expire, reused] of [
    [nowSec + 3600, true], // 남은 270초 + 60초보다 넉넉하다
    [nowSec + 300, false], // 남은 곡을 다 받기 전에 만료된다
    [null, false], // 만료를 모른다
  ] as const) {
    h.reset();
    const p = h.makePlayer();
    p.currentTrack = yt("ppppppppppp");
    const url = `https://rr1.googlevideo.com/videoplayback?id=1${expire ? `&expire=${expire}` : ""}`;
    let asked = 0;
    behavior.stream = () => {
      asked += 1;
      return { url, duration: 300 };
    };

    await p.play(0);
    await playOnce(p, 30000);

    assert.equal(asked, reused ? 1 : 2, `만료 ${expire}`);
    assert.equal(calls.fetches[1].url, url, "위치를 주소에 담지 않는다");
    const args = calls.spawns[1].args;
    assert.ok(args.indexOf("-ss") > args.indexOf("-i"), "파이프에서는 -ss가 -i 뒤");
    assert.equal(p.playback?.startOffsetMs, 30000);
  }
});

test("0:00으로 되감기, 한곡 반복도 같은 곡이면 직전 주소를 다시 쓴다(새 주소는 앞 광고 시간 동안 막힌다). 라이브는 늘 새로 받는다", async () => {
  const expire = Math.floor(Date.now() / 1000) + 3600;
  const url = `https://rr1.googlevideo.com/videoplayback?id=2&expire=${expire}`;
  for (const [what, liveStatus, asks] of [
    ["보통 곡", null, 1],
    ["라이브", "is_live", 3],
  ] as const) {
    h.reset();
    const p = h.makePlayer();
    p.currentTrack = yt("pzzzzzzzzzz", { duration: 300, ...(liveStatus ? { isLive: true } : {}) });
    let asked = 0;
    behavior.stream = () => {
      asked += 1;
      return { url, duration: 300, liveStatus };
    };
    try {
      await p.play(0);
      await p.play(0, { continued: true }); // 처음부터 다시, 0:00으로 위치 이동
      await p.play(0); // 한 곡 반복
    } finally {
      h.dispose(p);
    }
    assert.equal(asked, asks, what);
  }
});

test("캐시 파일로 이어 틀면 직전 주소를 따지지 않는다. 만료를 모르는 주소는 그렇게 남긴다", async (t) => {
  const track = yt("pc1cccccccc");
  const p = h.makePlayer();
  p.currentTrack = track;
  // 캐시하지 않는 긴 곡(동시에 다운로드 중인 파일은 캐시로 치지 않으므로)
  behavior.stream = () => ({ url: "https://files.test/no-expire.mp3", duration: 2 * 3600 });
  await p.play(0);
  const lines = () => sink.buffer.slice(from).map((e) => e.text);
  const level = logger.level;
  logger.level = "debug";
  t.after(() => {
    logger.level = level;
  });

  let from = sink.buffer.length;
  await p.play(30000);
  assert.ok(lines().some((l) => l.startsWith("직전 스트림 주소는 만료 시각을 몰라 주소를 새로 받음:")));

  h.seedCache("yt:pc1cccccccc", track);
  from = sink.buffer.length;
  await playOnce(p, 60000);
  assert.equal(calls.spawns.at(-1)?.label, "playback");
  assert.ok(!lines().some((l) => l.startsWith("직전 스트림 주소")), "파일로 트는데 주소 이야기를 남기지 않는다");
});

test("곡 중간에 주소가 거절돼(4xx) 끊겼으면 다시 열 때 직전 주소도, 같은 주소가 든 받아 둔 영상 정보도 쓰지 않고 새로 받는다", async () => {
  const expire = Math.floor(Date.now() / 1000) + 3600;
  const url = `https://rr1.googlevideo.com/videoplayback?clen=4096&expire=${expire}`;
  for (const [what, error, fresh] of [
    ["403", Object.assign(new Error("Range 요청 실패: HTTP 403"), { status: 403, permanent: true }), [false, true]],
    ["5xx", Object.assign(new Error("Range 요청 실패: HTTP 503"), { status: 503 }), [false]],
  ] as const) {
    h.reset();
    const p = h.makePlayer();
    p.currentTrack = yt("rjrjrjrjrjr", { duration: 300 });
    const asked: boolean[] = [];
    behavior.stream = (_track, options) => (asked.push(options?.fresh === true), { url, duration: 300 });
    try {
      await p.play(0);
      calls.chunkedStreams[0].emit("error", error);
      assert.equal(p.playback?.input?.refused ?? null, what === "403" ? 403 : null, what);
      await p.play(30_000, { continued: true });
    } finally {
      h.dispose(p);
    }
    assert.deepEqual(asked, fresh, `${what}: 403이면 받아 둔 정보를 버리고(fresh) 새로 받는다, 아니면 직전 주소를 다시 쓴다`);
  }
});

test("직전 주소는 같은 음원에서만 다시 쓴다. 다른 곡을 위치부터 틀면(세션 복원 등) 그 곡의 주소를 불러온다", async () => {
  const expire = Math.floor(Date.now() / 1000) + 3600;
  const p = h.makePlayer();
  behavior.stream = (t) => ({ url: `https://rr1.googlevideo.com/videoplayback?id=${t.id}&expire=${expire}`, duration: 300 });
  p.currentTrack = yt("pa1aaaaaaaa");
  await p.play(0);
  p.currentTrack = yt("pb1bbbbbbbb");

  await playOnce(p, 30000);

  assert.match(calls.fetches[1].url, /id=pb1bbbbbbbb/);
});

test("음성 복구, 구간 건너뛰기, 스트림 휴면에서 깨기도 같은 곡이면 직전 주소를 다시 쓴다", async () => {
  const expire = Math.floor(Date.now() / 1000) + 3600;
  const p = h.makePlayer();
  p.currentTrack = yt("pr1rrrrrrrr", { duration: 300 });
  let asked = 0;
  behavior.stream = () => (asked++, { url: `https://rr1.googlevideo.com/videoplayback?id=r&expire=${expire}`, duration: 300 });
  try {
    await p.play(0);
    await p.onVoiceRecovered();
    await p.seek(60_000, "highlight");
    p.pause.setUser(true);
    p.audioPlayer.state = { ...p.audioPlayer.state, status: AudioPlayerStatus.Paused } as never;
    assert.equal(p.rest(), true);
    p.pause.setUser(false);
    await p.wake();
  } finally {
    h.dispose(p);
  }
  assert.equal(calls.resources.length, 4, "네 번 열었다");
  assert.equal(asked, 1, "주소는 처음 한 번만 받았다");
});

test("스포티파이 곡도 유튜브 영상을 찾은 뒤의 위치 이동은 직전 주소를 다시 쓴다", async () => {
  const expire = Math.floor(Date.now() / 1000) + 3600;
  const p = h.makePlayer();
  p.currentTrack = tracks.spotify("sp1spotify");
  behavior.equivalent = () => tracks.watch("ps1ssssssss");
  let asked = 0;
  behavior.stream = () => (asked++, { url: `https://rr1.googlevideo.com/videoplayback?id=s&expire=${expire}`, duration: 200 });
  try {
    await p.play(0);
    await p.play(30_000, { continued: true });
  } finally {
    h.dispose(p);
  }
  assert.equal(asked, 1);
  assert.equal(calls.steps.filter((s) => s === "equivalent").length, 1, "영상은 처음에 한 번 찾는다");
});

// 위치를 옮기며 서술자를 다시 받는 횟수와, 직전 주소 이야기를 남겼는지
async function reopenTwice(track: QueuedTrack, stream: StreamInfo, t: { after(fn: () => void): void }) {
  const level = logger.level;
  logger.level = "debug";
  t.after(() => {
    logger.level = level;
  });
  const p = h.makePlayer();
  p.currentTrack = track;
  let asked = 0;
  behavior.stream = () => (asked++, stream);
  const from = sink.buffer.length;
  try {
    await p.play(0);
    await p.play(30_000, { continued: true });
  } finally {
    h.dispose(p);
  }
  return { asked, told: sink.buffer.slice(from).some((e) => e.text.startsWith("직전 스트림 주소")) };
}

test("직접 링크는 서술자를 만드는 데 받는 것이 없어 다시 쓰지 않고, 직전 주소 이야기도 남기지 않는다", async (t) => {
  const url = "https://files.test/song.mp3";
  const { asked, told } = await reopenTwice(tracks.direct(url, { duration: 300 }), { url, duration: 300, platform: "direct" }, t);
  assert.equal(asked, 2);
  assert.equal(told, false);
});

test("사운드클라우드는 다시 쓰지 않는다: 목록 주소는 받은 지 5.5분에 막힌다(expires= 는 그보다 한참 뒤라 믿지 않는다)", async (t) => {
  const track = { id: "1", title: "곡", pageUrl: "https://soundcloud.com/a/b", requestKey: "https://soundcloud.com/a/b", audioUrl: "https://soundcloud.com/a/b", platform: "soundcloud", duration: 300 };
  const url = `https://cf-media.sndcdn.com/b.128.mp3?Policy=x&Signature=y&Key-Pair-Id=z&expires=${Math.floor(Date.now() / 1000) + 7200}&expire=${Math.floor(Date.now() / 1000) + 7200}`;
  const { asked, told } = await reopenTwice(track, { url, duration: 300 }, t);
  assert.equal(asked, 2, "만료가 넉넉해 보여도 다시 쓰지 않는다");
  assert.equal(told, false);
});

test("스트림이 열리지 않아 캐시 파일로 넘어간 재생은 다시 쓸 서술자를 남기지 않는다(파일로 튼다)", async () => {
  const expire = Math.floor(Date.now() / 1000) + 3600;
  const url = `https://rr1.googlevideo.com/videoplayback?id=f&expire=${expire}`;
  const p = h.makePlayer();
  p.currentTrack = yt("pf1ffffffff");
  behavior.stream = () => ({ url, duration: 100 });
  behavior.fetch = () => {
    h.writeCacheFile("yt:pf1ffffffff");
    throw new Error("끊김");
  };
  try {
    const r = await p.play(0);
    assert.equal(r.ok, true);
    assert.equal(p.playback?.cacheFile !== null, true, "파일로 튼다");
    assert.equal(p.playback?.stream, null, "열리지 않은 주소를 남기지 않는다");
  } finally {
    h.dispose(p);
  }
});

test("직전 주소는 그 주소를 받은 음원이 지금 곡이 열 음원일 때만 다시 쓴다: 재생 중 곡의 음원이 바뀐 뒤의 위치 이동은 새로 받는다", async () => {
  const expire = Math.floor(Date.now() / 1000) + 3600;
  const p = h.makePlayer();
  const track = yt("pm1xxxxxxxx", { duration: 300 });
  p.currentTrack = track;
  const asked: string[] = [];
  behavior.stream = (t) => {
    asked.push(String(t.audioUrl));
    return { url: `https://rr1.googlevideo.com/videoplayback?id=${asked.length}&expire=${expire}`, duration: 300 };
  };
  try {
    await p.play(0);
    track.audioUrl = tracks.watch("pm1yyyyyyyy"); // 재생과 동시에 하던 다운로드가 다시 찾았다
    await p.seek(60_000, "highlight");
  } finally {
    h.dispose(p);
  }
  assert.deepEqual(asked, [tracks.watch("pm1xxxxxxxx"), tracks.watch("pm1yyyyyyyy")]);
  assert.match(calls.fetches.at(-1)?.url ?? "", /id=2/);
});

test("직전 주소: 요청이 달라도 음원이 같으면 다시 쓴다(상주 자리의 정지 뒤 같은 영상을 다른 링크로)", async () => {
  const expire = Math.floor(Date.now() / 1000) + 3600;
  const p = h.makePlayer();
  let asked = 0;
  behavior.stream = () => (asked++, { url: `https://rr1.googlevideo.com/videoplayback?id=s&expire=${expire}`, duration: 300 });
  p.currentTrack = yt("pn1aaaaaaaa");
  try {
    await p.play(0);
    await p.stopStaying();
    p.audioPlayer.emit(AudioPlayerStatus.Idle);
    for (let i = 0; i < 5; i++) await tick();
    p.currentTrack = { ...yt("pn1aaaaaaaa"), id: "amq:7", requestKey: "amq:7", platform: "anisongdb" };
    await p.play(30_000);
  } finally {
    h.dispose(p);
  }
  assert.equal(asked, 1);
});

test("직전 주소: 서술자에 음원 키가 없으면 곡에서 대신 셈하지 않고 새로 받는다", async () => {
  const expire = Math.floor(Date.now() / 1000) + 3600;
  const p = h.makePlayer();
  p.currentTrack = yt("po1oooooooo", { duration: 300 });
  let asked = 0;
  behavior.stream = () => (asked++, { url: `https://rr1.googlevideo.com/videoplayback?id=o&expire=${expire}`, duration: 300, audioKey: null });
  try {
    await p.play(0);
    await p.play(30_000, { continued: true });
  } finally {
    h.dispose(p);
  }
  assert.equal(asked, 2);
});

test("직전 주소: 주소 분기(HLS)로 연 서술자는 다시 쓰지 않는다(그 분기에는 막혔을 때 새로 받는 길이 없다)", async () => {
  const expire = Math.floor(Date.now() / 1000) + 3600;
  const p = h.makePlayer();
  p.currentTrack = yt("pq1qqqqqqqq", { duration: 300 });
  let asked = 0;
  behavior.stream = () => (asked++, { url: `https://manifest.googlevideo.com/v.m3u8?expire=${expire}`, protocol: "m3u8_native", liveStatus: "was_live", duration: 300 });
  try {
    await p.play(0);
    await p.play(30_000, { continued: true });
  } finally {
    h.dispose(p);
  }
  assert.equal(calls.spawns[0].label, "stream", "주소 분기로 열었다");
  assert.equal(asked, 2);
});

// ── 재생이 트는 음원 ── 곡의 음원 주소는 재생 중에도 바뀐다(재생과 동시에 하던 다운로드가 다시 찾는다). 재생 쪽 기록은 튼 음원을 따른다

test("재생이 트는 음원: 여는 동안 곡의 음원이 바뀌어도 재생 횟수는 튼 음원에 센다", async () => {
  const p = h.makePlayer();
  const track = yt("pk1xxxxxxxx");
  p.currentTrack = track;
  audioCache.recordDownloadStart("yt:pk1yyyyyyyy", yt("pk1yyyyyyyy"));
  behavior.stream = () => ({ url: "https://rr1.googlevideo.com/videoplayback?id=x", duration: 100, title: "X 영상의 제목" });
  behavior.fetch = () => {
    track.audioUrl = tracks.watch("pk1yyyyyyyy"); // 재생과 동시에 하던 다운로드가 X가 내려간 것을 알고 Y로 다시 찾았다
    return { ok: true, status: 200, body: new PassThrough() };
  };
  let key: string | null | undefined;
  try {
    assert.equal((await p.play(0)).ok, true);
    key = p.playback?.audioKey;
  } finally {
    h.dispose(p);
  }
  assert.equal(h.audioRow("yt:pk1xxxxxxxx")?.play_count, 1);
  assert.equal(h.audioRow("yt:pk1yyyyyyyy")?.play_count, 0);
  assert.equal(key, "yt:pk1xxxxxxxx");
  // 링크 데이터는 다음에 열 음원(Y)으로 적되, 받은 서술자의 제목은 X의 것이라 확인됨으로 치지 않는다
  assert.equal(h.lookupRow(track.requestKey)?.audio_url, tracks.watch("pk1yyyyyyyy"));
  assert.equal(h.lookupRow(track.requestKey)?.title_verified, 0);
});

test("재생이 트는 음원: 캐시 폴백이 다른 음원의 파일로 끝나면(다시 찾은 다운로드) 재생의 키, 길이, 재생 횟수는 그 파일의 것이다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("pl1xxxxxxxx");
  const yFile = h.seedCache("yt:pl1yyyyyyyy", yt("pl1yyyyyyyy"), { durationSec: 222 });
  behavior.stream = () => ({ url: "https://media.test/x", duration: 100 });
  // 같은 다운로드를 기다리던 다른 서버의 곡이 다시 찾아 다른 파일로 끝났다
  behavior.download = () => new Promise((done) => setTimeout(() => done(yFile), 20));
  behavior.fetch = () => {
    throw new Error("끊김");
  };
  try {
    assert.equal((await p.play(0)).ok, true);
    assert.equal(p.playback?.cacheFile, yFile);
    assert.equal(p.playback?.audioKey, "yt:pl1yyyyyyyy");
    assert.equal(p.playback?.lengthMs, 222_000, "열리지 않은 X 스트림의 길이가 아니다");
    assert.equal(audioCache._protectedKeys.get(p.guild.id), "yt:pl1yyyyyyyy", "트는 파일을 지킨다(퇴거가 지우지 않게)");
  } finally {
    h.dispose(p);
  }
  assert.equal(h.audioRow("yt:pl1yyyyyyyy")?.play_count, 1);
  assert.equal(h.audioRow("yt:pl1xxxxxxxx")?.play_count ?? 0, 0);
});

test("재생이 트는 음원: 캐시 폴백이 막 받은 파일(캐시 행을 적기 전)을 열어도 재생의 키는 그 곡의 음원이고 보호를 풀지 않는다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("pv1vvvvvvvv");
  behavior.stream = () => ({ url: "https://media.test/v", duration: 100 });
  behavior.fetch = () => {
    h.writeCacheFile("yt:pv1vvvvvvvv"); // 다운로드가 파일을 옮겼고 아직 cached로 적지 않았다
    throw new Error("끊김");
  };
  try {
    assert.equal((await p.play(0)).ok, true);
    assert.equal(p.playback?.audioKey, "yt:pv1vvvvvvvv");
    assert.equal(audioCache._protectedKeys.get(p.guild.id), "yt:pv1vvvvvvvv");
  } finally {
    h.dispose(p);
  }
});

test("직전 주소: 세그먼트 목록 서술자(끝난 지 얼마 안 된 긴 방송)도 위치 이동에서 다시 쓴다", async () => {
  const expire = Math.floor(Date.now() / 1000) + 3600;
  const p = h.makePlayer();
  p.currentTrack = yt("pw1wwwwwwww", { duration: 3600 });
  let asked = 0;
  const base = `https://rr1.googlevideo.com/videoplayback?id=w&expire=${expire}`;
  behavior.stream = () => (asked++, { url: base, duration: 3600, fragments: { base, count: 1800 } });
  try {
    await p.play(0);
    await p.play(600_000, { continued: true });
  } finally {
    h.dispose(p);
  }
  assert.equal(calls.fragments.length, 2, "세그먼트로 두 번 열었다");
  assert.equal(asked, 1);
});

test("재생이 트는 음원: SponsorBlock 구간은 트는 음원의 것이다(물은 영상과 트는 음원이 다르면 다시 묻는다)", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("pu1xxxxxxxx");
  const yFile = h.seedCache("yt:pu1yyyyyyyy", yt("pu1yyyyyyyy"), { durationSec: 222 });
  behavior.stream = () => ({ url: "https://media.test/x", duration: 100 });
  behavior.download = () => new Promise((done) => setTimeout(() => done(yFile), 20));
  behavior.fetch = () => {
    throw new Error("끊김");
  };
  const asked: string[] = [];
  behavior.sponsor = (t) => {
    asked.push(String(t.audioUrl));
    return segments([{ start: t.audioUrl?.includes("yyy") ? 100 : 50, end: 110, categories: ["sponsor"] }]);
  };
  try {
    assert.equal((await p.play(30_000)).ok, true);
    assert.equal(p.playback?.audioKey, "yt:pu1yyyyyyyy");
    assert.equal(p.playback?.sponsor?.skipSegments[0]?.start, 100, "Y의 구간");
  } finally {
    h.dispose(p);
  }
  assert.deepEqual(asked, [tracks.watch("pu1xxxxxxxx"), tracks.watch("pu1yyyyyyyy")]);
});

test("재생이 트는 음원: 트는 중에 곡이 다른 음원으로 다시 찾아져 그 다운로드가 끝나도 이 재생의 길이로 적지 않는다", async () => {
  const p = h.makePlayer();
  const x = "https://files.test/x.mp3";
  const y = "https://files.test/y.mp3";
  p.currentTrack = tracks.direct(x);
  behavior.stream = () => ({ url: x, platform: "direct" });
  behavior.directStream = () => Object.assign(new PassThrough(), { live: false, bounded: true, describe: () => "가짜" });
  let finished!: () => void;
  const done = new Promise<void>((resolve) => (finished = resolve));
  // 재생을 연 뒤에 끝나는 다운로드. 그사이 곡은 다른 음원으로 다시 찾아졌다(지정한 음원이 사라졌다)
  behavior.download = (t) =>
    new Promise((resolve) =>
      setTimeout(() => {
        t.audioUrl = y;
        resolve(h.seedCache(`dl:${md5(y)}`, tracks.direct(y), { durationSec: 333 }));
        setImmediate(finished);
      }, 20),
    );
  try {
    assert.equal((await p.play(0)).ok, true);
    await done;
    await tick();
    assert.equal(p.playback?.lengthMs, null, "트는 것은 X 다");
  } finally {
    h.dispose(p);
  }
});

test("상주 자리의 정지는 곡만 비우고 직전 재생을 남긴다. 다음 곡은 앞 곡의 주소를 쓰지 않는다", async () => {
  const expire = Math.floor(Date.now() / 1000) + 3600;
  const p = h.makePlayer();
  behavior.stream = (t) => ({ url: `https://rr1.googlevideo.com/videoplayback?id=${t.id}&expire=${expire}`, duration: 300 });
  p.currentTrack = yt("ph1aaaaaaaa");
  try {
    await p.play(0);
    await p.stopStaying();
    p.audioPlayer.emit(AudioPlayerStatus.Idle);
    for (let i = 0; i < 5; i++) await tick();
    assert.equal(p.currentTrack, null);
    assert.notEqual(p.playback, null, "재생은 남는다");

    p.currentTrack = yt("ph1bbbbbbbb");
    await p.play(30_000);
  } finally {
    h.dispose(p);
  }
  assert.match(calls.fetches.at(-1)?.url ?? "", /id=ph1bbbbbbbb/);
});

test("직접 링크 HLS VOD의 위치 이동: 그 위치를 여는 쪽에 넘기고, ffmpeg는 받기 시작한 세그먼트와의 차이만 건너뛴다", async () => {
  const p = h.makePlayer();
  p.currentTrack = tracks.direct("https://h.test/vod/index.m3u8", { duration: 600 });
  behavior.stream = () => ({ url: "https://h.test/vod/index.m3u8", platform: "direct" });
  const asked: Array<{ startMs?: number } | undefined> = [];
  behavior.directStream = (_url, opts) => {
    asked.push(opts);
    return Object.assign(new PassThrough(), { live: false, bounded: true, startedAtMs: 90_000, describe: () => "HLS 가짜" });
  };

  await playOnce(p, 95_500);

  assert.equal(asked[0]?.startMs, 95_500);
  const args = calls.spawns[0].args;
  assert.equal(args[args.indexOf("-ss") + 1], "5.500000");
});

test("새로 트는 곡의 첫 SponsorBlock 구간이 인트로면 그 끝에서 시작한다", async () => {
  const track = yt("qqqqqqqqqqq");
  h.seedCache("yt:qqqqqqqqqqq", track);
  const p = h.makePlayer();
  p.currentTrack = track;
  behavior.sponsor = () => segments([{ start: 0.4, end: 12.5, categories: ["intro"] }]);

  await playOnce(p);

  assert.equal(p.playback?.startOffsetMs, 12500);
  const args = calls.spawns[0].args;
  assert.equal(args[args.indexOf("-ss") + 1], "12.500000");
});

test("유튜브 곡은 스트림 응답의 제목으로 고치고 링크 데이터에 확인됨으로 적는다", async () => {
  const track = yt("rrrrrrrrrrr", { title: "재생목록이 준 옛 제목" });
  const p = h.makePlayer();
  p.currentTrack = track;
  behavior.stream = () => ({ url: "https://media.test/r", duration: 100, title: "영상 자체 제목" });

  await playOnce(p);

  assert.equal(p.currentTrack.title, "영상 자체 제목");
  const row = h.lookupRow(track.requestKey);
  assert.equal(row?.display_title, "영상 자체 제목");
  assert.equal(row?.title_verified, 1);
});

test("직접 지정한 음원으로 트는 유튜브 곡은 음원 쪽 제목으로 고치지 않는다(곡 정보는 요청의 것)", async () => {
  const track = yt("ttttttttttt", { title: "요청의 제목", audioFoundBy: "pinned" });
  const p = h.makePlayer();
  p.currentTrack = track;
  behavior.stream = () => ({ url: "https://media.test/t", duration: 100, title: "지정한 음원의 제목" });

  await playOnce(p);

  assert.equal(p.currentTrack.title, "요청의 제목");
});

// ── 앞뒤 ───────────────────────────────────────────────────────────────

test("현재 곡이 없으면 대기열에서 꺼낸다", async () => {
  const track = yt("sssssssssss");
  h.seedCache("yt:sssssssssss", track);
  const p = h.makePlayer();
  p.queue.push(track);

  await playOnce(p);

  assert.equal(p.currentTrack, track);
  assert.equal(p.queue.length, 0);
});

test("현재 곡도 대기열도 없으면 실패 문장을 반환한다", async () => {
  const p = h.makePlayer();

  const r = await playOnce(p);

  assert.deepEqual(r, { ok: false, code: "queue-empty" });
});

test("음성에 안 붙어 있으면 먼저 붙는다", async () => {
  const track = yt("ttttttttttt");
  h.seedCache("yt:ttttttttttt", track);
  const p = h.makePlayer({ connected: false });
  p.currentTrack = track;

  await playOnce(p);

  assert.ok(p.connection, "연결을 만들었다");
});

test("멈춤 사유가 있으면 불러만 두고 멈춘 상태로 둔다", async () => {
  const track = yt("uuuuuuuuuuu");
  h.seedCache("yt:uuuuuuuuuuu", track);
  const p = h.makePlayer();
  p.currentTrack = track;
  p.pause.setHolds(["alone"]);

  await playOnce(p);

  assert.equal(p.paused, true);
  assert.equal(h.fakeAudioOf(p).played.length, 1, "리소스는 건다. 멈추는 것은 Playing 리스너다");
});

test("틀고 나면 저장한다. 위치를 두고 다시 열어도 같다", async () => {
  const track = yt("vvvvvvvvvvv");
  h.seedCache("yt:vvvvvvvvvvv", track);
  const p = h.makePlayer();
  p.currentTrack = track;

  await p.play(0);
  await playOnce(p, 1000);

  assert.deepEqual(calls.persists, ["play", "play"]);
});

test("재생 시작 줄: 제목은 따옴표로 묶고, 시작 위치와 음원 길이는 정수 초, 소리를 어디서 읽나는 맨 뒤", async () => {
  const track = yt("wwwwwwwwwww", { title: "A | B" });
  h.seedCache("yt:wwwwwwwwwww", track, { durationSec: 201.6 });
  const p = h.makePlayer();
  p.currentTrack = track;
  const from = sink.buffer.length;

  await playOnce(p, 42_400);

  const lines = sink.buffer
    .slice(from)
    .filter((e) => e.text.startsWith("재생: "))
    .map((e) => `${e.level} ${e.text}`);
  assert.deepEqual(lines, ['info 재생: "A | B" (youtube) | 시작 42초 / 길이 202초 | 출처=캐시']);
});

test("멈춘 채 여는 곡은 재생 시작 줄 끝에 일시정지 원인을 붙이고, info 줄을 따로 더하지 않는다", async () => {
  const track = yt("wwwwwwwwwwx", { title: "C" });
  h.seedCache("yt:wwwwwwwwwwx", track, { durationSec: 100 });
  const p = h.makePlayer();
  p.currentTrack = track;
  p.pause.setUser(true);
  const from = sink.buffer.length;

  await playOnce(p, 0);

  const infos = sink.buffer
    .slice(from)
    .filter((e) => e.level === "info" && e.category === "player")
    .map((e) => e.text);
  assert.deepEqual(infos, ['재생: "C" (youtube) | 시작 0초 / 길이 100초 | 출처=캐시 | 일시정지(user)']);
});

test("리소스를 만든 뒤 voice에 넘기기 전에 실패하면 그 출력을 destroy 한다(ffmpeg, 인코더가 남지 않게)", async () => {
  const track = yt("vvvvvvvvvvv");
  h.seedCache("yt:vvvvvvvvvvv", track);
  const p = h.makePlayer();
  p.currentTrack = track;
  // 재생을 확정하기 전에 기다리는 SponsorBlock 조회가 DB 닫힘으로 예외를 던진다(종료 중)
  behavior.sponsor = () => {
    throw codedError("DB_NOT_OPEN", testText("DB가 닫혔다"));
  };

  await playOnce(p, 3000);

  assert.equal(calls.resources.length, 1);
  assert.equal(h.fakeAudioOf(p).played.length, 0, "voice에 넘기지 못했다");
  assert.equal(calls.resources[0].input.destroyed, true);
});

test("트는 사이에 플레이어가 버려지면 틀지 않고 출력을 destroy 하며 단계를 playing으로 덮지 않는다", async () => {
  const track = yt("uuuuuuuuuuu");
  h.seedCache("yt:uuuuuuuuuuu", track);
  const p = h.makePlayer();
  p.currentTrack = track;
  let answer: (s: null) => void = () => {};
  behavior.sponsor = () => new Promise((resolve) => (answer = resolve));

  // 위치 이동(0이 아님)이라 인트로 조회를 건너뛰고, 리소스를 만든 뒤 SponsorBlock 응답을 기다린다
  const playing = p.play(3000);
  while (calls.resources.length === 0) await new Promise((r) => setImmediate(r));
  await p.dispose({ reason: testText("테스트"), session: "keep", end: "stop" });
  answer(null);
  const r = await playing;
  h.dispose(p);

  assert.deepEqual(r, { ok: false, code: "disposed" });
  assert.equal(h.fakeAudioOf(p).played.length, 0);
  assert.equal(calls.resources[0].input.destroyed, true);
  assert.equal(p.lifecycle.phase, "disposed");
});

test("끊긴 라이브를 다시 여는 사이에 플레이어가 버려지면 끝 처리가 다음 곡으로 넘기지 않는다", async () => {
  const p = h.makePlayer();
  h.fastReconnect(p);
  p.play = async () => ({ ok: false, code: "disposed" });
  assert.equal(await p.reconnect.run("곡", 1), true);
  // 종료 중이라 붙지 않았을 때도 넘기지 않는다
  p.play = async () => ({ ok: false, code: "bot-shutting-down" });
  assert.equal(await p.reconnect.run("곡", 1), true);
  h.dispose(p);
});

test("볼륨 정규화를 켠 서버에서 측정값이 있는 캐시 파일은 게인 탭이 처음부터 고정 게인을 반환하고 리미터를 켠다", async () => {
  const track = yt("nnnnnnnnnnn");
  h.seedCache("yt:nnnnnnnnnnn", track);
  const row = audioCache.lookupByAudioKey("yt:nnnnnnnnnnn");
  loudness.recordFile("yt:nnnnnnnnnnn", { integrated: -8, truePeak: -0.5, peakP99: -1 }, { sizeBytes: row?.file_size_bytes ?? null, durationSec: row?.duration_sec ?? null, audioVersion: null });
  const p = h.makePlayer();
  await guildSettings.setNormalize(p.guild.id, true);
  try {
    p.currentTrack = track;
    await playOnce(p);
    assert.deepEqual(p.playback?.tap?.frame(0), { gain: -6, press: true });
    await guildSettings.setNormalize(p.guild.id, false);
    assert.equal(p.playback?.tap?.frame(960).press, true, "끄면 0 dB로 돌아오는 동안에도 리미터를 켠다");
  } finally {
    await guildSettings.setNormalize(p.guild.id, false);
    h.dispose(p);
  }
});

test("볼륨은 출력이 만들 때 받고, voice에는 인코딩한 Opus를 넘긴다(inlineVolume 없이)", async () => {
  const track = yt("wwwwwwwwwww");
  h.seedCache("yt:wwwwwwwwwww", track);
  const p = h.makePlayer();
  p.currentTrack = track;
  p.volume = 40;

  await playOnce(p);

  assert.equal(calls.resources[0].input.gain, gainOf(40));
  assert.equal(p.playback?.output, calls.resources[0].input);
  assert.equal(calls.resources[0].options.inputType, StreamType.Opus);
  assert.equal(calls.resources[0].options.inlineVolume, undefined, "넘기면 voice가 prism의 디코더, 볼륨, 인코더를 다시 끼운다");
});

test("틀면 넘침 안전망을 5초 간격으로 건다", async () => {
  const track = yt("xxxxxxxxxxx");
  h.seedCache("yt:xxxxxxxxxxx", track, { durationSec: 100 });
  const p = h.makePlayer();
  p.currentTrack = track;

  await p.play(40000);
  const delay = h.timerDelay(p.watch.overflowTimer); // 치우기 전에 읽는다
  h.dispose(p);

  assert.equal(delay, 5000);
});

test("play()는 느린 곡 찾기에 들어가기 전에 여는 중(starting)을 건다. 멎음 감시가 여는 중인 곡을 넘기지 않는다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("x2xxxxxxxxx");
  let release: (() => void) | null = null;
  behavior.stream = () =>
    new Promise((_, reject) => {
      release = () => reject(new Error("그만"));
    });

  const opening = p.play(0);
  assert.equal(p.isPlayStarting, true, "호출하는 즉시");
  for (let i = 0; i < 100 && !release; i++) await new Promise((done) => setImmediate(done));
  assert.ok(release, "곡 찾기에 들어갔다");
  assert.equal(p.isPlayStarting, true, "곡을 찾는 동안에도");

  p.watch.checkIdle();
  assert.equal(p.currentTrack?.id, "x2xxxxxxxxx", "넘기지 않는다");
  assert.notEqual(p.watch.idleTimer, null, "여는 일이 끝난 뒤 다시 본다");

  (release as unknown as () => void)();
  await opening;
  h.dispose(p);
});

// ── 재생 뒤에 오는 신호 ────────────────────────────────────────────────

test("다른 곡을 틀면 앞 곡의 퇴거 보호를 풀고 새 곡을 보호한다", async () => {
  const track = yt("y1yyyyyyyyy");
  h.seedCache("yt:y1yyyyyyyyy", track);
  const p = h.makePlayer();
  audioCache.protect(p.guild.id, "yt:y0yyyyyyyyy");
  p.currentTrack = track;

  await playOnce(p);

  const live = audioCache._liveKeys();
  assert.equal(live.has("yt:y0yyyyyyyyy"), false);
  assert.equal(live.has("yt:y1yyyyyyyyy"), true);
  p.releaseAudioProtection();
});

test("라이브 ffmpeg의 종료 코드를 적는다. 신호로 죽으면 -1", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("z1zzzzzzzzz");
  behavior.stream = () => ({ url: "https://hls.test/live.m3u8", protocol: "m3u8", liveStatus: "is_live" });

  await playOnce(p);
  assert.equal(p.playback?.input?.exitCode, null, "여는 순간에는 비운다");
  calls.spawns[0].emit("exit", 1, null);
  assert.equal(p.playback?.input?.exitCode, 1);

  h.reset();
  const q = h.makePlayer();
  q.currentTrack = yt("z2zzzzzzzzz");
  behavior.stream = () => ({ url: "https://hls.test/live.m3u8", protocol: "m3u8", liveStatus: "is_live" });
  await playOnce(q);
  calls.spawns[0].emit("exit", null, "SIGKILL");
  assert.equal(q.playback?.input?.exitCode, -1);
});

test("청크 스트림이 끊기면 캐시 전환을 먼저 묻고, 그 답을 청크 스트림에 반환한다", async () => {
  const p = h.makePlayer({ as: SwitchAsked });
  const track = yt("z3zzzzzzzzz");
  p.currentTrack = track;
  behavior.stream = () => ({ url: "https://rr1.googlevideo.com/videoplayback?clen=4096", duration: 100 });

  await playOnce(p);
  const { onInterrupt, onResumed } = calls.chunked[0];
  assert.ok(onInterrupt && onResumed, "청크 스트림에 끊김과 복구 알림을 건다");

  assert.equal(onInterrupt(new Error("끊김")), true, "전환이 예약되면 청크 스트림은 이어받지 않는다");
  assert.deepEqual(p.asked, [track], "그 재생의 곡으로 묻는다(현재 곡이 바뀌었어도)");
  assert.doesNotThrow(() => onResumed({ attempts: 1, downtimeMs: 500, starvedMs: 0 }));
});

test("스트림이 복구 불가로 끊기면 캐시 전환을 걸고 ffmpeg 입력을 닫는다", async () => {
  const p = h.makePlayer({ as: SwitchAsked });
  const track = yt("z4zzzzzzzzz");
  p.currentTrack = track;
  behavior.stream = () => ({ url: "https://media.test/e", duration: 100 });
  const body = new PassThrough();
  behavior.fetch = () => ({ ok: true, status: 200, body });

  await playOnce(p);
  const ffmpeg = calls.spawns[0];
  body.emit("error", new Error("끊김"));
  await new Promise((done) => setImmediate(done)); // 본문의 오류는 무응답 감시를 거쳐 다음 틱에 전달된다

  assert.deepEqual(p.asked, [track]);
  assert.equal(ffmpeg.stdin.writableEnded, true, "입력을 닫아야 출력이 끝나 전환이나 Idle로 넘어간다");
});

// ── 입력이 온전히 끝났는가(곡 끝 판정이 본다) ─────────────────────────────

const tick = () => new Promise((done) => setImmediate(done));

test("파이프 분기: 입력 스트림이 깨지면 입력을 닫은 ffmpeg가 0으로 끝나도 깨진 것으로 적는다", async () => {
  const p = h.makePlayer();
  p.currentTrack = yt("z5zzzzzzzzz");
  behavior.stream = () => ({ url: "https://media.test/e", duration: 100 });
  const body = new PassThrough();
  behavior.fetch = () => ({ ok: true, status: 200, body });

  await playOnce(p);
  assert.equal(p.playback?.input?.broken, null, "여는 순간에는 온전하다");
  body.emit("error", new Error("끊김"));
  await tick();
  calls.spawns[0].emit("exit", 0, null);

  assert.equal(p.playback?.input?.exitCode, 0);
  assert.match(asText(p.playback?.input?.broken ?? ""), /입력 스트림 오류/);
});

test("파이프 분기: 청크 스트림이 전체 크기를 다 받지 못하고 끝나면 깨진 것, 다 받고 끝나면 온전하다", async () => {
  for (const [received, broken] of [
    [1000, true],
    [4096, false],
  ] as const) {
    h.reset();
    const p = h.makePlayer();
    p.currentTrack = yt("z6zzzzzzzzz");
    behavior.stream = () => ({ url: "https://rr1.googlevideo.com/videoplayback?clen=4096", duration: 100 });

    await playOnce(p);
    const stream = calls.chunkedStreams[0];
    stream.received = received;
    stream.end();
    await tick();

    assert.equal(p.playback?.input?.broken != null, broken, `${received}/4096B`);
    if (broken) assert.match(asText(p.playback?.input?.broken ?? ""), /1000\/4096B/);
  }
});

test("파일, 주소 분기도 ffmpeg가 0이 아닌 코드로 끝나면 깨진 것으로 적는다", async () => {
  const cachedTrack = yt("z7zzzzzzzzz");
  h.seedCache("yt:z7zzzzzzzzz", cachedTrack);
  const p = h.makePlayer();
  p.currentTrack = cachedTrack;
  await playOnce(p);
  assert.equal(calls.spawns[0].label, "playback");
  assert.equal(p.playback?.input?.broken, null, "여는 순간에는 온전하다");
  calls.spawns[0].emit("exit", 2, null);
  assert.match(asText(p.playback?.input?.broken ?? ""), /종료 코드 2/);

  h.reset();
  const q = h.makePlayer();
  q.currentTrack = yt("z8zzzzzzzzz");
  behavior.stream = () => ({ url: "https://hls.test/vod.m3u8", protocol: "m3u8", duration: 100 });
  await playOnce(q);
  calls.spawns[0].emit("exit", 1, null);
  assert.match(asText(q.playback?.input?.broken ?? ""), /종료 코드 1/);
});

test("연 입력의 종류를 적는다. 청크 스트림은 끊겼을 때 남길 상태(이어받는 중인가)를 준다", async () => {
  const kinds: Array<[string, () => void]> = [
    ["청크", () => (behavior.stream = () => ({ url: "https://rr1.googlevideo.com/videoplayback?clen=4096", duration: 100 }))],
    ["단일 GET", () => (behavior.stream = () => ({ url: "https://media.test/e", duration: 100 }))],
    ["직접 링크", () => (behavior.stream = () => ({ url: "https://files.test/a.mp3", platform: "direct", duration: 100 }))],
    ["HLS", () => (behavior.stream = () => ({ url: "https://hls.test/vod.m3u8", protocol: "m3u8", duration: 100 }))],
  ];
  for (const [kind, arrange] of kinds) {
    h.reset();
    const p = h.makePlayer();
    p.currentTrack = yt("k1kkkkkkkkk");
    arrange();
    await playOnce(p);
    assert.equal(asText(p.playback?.input?.kind ?? ""), kind);
    if (kind === "청크") {
      assert.doesNotMatch(asText(p.playback?.input?.detail() ?? ""), /이어받는 중/);
      calls.chunkedStreams[0].resuming = true;
      assert.match(asText(p.playback?.input?.detail() ?? ""), /^청크 #1 · .* · 이어받는 중$/);
    } else assert.equal(p.playback?.input?.detail(), null, kind);
  }

  h.reset();
  const cachedTrack = yt("k2kkkkkkkkk");
  h.seedCache("yt:k2kkkkkkkkk", cachedTrack);
  const f = h.makePlayer();
  f.currentTrack = cachedTrack;
  await playOnce(f);
  assert.equal(asText(f.playback?.input?.kind ?? ""), "파일");
});

test("오디오 플레이어는 패킷 공급이 끊겨도 10초(프레임 500개)를 버틴다", () => {
  let options: unknown = null;
  const p = new h.Player(h.fakeGuild("g9"), null, null, {
    createAudioPlayer: ((opts: unknown) => {
      options = opts;
      return new EventEmitter();
    }) as never,
  });
  h.dispose(p);
  assert.deepEqual(options, { behaviors: { maxMissedFrames: 500 } });
});

test("캐시에 적힌 길이가 보이던 값과 2초 안이면 표시는 그대로, 곡 끝 판정은 음원의 길이", async () => {
  const track = yt("n1nnnnnnnnn");
  h.seedCache("yt:n1nnnnnnnnn", track, { durationSec: 180.4 });
  const p = h.makePlayer();
  p.currentTrack = track;

  await playOnce(p);

  assert.equal(p.currentTrack.duration, 180);
  assert.equal(p.playback?.lengthMs, 180_400);
});

test("다운로드 전에 길이를 몰랐던 곡(직접 링크)은 동시에 다운로드가 끝나면 음원 길이를 알고 패널을 고친다", async () => {
  const p = h.makePlayer();
  const seen = recordPanel({ player: p });
  const track = tracks.direct("https://files.test/len.mp3", { durationSource: "unknown" });
  p.currentTrack = track;
  behavior.stream = () => ({ url: "https://files.test/len.mp3", platform: "direct" });
  behavior.directStream = () => Object.assign(new PassThrough(), { headers: { "content-length": "4096" }, live: false, bounded: true });
  let finish: () => void = () => {};
  behavior.download = (t) =>
    new Promise((done) => {
      finish = () => {
        // 진짜 다운로드처럼 캐시에 잰 길이를 적고 표시를 채운다
        const key = `dl:${md5("https://files.test/len.mp3")}`;
        const file = h.writeCacheFile(key);
        audioCache.recordDownloadComplete(key, 4, t, { durationSec: 123.4 });
        Object.assign(t, { duration: 123.4, durationSource: "measured" });
        done(file);
      };
    });

  await playOnce(p);
  assert.equal(p.playback?.lengthMs, null, "다운로드 전에는 모른다");
  finish();
  for (let i = 0; i < 10; i++) await new Promise((done) => setImmediate(done));
  seen.stop();

  assert.equal(p.playback?.lengthMs, 123_400);
  assert.ok(seen.includes("update"), "표시 길이가 바뀌어 패널을 고친다");
});

test("HLS 다시보기가 세그먼트를 건너뛰면 입력을 끊고 깨진 것으로 적는다. 라이브는 이어 튼다", async () => {
  const line = "[in#0/hls @ 000001] Segment 3 of playlist 0 failed too many times, skipping\n";
  for (const [liveStatus, cut] of [
    [null, true],
    ["is_live", false],
  ] as const) {
    h.reset();
    const p = h.makePlayer();
    p.currentTrack = yt("s5sssssssss");
    behavior.stream = () => ({ url: "https://hls.test/vod.m3u8", protocol: "m3u8", duration: 100, liveStatus });
    await playOnce(p);
    const ffmpeg = calls.spawns[0];
    assert.equal(ffmpeg.args[ffmpeg.args.indexOf("-loglevel") + 1], "warning", "건너뛴 줄은 warning이다");

    ffmpeg.stderr.write("[in#0/hls @ 000001] Failed to open segment 3 of playlist 0\n[in#0/hls @ 0000");
    ffmpeg.stderr.write(line.slice(15));
    await new Promise((done) => setImmediate(done));

    assert.equal(ffmpeg.killed, cut, String(liveStatus));
    if (cut) assert.equal(asText(p.playback?.input?.broken ?? ""), "HLS 세그먼트를 건너뜀: Segment 3 of playlist 0 failed too many times, skipping");
    else assert.equal(p.playback?.input?.broken, null);
  }
});
