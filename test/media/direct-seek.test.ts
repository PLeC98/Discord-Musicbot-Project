// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/media/seek-start.ts(seekDirect): 직접 링크 파일의 먼 위치를 형식의 인덱스로 선택하고, 그 경로(헤더와 0 + 선택한 위치부터 받기 + ffmpeg -ss)의 오디오가 처음부터 받은 경로과 같다.
// 형식마다 ffmpeg로 만든 테스트 파일을 가짜 Range 서버로 주고, 실제 청크 스트림, lead-stream, ffmpeg로 PCM을 비교한다. 요청 한도와 응답 확인도 본다

import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { Readable } from "node:stream";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { seekDirect, type DirectSeekRequest } from "../../src/media/seek-start.ts";
import type { Layout } from "../../src/rules/seek-index/plan.ts";
import { openChunkedStream, type RangeFetch } from "../../src/media/chunked-stream.ts";
import { withLead } from "../../src/media/lead-stream.ts";
import { moovAtEnd } from "../../src/rules/seek-index/mp4.ts";
import { buildFfmpegArgs } from "../../src/media/ffmpeg/args.ts";
import { spawnFfmpeg } from "../../src/media/ffmpeg/process.ts";
import { asText } from "../../src/infra/log/log-text.ts";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "musicbot-direct-seek-"));
after(() => fs.rmSync(DIR, { recursive: true, force: true }));

function ffmpeg(args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnFfmpeg(["-hide_banner", "-loglevel", "error", ...args], "probe", { killOnStdoutClose: false });
    } catch {
      return resolve(false);
    }
    child.stdout.resume();
    child.on("error", () => resolve(false));
    child.on("exit", (code) => resolve(code === 0));
  });
}

// 주파수가 바뀌는 소리(어긋나면 소리가 달라진다), 2분
const VIDEO = ["-f", "lavfi", "-i", "testsrc=s=160x120:r=10:d=120"];
const tone = (rate: number) => ["-f", "lavfi", "-i", `aevalsrc=0.4*sin(2*PI*(200+3*t)*t)|0.3*sin(2*PI*(300+2*t)*t):s=${rate}:d=120`];
const MAKE: Record<string, string[]> = {
  "a.wav": [...tone(44100), "-c:a", "pcm_s16le"],
  "a.flac": [...tone(44100), "-c:a", "flac"],
  "opus.ogg": [...tone(48000), "-c:a", "libopus", "-b:a", "96k", "-f", "ogg"],
  "vorbis.ogg": [...tone(44100), "-c:a", "libvorbis", "-q:a", "4", "-f", "ogg"],
  // 짧은 소리가 되풀이돼 Vorbis가 짧은 블록과 긴 블록을 섞어 쓴다(패킷 길이가 페이지마다 다르다)
  "blocks.ogg": ["-f", "lavfi", "-i", "anoisesrc=c=pink:d=120:r=44100:a=0.5,volume='if(lt(mod(t,0.37),0.02),1,0.03)':eval=frame", "-ac", "2", "-c:a", "libvorbis", "-q:a", "5", "-f", "ogg"],
  "front.m4a": [...tone(44100), "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"],
  "back.m4a": [...tone(44100), "-c:a", "aac", "-b:a", "128k"],
  "alac.m4a": [...tone(44100), "-c:a", "alac"],
  "cbr.mp3": [...tone(44100), "-c:a", "libmp3lame", "-b:a", "128k"],
  "lsf.mp3": [...tone(22050), "-ac", "1", "-c:a", "libmp3lame", "-b:a", "32k"],
  "vbr.mp3": [...tone(44100), "-c:a", "libmp3lame", "-q:a", "2"],
  "a.webm": [...tone(48000), "-c:a", "libopus", "-b:a", "64k", "-f", "webm", "-cues_to_front", "1", "-cluster_time_limit", "2000"],
  // 영상이 든 mp4(디스코드 첨부 영상처럼). 키프레임 10초
  "video-front.mp4": [...tone(44100), ...VIDEO, "-map", "1:v", "-map", "0:a", "-c:v", "mpeg4", "-g", "100", "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart"],
  "video-back.mp4": [...tone(44100), ...VIDEO, "-map", "1:v", "-map", "0:a", "-c:v", "mpeg4", "-g", "100", "-c:a", "aac", "-b:a", "128k", "-shortest"],
  // 오디오 트랙 둘(모노, 스테레오)
  "two-audio.m4a": [...tone(44100), "-map", "0:a", "-map", "0:a", "-ac:a:0", "1", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart"],
};
const files: Record<string, Buffer | null> = {};
before(async () => {
  for (const [name, args] of Object.entries(MAKE)) files[name] = (await ffmpeg([...args, "-y", path.join(DIR, name)])) ? fs.readFileSync(path.join(DIR, name)) : null;
});

/** 파일 바이트를 Range로 주는 가짜(검증값이 같을 때만 구간, 다르면 200으로 전체). status를 주면 그 상태 */
function fileFetch(file: Buffer, { status = 206, etag = '"v1"' } = {}) {
  const asked: Array<{ range: string; ifRange?: string }> = [];
  const fetchImpl: RangeFetch = async (_url, { headers }) => {
    asked.push({ range: headers.Range, ifRange: headers["If-Range"] });
    const [, from, to] = /bytes=(\d+)-(\d*)/.exec(headers.Range) ?? [];
    const start = Number(from);
    const end = to ? Math.min(Number(to), file.length - 1) : file.length - 1;
    const whole = status === 200 || (headers["If-Range"] !== undefined && headers["If-Range"] !== etag);
    const body = whole ? file : file.subarray(start, end + 1);
    let sent = false;
    return {
      status: whole ? 200 : status,
      headers: { get: (k: string) => (k.toLowerCase() === "content-range" && !whole ? `bytes ${start}-${end}/${file.length}` : null) },
      body: { getReader: () => ({ read: async () => (sent ? { done: true as const } : ((sent = true), { done: false as const, value: new Uint8Array(body) })) }) },
    };
  };
  return { fetchImpl, asked };
}

const HEAD = 64 * 1024;
type ClockArgs = { inputSeekMs?: number; countSamples?: boolean };
/** 재생(media/playback-input)처럼 계획의 clock을 ffmpeg 인자로 바꾼다 */
const clockArgs = (layout: Layout): ClockArgs => ({ inputSeekMs: layout.clock === "source" ? layout.startedAtMs : 0, countSamples: layout.clock === "samples" });
const request = (file: Buffer, fetchImpl: RangeFetch, over: Partial<DirectSeekRequest> = {}): DirectSeekRequest => ({ url: "https://files.test/a", head: file.subarray(0, HEAD), totalBytes: file.length, startMs: 90_500, chunkBytes: 16 * 1024, ifRange: '"v1"', fetchImpl, ...over });

/**
 * 스트림을 ffmpeg에 넣어 PCM 2초(48 kHz 스테레오 f32)를 돌려준다. 입력 쪽은 재생과 같은 인자다.
 * 남은 차이는 재생처럼 출력 쪽 -ss가 아니라 리샘플 앞에서 자른다(atrim). 출력 쪽 -ss도 샘플 하나 안으로 맞지만 리샘플 위상이 달라 파형이 조금 다르고,
 * 사인 스윕은 짧은 구간에서 거의 주기적이라 상관계수가 이웃 주기(수 ms)에서 가장 커질 수 있다. 이 테스트는 선택한 바이트와 시작 시각이 정확한지를 본다
 */
function pcmOf(stream: Readable | string, seekMs: number, clock: ClockArgs = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const args = buildFfmpegArgs(clock);
    // 기준은 파일 경로로 연다(moov가 뒤에 있는 mp4는 파이프로 읽히지 않는다)
    if (typeof stream === "string") {
      for (const flag of ["-protocol_whitelist", "-format_whitelist"]) args.splice(args.indexOf(flag), 2);
      args[args.indexOf("pipe:0")] = stream;
    }
    // 재생 인자에 필터가 있으면(시각을 샘플 수로 다시 매김) 그 필터 뒤에서 자른다
    const af = args.indexOf("-af");
    const before = af >= 0 ? `${args.splice(af, 2)[1]},` : "";
    args.splice(args.indexOf("-f", args.indexOf("-i") + 2), 0, "-af", `${before}atrim=start=${(seekMs / 1000).toFixed(6)},asetpts=PTS-STARTPTS`);
    const child = spawnFfmpeg(args, "probe", { killOnStdoutClose: false });
    const chunks: Buffer[] = [];
    let got = 0;
    const want = 48000 * 8 * 2;
    child.stdout.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      got += chunk.length;
      if (got >= want) child.kill("SIGKILL");
    });
    child.stdin.on("error", () => {});
    if (typeof stream !== "string") stream.on("error", () => {});
    child.on("error", reject);
    child.on("exit", () => {
      if (typeof stream !== "string") stream.destroy();
      resolve(Buffer.concat(chunks).subarray(0, want));
    });
    if (typeof stream === "string") child.stdin.end();
    else stream.pipe(child.stdin);
  });
}

/** 왼쪽 채널로 b를 a에 대어 ±5ms 안의 가장 잘 맞는 어긋남(ms)과 상관계수 */
function bestLag(a: Buffer, b: Buffer) {
  const at = (buf: Buffer, i: number) => buf.readFloatLE(i * 8);
  let best = { lagMs: 0, corr: -1 };
  for (let lag = -240; lag <= 240; lag++) {
    let xy = 0;
    let xx = 0;
    let yy = 0;
    for (let i = 4800; i < 4800 + 24000; i += 3) {
      const x = at(a, i);
      const y = at(b, i + lag);
      xy += x * y;
      xx += x * x;
      yy += y * y;
    }
    const corr = xy / Math.sqrt(xx * yy || 1);
    if (corr > best.corr) best = { lagMs: lag / 48, corr };
  }
  return best;
}

const SOUND: Array<[string, string]> = [
  ["a.wav", "wav"],
  ["a.flac", "flac"],
  ["opus.ogg", "ogg"],
  ["vorbis.ogg", "ogg"],
  ["blocks.ogg", "ogg"],
  ["front.m4a", "mp4"],
  ["back.m4a", "mp4"],
  ["alac.m4a", "mp4"],
  ["cbr.mp3", "mp3"],
  ["lsf.mp3", "mp3"],
  ["a.webm", "webm"],
  ["video-front.mp4", "mp4"],
  ["video-back.mp4", "mp4"],
];

for (const [name, format] of SOUND) {
  test(`${name}: 인덱스 경로(헤더와 0, 선택한 위치부터, 시작 시각)의 오디오가 처음부터 받은 경로와 샘플까지 같다`, async (t) => {
    const file = files[name];
    if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
    for (const startMs of [30_250, 90_500]) {
      const { fetchImpl, asked } = fileFetch(file);
      const answer = await seekDirect(request(file, fetchImpl, { startMs }));
      assert.ok(answer.ok, JSON.stringify(answer.ok ? null : { ...answer, why: asText(answer.why) }));
      const { layout } = answer;
      assert.equal(layout.format, format);
      assert.ok(layout.startedAtMs <= startMs - 1000 && layout.startedAtMs > startMs - 12_000, `${name} 시작 ${layout.startedAtMs}`);
      assert.ok(Math.abs(layout.durationMs - 120_000) < 200, `${name} 길이 ${layout.durationMs}`);
      assert.ok(
        asked.every((a) => a.ifRange === '"v1"'),
        "모든 요청에 If-Range",
      );
      assert.ok(asked.length <= 6, `${name} 요청 ${asked.length}`);
      const base = { url: "https://files.test/a", totalBytes: file.length, chunkSize: 64 * 1024, fetchImpl: fileFetch(file).fetchImpl };
      const opened = await openChunkedStream({ ...base, startByte: layout.startByte, endByte: layout.endByte, expectStart: layout.expectStart });
      const indexed = await pcmOf(withLead(opened, layout.head, layout.zeros), startMs - layout.startedAtMs, clockArgs(layout));
      const whole = await pcmOf(path.join(DIR, name), startMs);
      const { lagMs, corr } = bestLag(whole, indexed);
      // webm은 클러스터 시각이 ms 단위라 1ms까지(유튜브 경로와 같다)
      const tolerance = format === "webm" ? 1.05 : 0.05;
      assert.ok(Math.abs(lagMs) <= tolerance && corr > 0.9999, `${name} ${startMs}ms: 어긋남 ${lagMs}ms, 상관계수 ${corr.toFixed(5)}`);
    }
  });
}

test("mp3 VBR(Xing)은 이 경로로 열지 않는다(TOC는 추정값뿐)", async (t) => {
  const file = files["vbr.mp3"];
  if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  const answer = await seekDirect(request(file, fileFetch(file).fetchImpl));
  assert.ok(!answer.ok && /VBR/.test(asText(answer.why)), JSON.stringify(answer));
});

test("가까운 위치는 요청하지 않는다(첫 두 청크 안)", async (t) => {
  const file = files["a.flac"];
  if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  const { fetchImpl, asked } = fileFetch(file);
  const answer = await seekDirect(request(file, fetchImpl, { startMs: 1500, chunkBytes: 4 * 1024 * 1024 }));
  assert.ok(!answer.ok && answer.near === true, JSON.stringify(answer));
  assert.equal(asked.length, 0);
});

test("Range를 따르지 않거나(200), 파일이 바뀌었거나(If-Range가 맞지 않아 200), 받지 못하면 실패(failed)", async (t) => {
  const file = files["opus.ogg"];
  if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  for (const fetchImpl of [fileFetch(file, { status: 200 }).fetchImpl, fileFetch(file, { etag: '"v2"' }).fetchImpl]) {
    const answer = await seekDirect(request(file, fetchImpl));
    assert.ok(!answer.ok && answer.failed === true && /Range 응답/.test(asText(answer.why)), JSON.stringify(answer));
  }
  const down: RangeFetch = async () => {
    throw new Error("ECONNRESET");
  };
  const answer = await seekDirect(request(file, down));
  assert.ok(!answer.ok && answer.failed === true && /ECONNRESET/.test(asText(answer.why)));
});

test("한도: 요청이 끝나지 않으면 시간 초과(slow)", async (t) => {
  const file = files["opus.ogg"];
  if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  const hang: RangeFetch = (_url, { signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  const answer = await seekDirect(request(file, hang), { timeoutMs: 50 });
  assert.ok(!answer.ok && answer.slow === true, JSON.stringify(answer));
});

test("오디오 트랙이 둘인 mp4는 열지 않는다(ffmpeg가 고르는 트랙이 테이블의 트랙과 다를 수 있다)", async (t) => {
  const file = files["two-audio.m4a"];
  if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  const answer = await seekDirect(request(file, fileFetch(file).fetchImpl));
  assert.ok(!answer.ok && /오디오 트랙이 둘 이상/.test(asText(answer.why)), JSON.stringify(answer));
});

/** 재생과 같은 인자로 끝까지 푼다. 종료 코드, 풀린 바이트 수, stderr */
function decodeAll(input: Readable | string, seekMs: number, clock: ClockArgs = {}): Promise<{ code: number | null; bytes: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const args = buildFfmpegArgs({ seekMs, ...clock });
    if (typeof input === "string") {
      for (const flag of ["-protocol_whitelist", "-format_whitelist"]) args.splice(args.indexOf(flag), 2);
      args[args.indexOf("pipe:0")] = input;
    }
    const child = spawnFfmpeg(args, "probe", { killOnStdoutClose: false });
    let bytes = 0;
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (bytes += chunk.length));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk));
    child.stdin.on("error", () => {});
    child.on("error", reject);
    child.on("exit", (code) => resolve({ code, bytes, stderr }));
    if (typeof input === "string") child.stdin.end();
    else input.pipe(child.stdin);
  });
}

/** stderr에서 "[이름 @ 주소]"의 주소를 뗀 줄 목록(주소는 실행마다 다르다) */
const errorLines = (stderr: string) =>
  stderr
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => line.replace(/ @ (?:0x)?[0-9a-f]+\]/i, "]"));

test("재생과 같은 ffmpeg 인자로 끝까지 풀어도 종료 코드 0, 원본에 없는 오류 없음, 길이도 같다", async (t) => {
  for (const [name] of SOUND) {
    const file = files[name];
    if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
    const startMs = 90_500;
    const answer = await seekDirect(request(file, fileFetch(file).fetchImpl, { startMs }));
    assert.ok(answer.ok, name);
    const { layout } = answer;
    const opened = await openChunkedStream({ url: "https://files.test/a", totalBytes: file.length, chunkSize: 64 * 1024, fetchImpl: fileFetch(file).fetchImpl, startByte: layout.startByte, endByte: layout.endByte, expectStart: layout.expectStart });
    const indexed = await decodeAll(withLead(opened, layout.head, layout.zeros), startMs - layout.startedAtMs, clockArgs(layout));
    const whole = await decodeAll(path.join(DIR, name), startMs);
    assert.equal(indexed.code, 0, `${name}: ${indexed.stderr}`);
    // 영상이 든 mp4는 앞선 영상 키프레임부터 읽어 0으로 채운 오디오 패킷의 디코딩 오류를 남긴다(종료 코드는 0).
    // 디코더가 원본에도 내는 줄은 이 경로 탓이 아니므로 처음부터 받은 것과 같은 줄만 허용한다(ffmpeg 8.0은 webm opus 끝에서 패킷 헤더 오류를 한 줄 내지만 디코딩된 소리는 같다)
    if (!name.startsWith("video-")) assert.deepEqual(errorLines(indexed.stderr), errorLines(whole.stderr), name);
    // 48 kHz 스테레오 f32(8바이트). mp3는 끝 인코더 패딩을 버리지 않아 조금 길다. webm은 클러스터 시각이 ms 단위라 1ms(48샘플)까지
    const diff = (indexed.bytes - whole.bytes) / 8;
    const ok = name.endsWith(".mp3") ? diff >= 0 && diff < 48 * 30 : Math.abs(diff) <= (name.endsWith(".webm") ? 48 : 2);
    assert.ok(ok, `${name}: 샘플 차이 ${diff}`);
  }
});

test("moov가 뒤에 있는 mp4를 처음부터: moov를 앞으로 옮긴 스트림이 파일과 샘플까지 같고 끝까지 디코딩된다(파이프로 원본을 넣으면 소리가 없다)", async (t) => {
  for (const name of ["back.m4a", "alac.m4a", "video-back.mp4"]) {
    const file = files[name];
    if (!file) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
    assert.ok(moovAtEnd(file.subarray(0, HEAD), file.length), `${name}: moov가 뒤`);
    assert.equal(moovAtEnd(files["front.m4a"]!.subarray(0, HEAD), files["front.m4a"]!.length), null, "moov가 앞이면 null");
    const { fetchImpl, asked } = fileFetch(file);
    const answer = await seekDirect(request(file, fetchImpl, { startMs: 0, fromStart: true }));
    assert.ok(answer.ok, JSON.stringify(answer.ok ? null : { ...answer, why: asText(answer.why) }));
    const { layout } = answer;
    assert.equal(layout.startedAtMs, 0);
    assert.ok(asked.length <= 3, `${name}: 요청 ${asked.length}`);
    const relocated = () => openChunkedStream({ url: "https://files.test/a", totalBytes: file.length, chunkSize: 64 * 1024, fetchImpl: fileFetch(file).fetchImpl, startByte: layout.startByte, endByte: layout.endByte }).then((s) => withLead(s, layout.head, 0));
    for (const startMs of [0, 61_234]) {
      const { lagMs, corr } = bestLag(await pcmOf(path.join(DIR, name), startMs + 100), await pcmOf(await relocated(), startMs + 100));
      assert.ok(Math.abs(lagMs) <= 0.05 && corr > 0.9999, `${name} ${startMs}ms: 어긋남 ${lagMs}ms, 상관계수 ${corr.toFixed(5)}`);
    }
    const all = await decodeAll(await relocated(), 0);
    const whole = await decodeAll(path.join(DIR, name), 0);
    assert.equal(all.code, 0, all.stderr);
    assert.ok(Math.abs(all.bytes - whole.bytes) <= 16, `${name}: ${all.bytes} / ${whole.bytes}`);
    const raw = await decodeAll(Readable.from([file], { objectMode: false }), 0);
    assert.ok(raw.bytes === 0, `${name}: 원본을 파이프로 넣으면 소리가 없다(${raw.bytes}B)`);
  }
});
