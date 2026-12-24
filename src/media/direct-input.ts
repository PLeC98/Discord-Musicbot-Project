// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 직접 링크를 재생, 다운로드 입력으로 연다(sources/direct의 open). 파일은 그 본문, HLS는 세그먼트 스트림(media/fragment-stream).
//   live       끝이 없다(인터넷 라디오, 라이브 HLS). 캐시하지 않는다
//   bounded    끝이 있고 크기, 길이를 안다(크기를 알린 파일, VOD HLS). 재생과 동시에 다운로드해도 된다
//   resumable  끊기면 받은 자리부터 이을 수 있는 파일(크기를 알리고 음원 상한 안). 재생이 청크 스트림으로 연다(media/chunked-stream)
// HLS의 큰 세그먼트(sources/hls가 모으지 않고 넘긴 것)는 여기서 스트림으로 바꾼다: 크기를 알면 청크 스트림(media/chunked-stream)으로,
// 모르면 이어 받는 스트림(media/resuming-body)으로 끊긴 위치부터 잇는다. AES-128은 스트리밍하며 복호화한다(이어받는 것은 암호문이라 끊김과 상관없다)

import crypto from "crypto";
import { Transform, pipeline, type Readable } from "stream";
import config from "../config/index.ts";
import * as SafeUrl from "../infra/safe-url.ts";
import * as directSource from "../sources/direct.ts";
import { OPEN_ACCEPT } from "../sources/direct-open.ts";
import type { Hls, HlsFragments, HlsPart, HlsPour } from "../sources/hls.ts";
import { codedError, messageOf } from "../rules/error-kind.ts";
import { streamFragments, type FragmentSource } from "./fragment-stream.ts";
import { createChunkedStream, readerOf, type RangeFetch } from "./chunked-stream.ts";
import { createResumingBody, type Resumed } from "./resuming-body.ts";
import { segmentStart } from "../rules/hls-segment-start.ts";
import type { StreamTitle } from "../rules/stream-title.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
import { logTextError, type LogText } from "../infra/log/log-text.ts";
const log = logger.child({ category: "link" });

/** 이어받을 정보: 파일의 최종 주소(리다이렉트, 재생 목록을 따라간 뒤), 전체 크기, 처음 응답의 검증값(If-Range), 가드를 거치는 Range 요청 */
type Resumable = { url: string; totalBytes: number; validator: string | null; fetch: RangeFetch };
type DirectInput = Readable & {
  headers?: Record<string, unknown>;
  live: boolean;
  bounded: boolean;
  /** 끝이 없는 방송(인터넷 라디오)이다. 응답 본문이 끝나면 연결이 끊긴 것으로 본다 */
  endless?: boolean;
  resumable?: Resumable;
  /** 내보내기 시작하는 곡 안의 위치(ms). HLS VOD는 그 위치를 포함한 세그먼트부터 */
  startedAtMs?: number;
  describe?(): LogText;
  /** 라이브 HLS 목록의 맨 끝 세그먼트(sources/hls) */
  newestPart?(): string | null;
};
/**
 * startMs: 곡 안의 시작 위치(HLS VOD만 세그먼트 단위로 맞춘다. 나머지는 ffmpeg의 -ss)
 * liveOnly: 라이브로 추가된 곡이다. HLS의 목록이 끝났으면 틀지 않고 live-ended(다시보기를 처음부터 틀지 않는다)
 * reopen: 끊긴 라이브를 다시 연다. after는 끊기기 전 재생의 목록에 있던 맨 끝 세그먼트. HLS 목록이 그대로면 송출이 멎은 것이라 열지 않는다(열면 들려준 끝부분을 되풀이한다)
 * onResumed: HLS 세그먼트가 끊겼다 이어 받기 시작했을 때(파일은 여는 쪽의 청크 스트림이 알린다)
 * onTitle: 인터넷 라디오가 보낸 곡 제목(sources/radio-titles)
 */
type InputOptions = { startMs?: number; liveOnly?: boolean; reopen?: { after: string | null } | null; bodyIdleMs?: number; onResumed?: (info: Resumed) => void; onTitle?: (title: StreamTitle) => void };
type Open = (url: string, net?: undefined, opts?: { bodyIdleMs?: number; reopening?: boolean; onTitle?: (title: StreamTitle) => void }) => Promise<directSource.DirectOpen>;
type GuardedGet = (url: string, deps: undefined, opts: { accept: SafeUrl.Accept; from?: number; to?: number; ifRange?: string; signal?: AbortSignal }) => Promise<Readable & { headers?: Record<string, unknown>; status?: number }>;

/** 처음 응답의 검증값. 강한 ETag(W/ 가 아닌 것), 없으면 Last-Modified */
function validatorOf(headers: Record<string, unknown> = {}): string | null {
  const etag = headers.etag;
  if (typeof etag === "string" && etag && !etag.startsWith("W/")) return etag;
  const modified = headers["last-modified"];
  return typeof modified === "string" && modified ? modified : null;
}

/**
 * 청크 스트림의 Range 요청을 SafeUrl로(홉마다 가드, DNS 재조회). 판정은 첫 응답이 했으니 형식은 보지 않는다.
 * 2xx가 아니면 그 상태의 응답으로 반환한다(청크 스트림이 4xx는 중단, 5xx는 재시도). 가드가 막으면 재시도하지 않는다
 */
function guardedRanges(get: GuardedGet = SafeUrl.getStream): RangeFetch {
  return async (url, { headers, signal }) => {
    const [, from, to] = /bytes=(\d+)-(\d*)/.exec(headers.Range ?? "") ?? [];
    let body;
    try {
      body = await get(url, undefined, { accept: OPEN_ACCEPT, from: Number(from), to: to ? Number(to) : undefined, ifRange: headers["If-Range"], signal });
    } catch (error) {
      if (error instanceof SafeUrl.SsrfError) throw Object.assign(error, { permanent: true });
      const status = (error as { status?: unknown } | null)?.status;
      if (typeof status === "number") return { status, headers: {}, body: null };
      throw error;
    }
    const opened = body;
    const stop = () => opened.destroy(signal.reason instanceof Error ? signal.reason : undefined);
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    const responseHeaders = opened.headers ?? {};
    return {
      status: opened.status ?? 200,
      headers: { get: (name: string) => (typeof responseHeaders[name.toLowerCase()] === "string" ? String(responseHeaders[name.toLowerCase()]) : null) },
      body: { getReader: () => readerOf(opened) },
    };
  };
}

async function openDirectInput(url: string, options: InputOptions = {}, open: Open = directSource.open): Promise<DirectInput> {
  const { bodyIdleMs, onTitle, reopen } = options;
  const opened = await open(url, undefined, { bodyIdleMs, reopening: Boolean(reopen), onTitle });
  if (opened.kind === "hls") return hlsInput(url, opened.hls, options);
  const { body, radio, length } = opened;
  const bounded = !radio && length !== null;
  // 상한을 넘는 파일은 잇지 않는다(첫 응답이 상한에서 끊는다)
  const resumable = bounded && length <= OPEN_ACCEPT.maxBytes ? { url: body.url ?? url, totalBytes: length, validator: validatorOf(body.headers), fetch: guardedRanges() } : undefined;
  return Object.assign(body, { live: radio, bounded, endless: radio, ...(resumable ? { resumable } : {}) });
}

function hlsInput(url: string, hls: Hls, { startMs = 0, liveOnly = false, reopen, onResumed }: InputOptions): DirectInput {
  if (liveOnly && !hls.live) throw codedError("live-ended", L.link.liveHlsPlaylistEnded({ url }));
  const fragments = hls.fragments(startMs);
  if (hls.live && reopen?.after && fragments.newest() === reopen.after) throw codedError("direct-unavailable", L.link.liveHlsPlaylistStale({ url }));
  const stream = streamFragments(pouringSource(fragments, onResumed), { stallMs: hls.idleMs });
  return Object.assign(stream, { live: hls.live, bounded: !hls.live, ...(hls.live ? { newestPart: () => fragments.newest() } : {}) });
}

const ignore = () => {
  /* 파이프라인의 끝(세그먼트 스트림)이 오류를 받는다 */
};
const permanent = (message: LogText) => Object.assign(logTextError(message), { permanent: true });

/** HLS의 세그먼트 출처를 세그먼트 스트림의 출처로 바꾼다. 모은 세그먼트는 그대로 두고, 넘긴 세그먼트는 스트림으로 바꾼다 */
function pouringSource(fragments: HlsFragments, onResumed?: (info: Resumed) => void): FragmentSource<HlsPart> {
  return {
    next: () => fragments.next(),
    fetch: async (part, signal, progress) => {
      const got = await fragments.fetch(part, signal, progress);
      return Buffer.isBuffer(got) ? got : pourOf(got, signal, progress, onResumed);
    },
    startedAtMs: fragments.startedAtMs,
    describe: (sent) => fragments.describe(sent),
    close: () => fragments.close(),
  };
}

/**
 * 넘긴 세그먼트를 스트림으로 바꾼다. 이제 이 함수가 본문의 주인이다(내보내기 전에 실패하면 닫는다).
 * 크기를 아는 AES는 내보내기 전에 키를 확인한다. 합계는 맨 끝에 센다(다시 받을 때 두 번 세지 않게): 크기를 알면 한 번에, 모르면 내보내는 바이트마다 센다
 */
async function pourOf(pour: HlsPour, signal: AbortSignal, progress: () => void, onResumed?: (info: Resumed) => void): Promise<Readable> {
  const { totalBytes, key, iv } = pour;
  try {
    if (key && totalBytes !== null) {
      if (totalBytes % 16 !== 0) throw permanent(L.link.aesSegmentSizeInvalid({ bytes: totalBytes }));
      await checkLastBlock(pour, totalBytes, key, signal);
      progress();
    }
    signal.throwIfAborted();
    if (totalBytes !== null) pour.count(totalBytes);
  } catch (error) {
    pour.body.destroy();
    throw error;
  }
  let out: Readable =
    totalBytes !== null
      ? createChunkedStream({
          url: pour.url,
          totalBytes,
          chunkSize: config.stream.chunkBytes,
          first: pour.body,
          ifRange: validatorOf(pour.headers),
          fetchImpl: guardedRanges((url, deps, opts) => pour.get(url, deps, { ...opts, bodyIdleMs: pour.idleMs })),
          stallMs: pour.idleMs,
          onResumed,
        })
      : createResumingBody({ url: pour.url, body: pour.body, head: pour.head, validator: validatorOf(pour.headers), get: pour.get, accept: OPEN_ACCEPT, idleMs: pour.idleMs, onResumed });
  // 각 단계는 pipeline으로 잇는다(끝을 닫으면 앞도 닫히고, 앞이 실패하면 끝도 닫힌다)
  const stages = [...(totalBytes === null ? [counter(pour.count)] : []), ...(key && iv ? [decrypting(key, iv)] : [])];
  for (const stage of stages) {
    pipeline(out, stage, ignore);
    out = stage;
  }
  return out;
}

/** 흐르는 바이트를 센다(넘으면 그 오류로 끝난다) */
function counter(count: (bytes: number) => void): Transform {
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      try {
        count(chunk.length);
        done(null, chunk);
      } catch (error) {
        done(error as Error);
      }
    },
  });
}

/** PKCS7 패딩의 길이(1 ~ 16)를 구한다. 깨졌으면 null이다 */
function paddingOf(block: Buffer): number | null {
  const pad = block[block.length - 1];
  if (block.length !== 16 || pad < 1 || pad > 16) return null;
  return block.subarray(16 - pad).every((byte) => byte === pad) ? pad : null;
}

/**
 * AES-128-CBC를 스트리밍하며 복호화한다. 청크 사이에 남은 바이트를 이어 온전한 블록만 복호화하고, 복호화한 마지막 블록은 끝까지 들고 있다가 PKCS7 패딩을 뗀다.
 * 키 확인: 복호화한 앞부분이 HLS 컨테이너로 시작하는지(rules/hls-segment-start) 판정하기 전에는 아무것도 내보내지 않고, 컨테이너로 시작하지 않으면 재시도하지 않는 실패로 끝낸다.
 * 판정을 통과한 뒤 끝이 깨졌으면 warn을 남기고 깨끗이 끝낸다: 블록이 되지 않은 끝 바이트(16바이트 미만)만 버리거나(그 앞 블록은 마지막 블록이 아니므로 패딩을 떼지 않고 그대로 내보낸다), 패딩이 깨진 마지막 블록을 버린다.
 * 오류로 끝내면 재생 쪽이 같은 세그먼트를 처음부터 다시 받아 같은 곳에서 또 실패한다
 */
function decrypting(key: Buffer, iv: Buffer): Transform {
  const decipher = crypto.createDecipheriv("aes-128-cbc", key, iv).setAutoPadding(false);
  let rest = Buffer.alloc(0); // 아직 블록이 되지 않은 암호문
  let held: Buffer | null = null; // 복호화한 마지막 블록(끝인지 아직 모른다)
  let front: Buffer | null = Buffer.alloc(0); // 키를 확인하기 전에 복호화해 보류해 둔 앞부분 평문. 판정을 통과해 내보내면 null
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      const data = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      const whole = data.length - (data.length % 16);
      rest = Buffer.from(data.subarray(whole));
      if (!whole) return done();
      const plain = decipher.update(data.subarray(0, whole));
      const all = held ? Buffer.concat([held, plain]) : plain;
      held = all.subarray(all.length - 16);
      const out = all.subarray(0, all.length - 16);
      if (!front) return done(null, out);
      front = Buffer.concat([front, out]);
      const verdict = segmentStart(front);
      if (verdict === "more") return done();
      if (verdict === "bad") return done(wrongKey(L.link.decryptedHeadInvalid()));
      const checked = front;
      front = null;
      done(null, checked);
    },
    flush(done) {
      if (front) {
        const segment = shortSegment(front, rest, held);
        return segment instanceof Error ? done(segment) : done(null, segment);
      }
      if (rest.length) {
        log.warn(L.link.hlsSegmentTailNotBlock({ bytes: rest.length }));
        return done(null, held ?? undefined);
      }
      const pad = held ? paddingOf(held) : null;
      if (!held || pad === null) {
        log.warn(L.link.hlsSegmentTailDecryptFailed({ bytes: held?.length ?? 0 }));
        return done();
      }
      done(null, held.subarray(0, 16 - pad));
    },
  });
}

const wrongKey = (why: LogText) => permanent(L.link.hlsKeyMismatch({ detail: why }));

// 판정할 만큼 모이기 전에 끝난 짧은 세그먼트. 암호문이 블록 단위로 다 왔고, 끝 패딩이 맞고, 세그먼트 전체가 컨테이너 형식에 맞아야 내보낼 평문을 반환한다. 아니면 키 불일치 오류
function shortSegment(front: Buffer, rest: Buffer, held: Buffer | null): Buffer | Error {
  if (rest.length || !held) return wrongKey(L.link.shortSegmentNotBlocks());
  const pad = paddingOf(held);
  if (pad === null) return wrongKey(L.link.shortSegmentPadBroken());
  const segment = Buffer.concat([front, held.subarray(0, 16 - pad)]);
  return segmentStart(segment, true) === "ok" ? segment : wrongKey(L.link.shortSegmentNotContainer());
}

/**
 * 내보내기 전에 키를 확인한다: 끝 32바이트를 Range로 받아 앞 블록을 IV로 삼아 마지막 블록을 복호화하고 PKCS7 패딩이 맞는지 본다. 틀리면 재시도하지 않는 실패로 처리한다(틀린 키면 깨진 데이터가 ffmpeg로 먼저 간다).
 * 요청한 구간과 전체 크기가 일치하는 206 응답의 32바이트만 신뢰한다. 구간을 주지 않거나(200) 받지 못하면 건너뛴다(끝 블록은 decrypting이 처리한다). signal 취소만 예외로 던지고, 응답은 어느 경우든 닫는다
 */
async function checkLastBlock(pour: HlsPour, totalBytes: number, key: Buffer, signal: AbortSignal) {
  const from = totalBytes - 32;
  let body: Readable & { headers?: Record<string, unknown>; status?: number };
  try {
    body = await pour.get(pour.url, undefined, { accept: OPEN_ACCEPT, from, to: totalBytes - 1, signal, bodyIdleMs: pour.idleMs });
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    log.debug(L.link.hlsKeyCheckSkippedFetch({ error: messageOf(error) }));
    return;
  }
  let tail: Buffer | null = null;
  try {
    const range = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(String(body.headers?.["content-range"] ?? ""));
    if (body.status === 206 && range && Number(range[1]) === from && Number(range[2]) === totalBytes - 1 && Number(range[3]) === totalBytes) tail = await firstBytes(body, 33, signal);
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    log.debug(L.link.hlsKeyCheckSkippedRead({ error: messageOf(error) }));
    return;
  } finally {
    body.destroy();
  }
  if (tail?.length !== 32) return void log.debug(L.link.hlsKeyCheckSkippedNotRange());
  const last = crypto.createDecipheriv("aes-128-cbc", key, tail.subarray(0, 16)).setAutoPadding(false).update(tail.subarray(16));
  if (paddingOf(last) === null) throw permanent(L.link.hlsKeyMismatchLastBlock());
}

/** 앞에서부터 최대 limit 바이트를 읽는다. signal이 취소되면 그 사유로 예외를 던진다 */
async function firstBytes(body: Readable, limit: number, signal: AbortSignal): Promise<Buffer> {
  const stop = () => body.destroy(signal.reason instanceof Error ? signal.reason : undefined);
  signal.addEventListener("abort", stop, { once: true });
  try {
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of body as AsyncIterable<Buffer>) {
      chunks.push(chunk);
      length += chunk.length;
      if (length >= limit) break;
    }
    return Buffer.concat(chunks).subarray(0, limit);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

export { openDirectInput, guardedRanges, validatorOf, decrypting };
export type { DirectInput, InputOptions as DirectInputOptions, Resumable };
