// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/media/fingerprint.ts: 결과를 판별하고, 만드는 동안 그 파일을 지우지 않게 막는다. ffmpeg는 가짜
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("fingerprint-");
after(() => store.close());
const audioCache = await import("../../src/store/audio-cache.ts");
const { fingerprintOf } = await import("../../src/media/fingerprint.ts");
type Run = import("../../src/media/fingerprint.ts").Run;

const result = (over: Partial<Awaited<ReturnType<Run>>> = {}) => ({ code: 0, signal: null, stdout: "", output: Buffer.alloc(0), stderr: "", aborted: false, timedOut: false, ...over });
const never: Run = () => Promise.reject(new Error("ffmpeg를 실행하지 않아야 한다"));

function cached(key: string) {
  const file = audioCache.getFilePath(key);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "opus");
  audioCache.recordDownloadStart(key, { title: key, duration: 180 });
  audioCache.recordDownloadComplete(key, file, 4, { title: key }, { durationSec: 180 });
  return file;
}

test("캐시 파일로 지문과 소리 전체 길이를 낸다. 만드는 동안 그 파일은 지워지지 않는다", async () => {
  const file = cached("yt:fp-ok");
  let removal: unknown = null;
  const run: Run = async (args) => {
    assert.ok(args.includes(file));
    removal = await audioCache.removeCached("yt:fp-ok");
    return result({ stdout: "AQADfp\n" });
  };
  assert.deepEqual(await fingerprintOf("yt:fp-ok", run), { kind: "ok", fingerprint: "AQADfp", durationSec: 180 });
  assert.deepEqual(removal, { ok: false, code: "in-use", where: "fingerprinting" });
  assert.ok(fs.existsSync(file));
});

test("다운로드 중, 캐시 행이 없거나 파일이 없으면 ffmpeg를 실행하지 않는다", async () => {
  audioCache.recordDownloadStart("yt:fp-loading", { title: "t", duration: 180 });
  assert.deepEqual(await fingerprintOf("yt:fp-loading", never), { kind: "downloading" });
  assert.deepEqual(await fingerprintOf("yt:fp-none", never), { kind: "no-audio" });
  fs.rmSync(cached("yt:fp-gone"));
  assert.deepEqual(await fingerprintOf("yt:fp-gone", never), { kind: "no-audio" });
});

test("ffmpeg가 실패하거나 멈추면 환경 문제, 끝났는데 지문이 비면 그 소리의 문제", async () => {
  cached("yt:fp-bad");
  assert.equal((await fingerprintOf("yt:fp-bad", async () => result({ code: 1 }))).kind, "env");
  assert.equal((await fingerprintOf("yt:fp-bad", async () => result({ code: null, timedOut: true }))).kind, "env");
  assert.deepEqual(await fingerprintOf("yt:fp-bad", async () => result({ stdout: "\n" })), { kind: "empty" });
});
