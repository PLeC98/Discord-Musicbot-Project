// 캐시 파일의 소리 지문(Chromaprint). 청취 기록의 AcoustID 조회가 묻기 바로 앞에 부른다(usecases/track-lookup, 한 번에 하나).
// 캐시 파일의 앞 120초를 봇의 ffmpeg(chromaprint muxer)로 읽는다. 만드는 동안 그 파일을 지우지 않게 막고, 봇에게 양보하는 낮은 우선순위로 인코딩용 코어에서 돈다.
// 지문은 저장하지 않는다

import fs from "node:fs";
import * as audioCache from "../store/audio-cache.ts";
import { CACHE_FORMATS, inputFilter } from "./ffmpeg/input-filter.ts";
import { PROGRESS_ARGS, runFfmpeg } from "./ffmpeg/job.ts";
import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";

/** 지문을 만드는 소리의 앞부분(초). AcoustID가 권하는 길이 */
const SECONDS = 120;
/** 진행이 이만큼 멈추면 끊는다(ms) */
const STALL_MS = 30_000;

/**
 * 지문 만들기의 결과. ok: 지문(base64)과 소리 전체의 길이(초), downloading: 아직 내려받는 중, no-audio: 캐시 파일이 없다(라이브, 너무 긴 곡, 지워짐),
 * empty: ffmpeg는 끝났는데 지문이 비었다(그 소리의 문제), env: ffmpeg가 실패했거나 멈췄다(환경의 문제)
 */
type Fingerprint = { kind: "ok"; fingerprint: string; durationSec: number } | { kind: "downloading" } | { kind: "no-audio" } | { kind: "empty" } | { kind: "env"; why: LogText };

type Run = typeof runFfmpeg;

/** 그 오디오 키의 캐시 파일로 지문을 만든다. run: ffmpeg를 부르는 곳(테스트가 바꿔 끼운다) */
async function fingerprintOf(audioKey: string, run: Run = runFfmpeg): Promise<Fingerprint> {
  const row = audioCache.lookupByAudioKey(audioKey);
  if (row?.status === "downloading") return { kind: "downloading" };
  if (row?.status !== "cached") return { kind: "no-audio" };
  const file = row.file_path ?? audioCache.getFilePath(audioKey);
  if (!fs.existsSync(file)) return { kind: "no-audio" };
  // AcoustID는 소리 전체의 길이로 맞춰 보므로 모르면 묻지 않는다
  if (!row.duration_sec) return { kind: "empty" };
  const release = audioCache.holdForFingerprint(audioKey);
  try {
    const result = await run([...PROGRESS_ARGS, ...inputFilter(CACHE_FORMATS, "file"), "-t", String(SECONDS), "-i", file, "-f", "chromaprint", "-fp_format", "base64", "-"], { stallMs: STALL_MS, label: "fingerprint", job: "fingerprint", bindCores: true, lowPriority: true });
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
