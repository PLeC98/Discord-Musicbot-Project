// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/media/ffmpeg/args.ts buildFfmpegArgs: ffmpeg 인자 구성의 불변식.
//
// 오프셋 재생도 ffmpeg에 URL을 직접 넣지 않는다(httpHeaders가 빠지고, 스트리밍 실패 폴백을 건너뛰며,
// 정적 링크 빌드에서는 SIGSEGV로 죽어 무음이 된다). pipe 입력에서 `-ss`를 `-i` 앞에 두면 출력이 잘리는 것도 함께 고정한다.
//
// URL 입력은 HLS 분기에만 있다(live-hls.test.ts). 그 밖의 모든 경우는 pipe로 간다.

import { test } from "node:test";
import assert from "node:assert/strict";

import { buildFfmpegArgs } from "../../src/media/ffmpeg/args.ts";

const build = buildFfmpegArgs;

test("DASH 주소에는 HLS 옵션(-seg_max_retry)을 붙이지 않는다. ffmpeg는 모르는 옵션에 멈춘다", () => {
  const caps = { segMaxRetry: true };
  assert.ok(build({ url: "https://x/a.m3u8", caps }).includes("-seg_max_retry"));
  const dash = build({ url: "https://x/a.mpd", hls: false, caps });
  assert.ok(!dash.includes("-seg_max_retry"));
  assert.equal(dash[dash.indexOf("-i") + 1], "https://x/a.mpd");
});
const idx = (args: string[], flag: string) => args.indexOf(flag);

test("HLS 주소는 세그먼트를 건너뛴 줄을 보려고 warning까지 남긴다. 그 밖은 error", () => {
  const level = (args: string[]) => args[idx(args, "-loglevel") + 1];
  assert.equal(level(build({ url: "https://x/a.m3u8", caps: { segMaxRetry: true } })), "warning");
  assert.equal(level(build({ url: "https://x/a.mpd", hls: false, caps: { segMaxRetry: true } })), "error");
  assert.equal(level(build({ file: "a.opus" })), "error");
  assert.equal(level(build({})), "error");
});

test("주소 분기는 읽기가 6초 멈추면 재연결한다(-rw_timeout, -i 앞). 파일, 파이프 분기에는 없다", () => {
  for (const args of [build({ url: "https://x/a.m3u8", caps: { segMaxRetry: true } }), build({ url: "https://x/a.mpd", hls: false, caps: { segMaxRetry: true } })]) {
    assert.equal(args[idx(args, "-rw_timeout") + 1], "6000000");
    assert.ok(idx(args, "-rw_timeout") < idx(args, "-i"), "입력 옵션이다");
  }
  assert.ok(!build({ file: "a.opus" }).includes("-rw_timeout"));
  assert.ok(!build({}).includes("-rw_timeout"));
});

test("스트리밍: 입력은 pipe:0. 부르지 않은 곳에 URL이 새지 않는다", () => {
  for (const seekMs of [0, 1, 5000, 180000]) {
    const args = build({ seekMs });
    assert.equal(args[idx(args, "-i") + 1], "pipe:0", `seekMs=${seekMs}`);
    for (const a of args) {
      assert.doesNotMatch(String(a), /^https?:\/\//i, `URL이 인자에 들어가면 안 됨: ${a}`);
    }
  }
});

test("스트리밍 + 오프셋: -ss는 -i 뒤(출력측). pipe에서 입력측은 출력이 잘린다", () => {
  const args = build({ seekMs: 30000 });
  assert.ok(idx(args, "-ss") > idx(args, "-i"), `-ss가 -i보다 뒤여야 함: ${args.join(" ")}`);
  assert.equal(args[idx(args, "-ss") + 1], "30.000000");
  // 소수 ms 시작점(직접 링크 인덱스)은 µs까지
  assert.equal(build({ seekMs: 4144.988662 })[idx(build({ seekMs: 4144.988662 }), "-ss") + 1], "4.144989");
});

test("파이프 + 입력 쪽 건너뛰기(직접 링크 mp4): -i 앞에 선택한 샘플 시각(µs 내림), 남은 차이는 -i 뒤", () => {
  const args = build({ inputSeekMs: 86355.0113378, seekMs: 4144.9886622 });
  const at = args.indexOf("-ss");
  assert.ok(at < idx(args, "-i") && args.lastIndexOf("-ss") > idx(args, "-i"), args.join(" "));
  assert.equal(args[at + 1], "86.355011");
  assert.equal(args[args.lastIndexOf("-ss") + 1], "4.144989");
  assert.equal(args.indexOf("-ss", at + 1), args.lastIndexOf("-ss"), "-ss는 둘");
});

test("파이프 + 샘플 수로 다시 매긴 시각(직접 링크 Vorbis): -i 뒤에 asetpts, 그 뒤 -ss. countSamples를 켜지 않으면 필터가 없다", () => {
  const args = build({ seekMs: 4144.9886622, countSamples: true });
  assert.ok(idx(args, "-i") < idx(args, "-af") && idx(args, "-af") < idx(args, "-ss"), args.join(" "));
  assert.equal(args[idx(args, "-af") + 1], "asetpts=N/SR/TB");
  for (const plain of [build({ seekMs: 5000 }), build({ inputSeekMs: 1000, seekMs: 5000 }), build({ file: "/cache/x.opus", seekMs: 5000 })]) assert.equal(idx(plain, "-af"), -1, plain.join(" "));
});

test("파일 + 오프셋: -ss는 -i 앞(입력측). 파일은 seek 가능해 이쪽이 빠르다", () => {
  const args = build({ file: "/cache/track_abc.opus", seekMs: 30000 });
  assert.ok(idx(args, "-ss") < idx(args, "-i"), `-ss가 -i보다 앞이어야 함: ${args.join(" ")}`);
  assert.equal(args[idx(args, "-i") + 1], "/cache/track_abc.opus");
});

test("오프셋 0이면 -ss를 넣지 않는다 (양쪽 모드)", () => {
  assert.equal(idx(build({ seekMs: 0 }), "-ss"), -1);
  assert.equal(idx(build({ file: "/cache/x.opus", seekMs: 0 }), "-ss"), -1);
  assert.equal(idx(build(), "-ss"), -1);
});

test("출력 포맷은 두 모드가 동일하고 pipe:1로 끝난다 (출력 스트림 media/opus-output이 받는 PCM 형식)", () => {
  // 출력 대상까지 여기서 붙인다. spawnFfmpeg는 인자를 그대로 실행하므로,
  // 출력이 파일인 캐시 변환 경로(-y <file>)와 섞이지 않으려면 호출부가 온전한 인자를 가져야 한다.
  const expected = ["-f", "f32le", "-ar", "48000", "-ac", "2", "pipe:1"];
  for (const args of [build({ seekMs: 5000 }), build({ file: "/cache/x.opus", seekMs: 5000 })]) {
    assert.deepEqual(args.slice(-expected.length), expected, args.join(" "));
  }
});

test("-loglevel은 error. 0(무음)이면 SIGSEGV가 단서 없이 묻힌다", () => {
  for (const args of [build(), build({ file: "/cache/x.opus" })]) {
    assert.equal(args[idx(args, "-loglevel") + 1], "error", args.join(" "));
  }
});
