// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/media/convert.ts: 캐시 변환을 작업 실행기로 돌린다. 진행이 오는 동안은 오래 걸려도 두고, 실패는 표준 오류의 끝을 담아 예외를 던진다

import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";

import * as audioConvert from "../../src/media/convert.ts";
import { ffmpegPath } from "../../src/media/ffmpeg/path.ts";
import * as registry from "../../src/infra/process-registry.ts";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "musicbot-convert-run-"));
after(() => fs.rmSync(DIR, { recursive: true, force: true }));
afterEach(() => audioConvert.useConvertStall(null));
const at = (name: string) => path.join(DIR, name);

// 30분짜리 flac(인코딩으로 간다). 인코딩에 10초 남짓 걸린다
function longFlac(): boolean {
  const made = spawnSync(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1800", "-ac", "2", "-ar", "48000", "-y", at("long.flac")], { windowsHide: true });
  return made.status === 0;
}

test("진행이 오는 동안은 멈춤 한도보다 오래 걸려도 끊지 않는다", { timeout: 120_000 }, async (t) => {
  if (!longFlac()) return t.skip("ffmpeg로 픽스처를 만들 수 없음");
  // 한도는 부하가 걸려 ffmpeg가 뜨고 첫 progress 줄을 내기까지 몇 초 걸려도 넘지 않게 잡는다
  audioConvert.useConvertStall(5000);
  const started = Date.now();
  const made = await audioConvert.toCacheOpus(at("long.flac"), at("long.opus"));
  const took = Date.now() - started;
  assert.equal(made.action, "transcode");
  assert.ok(fs.statSync(at("long.opus")).size > 0);
  if (took < 7500) t.diagnostic(`굽기가 ${took}ms로 한도(5000ms)를 넉넉히 넘지 않아 이 기기에서는 약한 확인이다`);
});

test("실패하면 표준 오류의 끝을 담아 stream-failed 예외를 던진다. 자식은 레지스트리에 남지 않는다", async () => {
  fs.writeFileSync(at("junk.raw"), Buffer.alloc(4096, 7));
  const before = registry.size();
  const error = await audioConvert.toCacheOpus(at("junk.raw"), at("junk.opus")).then(
    () => null,
    (e: Error & { code?: string }) => e,
  );
  assert.equal(error?.code, "stream-failed");
  assert.match(String(error?.message), /FFmpeg 종료 \(code=\d+, signal=없음\): \S/);
  assert.equal(registry.size(), before);
});
