// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/media/ffmpeg/args.ts, src/sources/youtube, src/player/player.ts: 라이브(HLS) 재생 경로의 불변식.
// HLS만 ffmpeg에 주소를 넘긴다(다른 스트림이 이 길로 새면 httpHeaders와 폴백이 빠진다). 라이브는 길이가 없어 탐색, 반복도 따로 다룬다

import { test } from "node:test";
import assert from "node:assert/strict";

import { Player } from "../../src/player/player.ts";
import { PlaybackState } from "../../src/player/playback-state.ts";
import { LiveReconnect } from "../../src/player/live-reconnect.ts";
import { PlaybackWatch } from "../../src/player/playback-watch.ts";
import * as youtubeSource from "../../src/sources/youtube/index.ts";
import { capabilities, _internals } from "../../src/media/ffmpeg/path.ts";
import * as progressBars from "../../src/ui/progress-bar.ts";

import { buildFfmpegArgs } from "../../src/media/ffmpeg/args.ts";
import { isHlsStream } from "../../src/rules/transport-of.ts";
const idx = (args: string[], flag: string) => args.indexOf(flag);

test("능력 확인: 우리가 깔아 주는 빌드는 https와 hls를 갖췄다", () => {
  const caps = capabilities();
  assert.equal(caps.https, true, "https 프로토콜이 있어야 라이브 주소를 연다");
  assert.equal(caps.hls, true, "hls 디먹서가 있어야 재생목록을 읽는다");
  assert.equal(caps.ok, true);
  assert.equal(typeof caps.segMaxRetry, "boolean", "세그먼트 재시도 옵션은 있고 없고를 가린다");
  assert.equal(typeof caps.dash, "boolean", "DASH 세그먼트 목록을 여는지도 가린다");
});

test("능력 확인 결과는 캐시된다. 재생할 때마다 프로세스를 실행하지 않는다", () => {
  assert.equal(capabilities(), capabilities(), "동일 객체를 반환해야 함");
});

test("liveStatusOf: 방송 중과 시작 전을 구분한다", () => {
  // _detectLive는 둘 다 참이라 "라이브 계열인가"만 판별한다. 재생은 이 둘을 다르게 다뤄야 한다.
  assert.equal(youtubeSource.liveStatusOf({ live_status: "is_live" }), "is_live");
  assert.equal(youtubeSource.liveStatusOf({ live_status: "is_upcoming" }), "is_upcoming");
  assert.equal(youtubeSource.liveStatusOf({ live_status: "was_live" }), null, "끝난 방송은 VOD다");
  assert.equal(youtubeSource.liveStatusOf({ live_status: "not_live" }), null);
  assert.equal(youtubeSource.liveStatusOf({}), null);
  assert.equal(youtubeSource.liveStatusOf(null), null);
  // live_status를 안 주는 응답(flat 검색 항목 등)에서는 is_live만 보고 판단한다.
  assert.equal(youtubeSource.liveStatusOf({ is_live: true }), "is_live");
  // 다만 live_status가 명시됐다면 그쪽이 정본이다. was_live인데 is_live가 남아 오는 경우.
  assert.equal(youtubeSource.liveStatusOf({ live_status: "was_live", is_live: true }), null);
});

test("titleOf: 라이브 제목에 붙는 조회 시각을 떼어 낸다", () => {
  // yt-dlp는 라이브의 `title` 뒤에 조회 시각을 붙인다. 그대로 쓰면 대기열, 패널, 로그에
  // "... 2026-09-21 02:58"이 따라다니고, 새로 조회할 때마다 제목이 달라진다.
  const live = { live_status: "is_live", title: "lofi radio 2026-09-21 02:26", fulltitle: "lofi radio" };
  assert.equal(youtubeSource.titleOf(live), "lofi radio");

  // 라이브가 아니면 둘이 같다. 건드릴 것이 없다
  assert.equal(youtubeSource.titleOf({ title: "보통곡", fulltitle: "보통곡" }), "보통곡");
  assert.equal(youtubeSource.titleOf({ title: "fulltitle 없음" }), "fulltitle 없음");
  // fulltitle이 비어 오면 title로 돌아간다
  assert.equal(youtubeSource.titleOf({ live_status: "is_live", title: "A", fulltitle: "   " }), "A");
  assert.equal(youtubeSource.titleOf({}), null);
  assert.equal(youtubeSource.titleOf(null), null);
});

test("진행바: 라이브는 경과 시간 위치에 표식을 넣고 길이를 비운다", () => {
  const { progressBar } = progressBars;
  const live = progressBar(65, 0, { live: true });
  assert.match(live, /LIVE/, "라이브임을 알려야 한다");
  assert.doesNotMatch(live, /1:05/, "붙어 있은 시간은 곡 안의 위치가 아니다");
  assert.doesNotMatch(live, /●/, "찍을 지점이 없다");
  assert.ok(live.includes("-:--"), "길이는 모른다");

  // 보통 곡은 그대로다
  const normal = progressBar(65, 200);
  assert.match(normal, /1:05/);
  assert.match(normal, /3:20/);
  assert.match(normal, /●/);

  // 길이를 모르면(다운로드 전의 직접 링크) 길이 위치를 비운다. 0:00은 길이가 0인 곡으로 읽힌다
  assert.match(progressBar(65, 0), /^`1:05` ●▬+ `--:--`$/);
});

test("isHlsStream: m3u8 계열만 참", () => {
  assert.equal(isHlsStream({ protocol: "m3u8_native" }), true);
  assert.equal(isHlsStream({ protocol: "m3u8" }), true);
  assert.equal(isHlsStream({ protocol: "https" }), false);
  assert.equal(isHlsStream({ protocol: "http_dash_segments" }), false);
  assert.equal(isHlsStream({}), false);
  assert.equal(isHlsStream(null), false);
  assert.equal(isHlsStream("https://x/y.m3u8"), false, "문자열 서술자에는 방식 정보가 없다");
});

test("URL 입력: 주소는 -i 바로 뒤에 온다", () => {
  const url = "https://manifest.googlevideo.com/api/manifest/hls_playlist/x/index.m3u8";
  const args = buildFfmpegArgs({ url });
  assert.equal(args[idx(args, "-i") + 1], url);
  assert.deepEqual(args.slice(-7), ["-f", "f32le", "-ar", "48000", "-ac", "2", "pipe:1"]);
});

test("URL 입력: 잔끊김은 ffmpeg가 먹되 EOF로는 재접속하지 않는다", () => {
  const args = buildFfmpegArgs({ url: "https://x/index.m3u8" });
  for (const flag of ["-reconnect", "-reconnect_streamed", "-reconnect_on_network_error"]) {
    assert.equal(args[idx(args, flag) + 1], "1", `${flag}가 켜져 있어야 함`);
    assert.ok(idx(args, flag) < idx(args, "-i"), `${flag}는 입력 옵션이라 -i 앞이어야 함`);
  }
  // 라이브에서 EOF는 "방송이 끝났다"다. 켜면 그걸 오류로 보고 영영 재연결한다.
  assert.equal(idx(args, "-reconnect_at_eof"), -1);
});

test("URL 입력: -seg_max_retry는 빌드가 아는 경우에만 붙인다", () => {
  // ffmpeg는 모르는 옵션을 치명적 오류로 본다. 없는 빌드에 붙이면 재생이 시작조차 못 한다.
  const args = buildFfmpegArgs({ url: "https://x/index.m3u8" });
  const at = idx(args, "-seg_max_retry");
  if (capabilities().segMaxRetry) {
    assert.ok(at > -1, "아는 빌드에서는 붙어야 함");
    assert.ok(Number(args[at + 1]) > 0, "기본값 0이면 세그먼트 하나 실패에 스트림이 죽는다");
    assert.ok(at < idx(args, "-i"), "입력 옵션이라 -i 앞이어야 함");
  } else {
    assert.equal(at, -1, "모르는 빌드에는 붙이면 안 됨");
  }
});

test("URL 입력 + 오프셋: -ss는 -i 앞(입력측). 재생목록은 탐색 가능하다", () => {
  const args = buildFfmpegArgs({ url: "https://x/index.m3u8", seekMs: 30000 });
  assert.ok(idx(args, "-ss") < idx(args, "-i"), args.join(" "));
  assert.equal(args[idx(args, "-ss") + 1], "30.000000");
});

test("URL을 주지 않으면 분기가 바뀌지 않는다. 파이프가 기본이다", () => {
  for (const opts of [{}, { seekMs: 5000 }, { url: null }, { url: "" }]) {
    const args = buildFfmpegArgs(opts);
    assert.equal(args[idx(args, "-i") + 1], "pipe:0", JSON.stringify(opts));
  }
  // 둘을 같이 주면 URL이 이긴다. 다만 "캐시가 있으면 캐시로 튼다"를 정하는 것은 여기가 아니라
  // start-playback.ts의 resolveSource다(캐시 파일이 있으면 스트림 주소를 아예 받지 않는다).
  const withFile = buildFfmpegArgs({ file: "/cache/x.opus", url: "https://x/index.m3u8" });
  assert.equal(withFile[idx(withFile, "-i") + 1], "https://x/index.m3u8");
});

// 아래는 길이를 전제하는 곳(반복, 탐색). 라이브에는 길이가 없다.

const fakePlayer = (overrides = {}) => {
  const player = Object.create(Player.prototype);
  Object.assign(player, {
    currentTrack: null,
    queue: [],
    loop: "off",
    heldPositionMs: 0,
    _trackLabel: () => '"x" (youtube)',
    // 볼륨 정규화의 게인 조절기. 곡이 끝날 때 호출한다
    gain: { finish() {}, end() {} },
    // 청취 기록기. 곡이 끝날 때 호출한다
    recorder: { end() {} },
    ...overrides,
  });
  player.watch = new PlaybackWatch(player);
  return player;
};

test("반복: 라이브가 있으면 켤 수 없고, 끄는 것은 언제나 통한다", () => {
  const playing = fakePlayer({ currentTrack: { isLive: true }, loop: "off" });
  assert.equal(playing.hasLiveTrack(), true);
  playing.setLoop("track");
  assert.equal(playing.loop, "off", "끝이 없는 것을 반복할 수는 없다");

  const queued = fakePlayer({ currentTrack: { isLive: false }, queue: [{ isLive: false }, { isLive: true }] });
  assert.equal(queued.hasLiveTrack(), true, "대기열에 있어도 마찬가지다");
  queued.setLoop("queue");
  assert.equal(queued.loop, "off");

  // 이미 걸려 있던 반복은 풀 수 있어야 한다. 못 끄면 갇힌다
  const stuck = fakePlayer({ currentTrack: { isLive: true }, loop: "queue" });
  stuck.setLoop("off");
  assert.equal(stuck.loop, "off");
});

test("반복: 라이브가 없으면 평소대로 켜진다", () => {
  const player = fakePlayer({ currentTrack: { isLive: false }, queue: [{ isLive: false }] });
  assert.equal(player.hasLiveTrack(), false);
  player.setLoop("track");
  assert.equal(player.loop, "track");
});

test("반복: 라이브가 들어오면 걸려 있던 반복을 푼다", () => {
  const player = fakePlayer({ currentTrack: { isLive: true }, loop: "queue" });
  assert.equal(player.releaseLoopForLive(), true);
  assert.equal(player.loop, "off");
  assert.equal(player.releaseLoopForLive(), false, "이미 꺼져 있으면 할 일이 없다");
});

test("탐색: 라이브에는 옮길 위치가 없다. 재생을 다시 걸지 않는다", async () => {
  let played = 0;
  const player = fakePlayer({
    currentTrack: { isLive: true },
    play: () => {
      played++;
    },
  });
  const result = await player.seek(30000, "seek");
  assert.deepEqual(result, { ok: false, code: "live-no-seek" });
  assert.equal(played, 0, "play()까지 가면 안 된다");
});

test("_reset 후에도 능력 확인이 다시 선다", () => {
  _internals._reset();
  const caps = capabilities();
  assert.equal(caps.ok, true);
});

// 라이브가 끊겼을 때 무엇을 하는가. 길이가 없어 "일찍 끝났다"로 구분할 수 없으므로 ffmpeg의
// 종료 코드로 구분한다. 0이면 방송이 끝난 것, 그 밖은 사고다.

const endingPlayer = (overrides = {}) => {
  const played: number[] = [];
  const player = fakePlayer({
    lifecycle: new PlaybackState(),
    // Object.create라 클래스 필드 초기값이 없다. 곡 끝 처리가 쓰는 필드를 둔다
    failedTracks: 0,
    failedLabels: [],
    _laterEnd: null,
    _endScheduled: false,
    _endWaiters: new Set(),
    sponsorSkipper: { stop() {} },
    previousTracks: [],
    autoplay: "off",
    playback: { resource: { playbackDuration: 30_000 } },
    io: { sleep: async () => {} },
    releaseAudioProtection() {},
    play: async (ms: number) => {
      played.push(ms);
      return { ok: true };
    },
    ...overrides,
  });
  player.played = played;
  player.reconnect = new LiveReconnect(player);
  return player;
};

test("라이브 종료: ffmpeg가 0으로 끝나면 방송이 끝난 것이니 다음 곡으로", async () => {
  const finished = { title: "라디오", isLive: true };
  const next = { title: "다음곡" };
  const player = endingPlayer({ currentTrack: finished, queue: [next], playback: { live: true, input: { exitCode: 0 }, resource: { playbackDuration: 30_000 } } });

  await player.onTrackEnd("idle");

  assert.equal(player.currentTrack, next, "다음 곡으로 넘어가야 함");
  assert.deepEqual(player.played, [0]);
  assert.deepEqual(player.previousTracks, [finished]);
});

test("라이브 종료: 사고로 끊기면 같은 곡을 위치 0으로 다시 연다", async () => {
  // 위치 0으로 트는 것이 곧 "yt-dlp로 주소를 새로 불러온다"다. 만료된 주소로는 몇 번을 붙어도 실패한다.
  const finished = { title: "라디오", isLive: true };
  const next = { title: "다음곡" };
  const player = endingPlayer({ currentTrack: finished, queue: [next], playback: { live: true, input: { exitCode: 1 }, resource: { playbackDuration: 30_000 } } });

  await player.onTrackEnd("idle");

  assert.equal(player.currentTrack, finished, "같은 방송을 계속 튼다");
  assert.deepEqual(player.played, [0], "끊긴 위치가 아니라 라이브 엣지로 붙는다");
  assert.deepEqual(player.queue, [next], "대기열은 그대로");
});

test("라이브 종료: 사용자가 스킵한 것은 사고가 아니다", async () => {
  const finished = { title: "라디오", isLive: true };
  const next = { title: "다음곡" };
  const player = endingPlayer({ currentTrack: finished, queue: [next], playback: { live: true, input: { exitCode: -1 }, resource: { playbackDuration: 30_000 } } });

  await player.onTrackEnd("skip");

  assert.equal(player.currentTrack, next);
});

test("라이브 종료: 재시도를 다 쓰면 다음 곡으로 넘긴다", async () => {
  const finished = { title: "라디오", isLive: true };
  const next = { title: "다음곡" };
  const player = endingPlayer({ currentTrack: finished, queue: [next], playback: { live: true, input: { exitCode: 1 }, resource: { playbackDuration: 30_000 } } });
  // 이미 상한까지 다시 열어 본 상태로 둔다. 상한을 넘기면 포기해야 한다
  player._retryTrack = finished;
  player.retry = { used: 99, stalled: 0 };

  await player.onTrackEnd("idle");

  assert.equal(player.currentTrack, next);
  assert.deepEqual(player.played, [0]);
});

test("끝난 방송(was_live)은 재연결 대상이 아니다. 라이브 분기를 타지 않았다", async () => {
  // 대기열에 담길 때는 방송 중이었지만 재생 시점에는 다시보기였다. 길이가 있으니 평범한 곡이다.
  // 이때 재연결로 들어가면 정상 종료마다 몇 초씩 멈춘 뒤에야 다음 곡으로 넘어간다.
  const finished = { title: "끝난 방송", isLive: true, duration: 3600 };
  const next = { title: "다음곡" };
  const player = endingPlayer({
    currentTrack: finished,
    queue: [next],
    playback: { live: false, input: { exitCode: 1 }, resource: { playbackDuration: 3_600_000 } },
  });

  await player.onTrackEnd("idle");

  assert.equal(player.currentTrack, next);
  assert.deepEqual(player.played, [0]);
});
