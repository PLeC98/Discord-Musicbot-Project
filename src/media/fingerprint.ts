// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 캐시 파일 앞부분의 소리 지문(Chromaprint). 만드는 동안 그 파일을 지우지 않게 막고, 낮은 우선순위로 돈다. 지문은 저장하지 않는다.
// CPU 선호도는 설정하지 않는다: 1초도 안 걸려서 Windows에서 이를 설정하는 PowerShell이 붙기 전에 끝난다

import fs from "node:fs";
import * as audioCache from "../store/audio-cache.ts";
import { CACHE_FORMATS, inputFilter } from "./ffmpeg/input-filter.ts";
import { PROGRESS_ARGS, runFfmpeg } from "./ffmpeg/job.ts";
import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";

/** 지문을 만드는 앞부분(초). AcoustID가 권하는 길이 */
const SECONDS = 120;
/** 진행이 이만큼 멈추면 끊는다(ms) */
const STALL_MS = 30_000;

/** empty: ffmpeg는 끝났는데 지문이 비었다(그 소리의 문제), env: ffmpeg가 실패했거나 멈췄다(환경의 문제) */
type Fingerprint = { kind: "ok"; fingerprint: string; durationSec: number } | { kind: "downloading" } | { kind: "no-audio" } | { kind: "empty" } | { kind: "env"; why: LogText };

type Run = typeof runFfmpeg;

/** run: 테스트의 ffmpeg */
async function fingerprintOf(audioKey: string, run: Run = runFfmpeg): Promise<Fingerprint> {
  const row = audioCache.lookupByAudioKey(audioKey);
  if (row?.status === "downloading") return { kind: "downloading" };
  if (row?.status !== "cached") return { kind: "no-audio" };
  const file = row.file_path ?? audioCache.getFilePath(audioKey);
  if (!fs.existsSync(file)) return { kind: "no-audio" };
  // AcoustID는 소리 전체의 길이로 맞춰 보므로 모르면 조회하지 않는다
  if (!row.duration_sec) return { kind: "empty" };
  const release = audioCache.holdForFingerprint(audioKey);
  try {
    const result = await run([...PROGRESS_ARGS, ...inputFilter(CACHE_FORMATS, "file"), "-t", String(SECONDS), "-i", file, "-f", "chromaprint", "-fp_format", "base64", "-"], { stallMs: STALL_MS, label: "fingerprint", job: "fingerprint", lowPriority: true });
    if (result.timedOut) return { kind: "env", why: L.ffmpeg.jobStalled({ seconds: STALL_MS / 1000 }) };
    if (result.code !== 0) return { kind: "env", why: L.ffmpeg.measureExited({ code: result.code }) };
    const fingerprint = result.stdout.trim();
    return fingerprint ? { kind: "ok", fingerprint, durationSec: row.duration_sec } : { kind: "empty" };
  } finally {
    release();
  }
}

export { fingerprintOf };
export type { Fingerprint, Run };
