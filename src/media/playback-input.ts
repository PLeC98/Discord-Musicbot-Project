// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 소리를 여는 곳. 캐시 파일, HLS 주소, 스트림 파이프 셋 중 하나로 ffmpeg를 실행하고, 그 PCM에 출력 스트림(media/opus-output)을 붙여 오디오 리소스를 만든다.
// 어느 분기로 갈지는 transportOf가 정했다. 스트림 파이프가 열리지 않으면 동시에 다운로드하던 캐시 파일로 연다.

import { codedError } from "../rules/error-kind.ts";
import { StreamType } from "@discordjs/voice";
import { PassThrough, Readable, pipeline, type Writable } from "stream";
import type { ReadableStream as WebStream } from "stream/web";
import fs from "fs";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player" });
import config from "../config/index.ts";
import { AudioSplicer } from "./audio-splicer.ts";
import { contentLengthFromUrl, describeStreamError, isSeekMismatch } from "./chunked-stream.ts";
import { buildFfmpegArgs } from "./ffmpeg/args.ts";
import { InputHealth, refusedStatus } from "./input-health.ts";
import { attachOpusOutput, type OpenEncoder, type OpusOutput } from "./opus-output.ts";
import type { GainTap, OpenTap, PathFacts } from "./gain-tap.ts";
import type { Capabilities } from "./ffmpeg/path.ts";
import type { StreamTitle } from "../rules/stream-title.ts";
import type { ChunkedOptions } from "./chunked-stream.ts";
import type { FragmentOptions } from "./fragment-stream.ts";
import type { DirectInputOptions, Resumable } from "./direct-input.ts";
import { HEAD_BYTES, HEAD_TIMEOUT_MS, type SeekRequest, type SeekAnswer, type DirectSeekRequest, type DirectSeekAnswer } from "./seek-start.ts";
import { withLead } from "./lead-stream.ts";
import { moovAtEnd, faststartHead } from "../rules/seek-index/mp4.ts";
import type { Clock } from "../rules/seek-index/plan.ts";
import type { StreamInfo } from "../sources/stream-url.ts";
import { transportOf, type Transport } from "../rules/transport-of.ts";
import { sec } from "../infra/log/seconds.ts";
import { watchBodyIdle } from "../infra/safe-url.ts";
import { asText, isLogText, logTextError, type LogText } from "../infra/log/log-text.ts";
import { L } from "../infra/log/text.ts";

type Splicer = InstanceType<typeof AudioSplicer>;
// 바깥 경계에서 여기서 호출하고 읽는 필드만. R은 오디오 리소스(건드리지 않고 반환한다)
type FfmpegChild = { stdout: Readable; stderr: Readable; stdin: Writable; kill(signal?: NodeJS.Signals): boolean; once(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown };
// startedAtMs: 내보내기 시작하는 곡 안의 위치(세그먼트 스트림은 그 위치를 포함한 세그먼트부터, 청크 스트림은 위치 앞의 키프레임부터 받는다. 나머지는 ffmpeg의 -ss). describe: 끊겼을 때 남길 입력 상태.
// clock: ffmpeg가 매기는 시각과 startedAtMs의 관계(rules/seek-index의 Clock). 없으면 stream.
// bounded: 직접 링크가 끝이 있고 크기, 길이를 안다(동시에 다운로드해도 된다). live: 직접 링크가 라이브다. endless: 끝이 없는 방송이다. resumable: 끊기면 이을 수 있다(media/direct-input)
type OpenedStream = Readable & {
  headers?: Record<string, unknown>;
  bounded?: boolean;
  live?: boolean;
  endless?: boolean;
  resumable?: Resumable;
  stats?(): { requests: number; received: number; totalBytes: number; idleMs: number | null; expiresInS: number | null; resuming?: boolean; startByte?: number; endByte?: number };
  startedAtMs?: number;
  clock?: Clock;
  describe?(): LogText;
  /** 라이브 HLS 목록의 맨 끝 세그먼트(sources/hls) */
  newestPart?(): string | null;
};
type InputIo<R> = {
  spawnFfmpeg(args: string[], label: string): FfmpegChild;
  createAudioResource(input: Readable, options: { inputType: StreamType }): R;
  openEncoder: OpenEncoder;
  // 인코딩 워커를 쓸 수 있는가(media/encode-pool). 못 쓰면 ffmpeg, 입력을 열기 전에 거절한다
  encoderAvailable(): boolean;
  ffmpegCapabilities(): Capabilities;
  openChunkedStream(opts: ChunkedOptions): Promise<OpenedStream>;
  seekStart(request: SeekRequest): Promise<SeekAnswer>;
  seekDirect(request: DirectSeekRequest): Promise<DirectSeekAnswer>;
  openFragmentStream(opts: FragmentOptions): Promise<OpenedStream>;
  fetch(url: string, init: { headers: Record<string, string>; signal: AbortSignal }): Promise<{ ok: boolean; status: number; body: WebStream<Uint8Array> | Readable | null }>;
  directStream(url: string, opts: DirectInputOptions): Promise<OpenedStream>;
  sleep(ms: number): Promise<void>;
};
type Download = { start(): void; filePath: string; wait(file: string): Promise<string> | null };
type InputOptions<R> = {
  io: InputIo<R>;
  transport: Transport;
  streamInfo: StreamInfo | null;
  cacheFile: string | null;
  startMs: number;
  /** 곡 길이(초). 서술자가 길이를 주지 않을 때 세그먼트, 청크 분기의 위치 계산이 쓴다 */
  durationSec: number;
  download: Download | null;
  onStreamLost(splicer: Splicer): boolean;
  /** 처음 볼륨 게인(rules/volume-gain). 출력 스트림이 만들어지자마자 데이터가 흐르므로 처음부터 받는다 */
  gain: number;
  /** 볼륨 정규화의 게인 탭을 연다(player/gain-control). 입력 방식이 정해진 뒤(출력 스트림을 만들 때) 호출한다. 없으면 정규화하지 않는다 */
  openTap?: OpenTap | null;
  onProgress(): void;
  /** 라이브로 추가된 곡이다(직접 링크 HLS의 목록이 끝났으면 live-ended) */
  liveOnly?: boolean;
  /** 끊긴 라이브를 다시 연다(media/direct-input) */
  reopen?: DirectInputOptions["reopen"];
  /** 인터넷 라디오가 보낸 곡 제목. 리소스를 만들기 전에도 올 수 있다 */
  onTitle?: (title: StreamTitle) => void;
  /** 주소를 새로 받는다. 호출부는 재사용한 주소(streamInfo.reused)일 때만 주고, 열리지 않으면 한 번 호출한다 */
  refresh?: (() => Promise<StreamInfo>) | null;
  label: string;
};
/** streamInfo: 새로 받은 주소로 열었으면 그 서술자(다시 열 때 그것을 쓰게) */
type Opened<R> = { resource: R | null; output?: OpusOutput; tap?: GainTap | null; cacheFile: string | null; health: InputHealth | null; streamInfo?: StreamInfo; newestPart?: () => string | null };
type Hooks = { interrupt(err: unknown): boolean; resumed(info: { attempts: number; downtimeMs: number; starvedMs: number }): void };

const SWITCH_FADE_MS = 40; // 캐시로 갈아탈 때 등출력 크로스페이드 길이
/** Range 없이 moov를 찾으려고 받는 moov 크기의 상한(rules/seek-index/mp4의 moov 상한과 같다) */
const MAX_MOOV_SCAN_BYTES = 16 * 1024 * 1024;

/**
 * @param o.io  바깥 경계(spawnFfmpeg, createAudioResource, openEncoder, ffmpegCapabilities, openChunkedStream, fetch, directStream)
 * @param o.streamInfo  스트림 서술자. 캐시 파일로 틀면 없을 수 있다
 * @param o.cacheFile  캐시 파일
 * @param o.startMs  곡 안의 시작 위치
 * @param o.download
 *   동시에 다운로드하는 캐시. 캐시 파일이 없고 캐시할 수 있을 때만 있다. 없으면 스트림만 튼다
 * @param o.onStreamLost  스트림이 끊기면 캐시로 갈아탈 예약. 예약했으면 true
 * @param o.onProgress  입력이 들어왔다(버퍼링 감시가 본다)
 * @param o.label  로그용 곡 이름
 * @returns cacheFile은 결국 파일로 열었으면 그 경로. health는 연 소스의 온전함(곡 끝 판정이 본다)
 */
async function openInput<R>(o: InputOptions<R>): Promise<Opened<R>> {
  if (!o.io.encoderAvailable()) throw codedError("encoder-unavailable", L.player.encoderUnavailable());
  // 주소 분기는 스트림 주소가 있어야 정해진다(transportOf)
  if (o.transport.via === "url" && o.streamInfo) return openUrl(o, o.streamInfo);
  if (o.transport.via === "pipe") {
    const opened = await openPipe(o, o.download);
    if (opened.resource || !opened.cacheFile) return opened;
    return openFile({ ...o, cacheFile: opened.cacheFile });
  }
  return o.cacheFile ? openFile(o) : { resource: null, cacheFile: null, health: null };
}

// 볼륨, 인코딩은 우리 출력이 하고 voice에는 Opus 패킷을 넘긴다
function resourceOf<R>(o: InputOptions<R>, input: Readable, facts: PathFacts): { resource: R; output: OpusOutput; tap: GainTap | null } {
  const tap = o.openTap?.(facts) ?? null;
  const output = attachOpusOutput(input, { gain: o.gain, openEncoder: o.io.openEncoder, tap });
  const resource = o.io.createAudioResource(output, { inputType: StreamType.Opus });
  return { resource, output, tap };
}

// 목록에 필요한 ffmpeg 능력. 모르는 방식은 https만 있으면 ffmpeg에 맡겨 본다
const CAN_OPEN: Record<"hls" | "dash" | "other", (caps: Capabilities) => boolean> = {
  hls: (caps) => caps.ok,
  dash: (caps) => caps.https && caps.dash,
  other: (caps) => caps.https,
};

// HLS, DASH. 목록은 "받아 둔 바이트"가 아니라 "받아 올 주소"를 줘야 열린다
function openUrl<R>(o: InputOptions<R>, streamInfo: StreamInfo): Opened<R> {
  // yt-dlp가 준 주소만 온다. 맨 앞이 http(s)가 아니면(file:, concat: 등) ffmpeg에 넘기지 않는다. 그 안쪽에서 여는 것은 ffmpeg의 http 기본 목록이 좁힌다
  if (!/^https?:\/\//i.test(String(streamInfo.url))) {
    throw Object.assign(codedError("stream-failed", L.player.streamUrlNotHttp({ protocol: streamInfo.protocol ?? null })), { scope: "track" });
  }
  // 스트림 주소를 고를 때(canPlayHls) 먼저 필터링하지만, 여기까지 온 것은 막는다.
  const list = o.transport.list ?? "hls";
  if (!CAN_OPEN[list](o.io.ffmpegCapabilities())) {
    // 범위: 이 ffmpeg로는 이 형식의 스트림이 모두 안 된다(player/failure-scope)
    throw Object.assign(codedError("stream-failed", L.player.ffmpegCannotOpen({ list: list === "other" ? (streamInfo.protocol ?? null) : list.toUpperCase() })), { scope: "environment" });
  }

  // 라이브가 아닌 HLS(사운드클라우드 등)는 평소대로 캐시를 다운로드해 둔다. 재생은 기다리지 않는다.
  o.download?.start();

  const live = o.transport.live;
  const ffmpeg = o.io.spawnFfmpeg(buildFfmpegArgs({ url: streamInfo.url, hls: list === "hls", seekMs: live ? 0 : o.startMs, caps: o.io.ffmpegCapabilities() }), "stream");
  // 캐시 전환(AudioSplicer)은 걸지 않는다. 라이브는 갈아탈 캐시가 없고, 잔끊김은
  // ffmpeg의 재접속이 먹는다. 거기서도 못 살리면 종료 코드로 구분해 다시 연다(onTrackEnd).
  const health = new InputHealth(list === "hls" ? "HLS" : list === "dash" ? "DASH" : L.player.inputUrl()).watch(ffmpeg);
  if (list === "hls") watchSegmentSkips(o, ffmpeg, health, live);

  // 파이프 분기는 Node가 받는 바이트로 정체를 재지만 여기엔 그 스트림이 없다.
  // ffmpeg 출력이 곧 "살아 있다"의 증거다.
  ffmpeg.stdout.on("data", () => o.onProgress());

  return { ...resourceOf(o, ffmpeg.stdout, { kind: "url", live, bounded: null, sizeBytes: null, downloading: Boolean(o.download), cacheFile: null }), cacheFile: null, health };
}

// HLS는 세그먼트를 끝내 못 받으면 건너뛰고 이어 내보낸 뒤 0으로 끝난다(빠진 만큼 소리가 짧다).
// 다시보기는 그 자리에서 입력을 끊는다. 이어 내보낸 채 끝나면 끊긴 위치가 빠진 길이만큼 앞당겨져, 그 위치부터 다시 열 때 들은 끝부분을 되풀이한다.
// 끊어 두면 곡 끝 판정이 입력 깨짐으로 보고 빠진 세그먼트 앞에서 다시 연다. 라이브는 짧은 빈틈보다 재연결 공백이 길어 이어 튼다
const SEGMENT_SKIPPED = /failed too many times, skipping/;

function watchSegmentSkips<R>(o: InputOptions<R>, ffmpeg: FfmpegChild, health: InputHealth, live: boolean) {
  let pending = "";
  ffmpeg.stderr.on("data", (chunk: Buffer) => {
    const lines = (pending + chunk.toString()).split(/\r?\n/);
    pending = lines.pop() ?? "";
    const skipped = lines.find((line) => SEGMENT_SKIPPED.test(line));
    if (!skipped) return;
    const what = skipped.replace(/^\[[^\]]*\]\s*/, "").trim();
    if (live) {
      log.warn(L.player.liveHlsSegmentSkipped({ track: o.label, detail: what }));
      return;
    }
    log.warn(L.player.hlsSegmentFetchFailed({ track: o.label, detail: what }));
    health.mark(L.player.hlsSegmentSkippedMark({ detail: what }));
    ffmpeg.kill("SIGKILL");
  });
}

// 캐시 파일. 미리 다운로드했거나, 스트림이 열리지 않아 동시에 다운로드하던 것을 기다렸다
function openFile<R>(o: InputOptions<R>): Opened<R> {
  const ffmpeg = o.io.spawnFfmpeg(buildFfmpegArgs({ file: o.cacheFile, seekMs: o.startMs }), "playback");
  const facts: PathFacts = { kind: "file", live: false, bounded: true, sizeBytes: null, downloading: false, cacheFile: o.cacheFile };
  return { ...resourceOf(o, ffmpeg.stdout, facts), cacheFile: o.cacheFile, health: new InputHealth(L.player.inputFile()).watch(ffmpeg) };
}

// 스트림 파이프. 캐시를 동시에 다운로드하면서 기다리지 않고 바로 튼다. 이 분기에서는 네트워크를 Node가 담당하고
// ffmpeg에는 pipe로만 넣는다. URL을 직접 주면 yt-dlp가 준 httpHeaders가 빠지고, 아래 실패
// 폴백을 건너뛰며, 재생이 ffmpeg 빌드의 네트워크 스택에 의존한다(정적 빌드는 SIGSEGV로 죽는다).
// 그래서 URL 입력은 그럴 수밖에 없는 목록(HLS, DASH) 분기에만 쓴다.
async function openPipe<R>(o: InputOptions<R>, download: Download | null): Promise<Opened<R>> {
  // 직접 링크는 연 것을 보고 다운로드할지 정한다. 끝을 알 수 없는 스트림을 동시에 다운로드하면 디스크를 한도까지 채운다
  const direct = o.streamInfo?.platform === "direct";
  if (!direct) download?.start();

  // 청크 스트림이 끊겼을 때 호출할 훅. 스플라이서가 만들어진 뒤 채운다
  const hooks: Hooks = {
    interrupt: () => false,
    resumed: () => {
      /* 스플라이서가 생기기 전에는 알릴 곳이 없다 */
    },
  };
  let streamInfo = o.streamInfo;
  let audioStream: OpenedStream | null = null;
  if (typeof streamInfo?.url === "string") {
    try {
      audioStream = await openStream(o, streamInfo, hooks);
    } catch (error) {
      const again = await reopenFresh(o, hooks, error);
      if (!again) return fallBack(o, download, direct, error);
      ({ streamInfo, audioStream } = again);
    }
  }
  if (!audioStream || !streamInfo) return { resource: null, cacheFile: o.cacheFile, health: null };
  if (direct && download) {
    if (audioStream.bounded) download.start();
    else log.debug(L.player.unboundedInputStreamOnly({ track: o.label }));
  }
  return { ...pipeResource(o, streamInfo, audioStream, hooks), ...(streamInfo !== o.streamInfo ? { streamInfo } : {}) };
}

// 스트리밍 실패. 다운로드로 넘어간다. 다운로드하지 않는 곡이면 원래 오류
async function fallBack<R>(o: InputOptions<R>, download: Download | null, direct: boolean, error: unknown): Promise<Opened<R>> {
  if (!download) throw error;
  if (direct) download.start();
  const file = await cacheFallback(download, error);
  log.info(L.player.streamOpenFailedUsingCache({ track: o.label, error: describeStreamError(error) }));
  return { resource: null, cacheFile: file, health: null };
}

// 로그에 적는 분기 이름
const branchOf = (t: Pick<Transport, "via" | "live">) => L.player.streamBranch({ via: t.via, live: t.live });

// 재사용한 주소(받아 둔 영상 정보, 직전 재생의 주소)가 열리지 않았다. 주소는 추출한 IP에 묶여 망을 옮기면 안 열린다.
// 새로 받아 한 번 더 연다. 그것도 안 되면 null(원래 오류로 캐시 폴백에 맡긴다)
async function reopenFresh<R>(o: InputOptions<R>, hooks: Hooks, error: unknown): Promise<{ streamInfo: StreamInfo; audioStream: OpenedStream | null } | null> {
  if (!o.refresh) return null;
  log.info(L.player.reusedStreamUrlRefreshed({ track: o.label, error: describeStreamError(error) }));
  try {
    const streamInfo = await o.refresh();
    // 새 스트림 정보의 분기(파이프인가 주소인가, 라이브인가)가 처음과 다르면 이 자리에서 열지 않는다. 다음 열기가 새 스트림 정보로 분기부터 정한다
    const fresh = transportOf({ streamUrl: streamInfo.url, streamInfo });
    if (fresh.via !== o.transport.via || fresh.live !== o.transport.live) {
      log.warn(L.player.refreshedStreamBranchChanged({ track: o.label, from: branchOf(o.transport), to: branchOf(fresh) }));
      return null;
    }
    return { streamInfo, audioStream: await openStream(o, streamInfo, hooks) };
  } catch (again) {
    log.debug(L.player.refreshedStreamOpenFailed({ track: o.label, error: describeStreamError(again) }));
    return null;
  }
}

// 앞 광고를 이보다 오래 기다리지는 않는다. 넘으면 원래 오류로 캐시 폴백에 맡긴다
const AD_WAIT_MAX_MS = 60_000;
// 단일 GET의 응답 헤더 대기와 본문 무응답 한도다. 본문은 플레이어가 버티는 10초보다 먼저 끊어, 곡 끝 판정이 입력 깨짐으로 보고 다시 열게 한다
const SINGLE_GET_HEADERS_MS = 10_000;
const SINGLE_GET_IDLE_MS = 6000;

/**
 * 스트림을 연다. 첫 요청까지 여기서 끝내 실패가 캐시 폴백으로 가게 한다.
 * 유튜브는 앞 광고가 붙은 응답이면 광고가 끝날 때까지 본편 요청을 403으로 막는다(클라이언트에 따라 막지 않기도 한다).
 * 곧바로 열어 보고, 막혔는데 광고가 끝나는 시각(availableAt)이 아직이면 그때까지 기다려 한 번 더 연다
 */
async function openStream<R>(o: InputOptions<R>, streamInfo: StreamInfo, hooks: Hooks): Promise<OpenedStream | null> {
  try {
    return await openStreamOnce(o, streamInfo, hooks);
  } catch (error) {
    const waitMs = adWaitMs(error, streamInfo.availableAt, Date.now());
    if (waitMs === null) throw error;
    log.warn(L.player.streamBlockedByPreroll({ seconds: sec(waitMs), track: o.label }));
    await o.io.sleep(waitMs);
    return openStreamOnce(o, streamInfo, hooks);
  }
}

// 403이고 광고가 끝나는 시각(availableAt, 초)이 아직이면 기다릴 ms(AD_WAIT_MAX_MS를 넘으면 null). 그 밖은 null(다른 원인의 실패)
function adWaitMs(error: unknown, availableAt: number | null | undefined, now: number): number | null {
  if ((error as { status?: unknown } | null)?.status !== 403 || typeof availableAt !== "number") return null;
  const ms = availableAt * 1000 - now;
  return ms > 0 && ms <= AD_WAIT_MAX_MS ? ms : null;
}

async function openStreamOnce<R>(o: InputOptions<R>, streamInfo: StreamInfo, hooks: Hooks): Promise<OpenedStream | null> {
  // 곡의 platform이 아니라 서술자를 본다. AnimeThemes처럼 출처 이름을 platform에
  // 쓰면서 음원을 직접 받는 곡이 있다(streamUrl.getStream이 direct 서술자를 반환한다).
  if (streamInfo.platform === "direct") return openDirect(o, streamInfo.url, hooks);

  const { url } = streamInfo;
  // 평상시엔 yt-dlp가 준 것을 그대로 쓴다. 클라이언트마다 다른 값을 저쪽이 선택해 준다.
  // 폴백은 yt-dlp를 안 거친 입력을 위한 것이다.
  const headers = streamInfo.httpHeaders || { "User-Agent": config.userAgents.browser };

  // 세그먼트 목록. 위치가 든 세그먼트부터 받는다
  if (streamInfo.fragments) return o.io.openFragmentStream({ fragments: streamInfo.fragments, durationMs: (streamInfo.duration || o.durationSec) * 1000, startMs: o.startMs, headers });

  // 전체 길이를 알면 Range로 나눠 받는다. 순차 GET은 서버가 재생시간의 약 2배속으로 조인다.
  // 길이를 모르는 입력은 나눌 수가 없으므로 처음부터 받는다(위치는 ffmpeg의 -ss가 정한다).
  const totalBytes = contentLengthFromUrl(url);
  if (totalBytes) return openChunked(o, { url, headers, totalBytes, durationMs: (streamInfo.duration || o.durationSec) * 1000 }, hooks);
  // 헤더 대기만 끊는다(fetch는 신호를 본문까지 물고 간다. 본문은 무응답 감시가 본다). 시간 초과(TimeoutError)라 실패 범위 판정이 네트워크 탓으로 본다
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException(asText(L.player.singleGetHeadersTimedOut({ seconds: SINGLE_GET_HEADERS_MS / 1000 })), "TimeoutError")), SINGLE_GET_HEADERS_MS);
  let response;
  try {
    response = await o.io.fetch(url, { headers, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw Object.assign(codedError("stream-failed", L.player.streamHttpFailed({ status: response.status })), { status: response.status });
  const { body } = response;
  const stream = body && "getReader" in body ? Readable.fromWeb(body) : body;
  if (!stream) return stream;
  // 무응답 감시는 받는 쪽을 이은 뒤에 건다. 먼저 걸면 ffmpeg를 잇기 전에 흐름이 열려 앞부분을 잃는다
  const out = new PassThrough();
  pipeline(stream, out, () => {
    /* 끊김은 out의 오류로 받는 쪽(ffmpeg 입력)이 받는다 */
  });
  watchBodyIdle(stream, SINGLE_GET_IDLE_MS);
  return out;
}

/**
 * 청크 스트림. 먼 위치면 파일의 인덱스로 목표 앞의 키프레임 바이트부터 받고(헤더를 먼저 내보낸다, media/seek-start) 나머지는 ffmpeg의 -ss가 맞춘다.
 * 인덱스가 없거나, 받지 못하거나, 그 위치가 인덱스 문제로 열리지 않으면 처음부터 받는다(주소, 네트워크 문제로 난 실패는 그대로 예외를 던진다)
 */
async function openChunked<R>(o: InputOptions<R>, { url, headers, totalBytes, durationMs }: { url: string; headers: Record<string, string>; totalBytes: number; durationMs: number }, hooks: Hooks): Promise<OpenedStream> {
  const chunkSize = config.stream.chunkBytes;
  const base: ChunkedOptions = { url, headers, totalBytes, chunkSize, onInterrupt: (err) => hooks.interrupt(err), onResumed: (info) => hooks.resumed(info) };
  if (!(o.startMs > 0)) return o.io.openChunkedStream(base);
  const seek = await o.io.seekStart({ url, headers, totalBytes, startMs: o.startMs, durationMs, chunkBytes: chunkSize });
  if (!seek.ok) {
    // 주소가 막혔다. 처음부터 받아도 똑같이 막히므로 오류를 던진다(앞 광고 시간이면 openStream이 기다렸다 다시 연다)
    if (seek.refused) throw Object.assign(isLogText(seek.why) ? logTextError(seek.why) : new Error(seek.why), { status: seek.refused, permanent: true });
    logSeekUnused(o, seek);
    return o.io.openChunkedStream(base);
  }
  const { header, startByte, startedAtMs, expectStart } = seek.start;
  try {
    const stream = await o.io.openChunkedStream({ ...base, startByte, expectStart });
    log.debug(L.player.seekFromKeyframe({ track: o.label, keyframeSeconds: sec(startedAtMs), offsetBytes: startByte, discardSeconds: sec(o.startMs - startedAtMs) }));
    return Object.assign(withLead(stream, header, 0), { startedAtMs });
  } catch (error) {
    if (!isSeekMismatch(error)) throw error;
    log.warn(L.player.seekIndexOpenFailed({ track: o.label, error: describeStreamError(error) }));
    return o.io.openChunkedStream(base);
  }
}

// 인덱스로 열지 못한 이유를 남긴다. 늦음, 받지 못함은 처음부터 받느라 그만큼 늦어지므로 warn
function logSeekUnused<R>(o: InputOptions<R>, seek: { why: string | LogText; near?: boolean; slow?: boolean; failed?: boolean }) {
  if (seek.slow) log.warn(L.player.seekIndexTooSlow({ track: o.label, reason: asText(seek.why) }));
  else if (seek.failed) log.warn(L.player.seekIndexFailed({ startSeconds: sec(o.startMs), track: o.label, reason: asText(seek.why) }));
  else if (!seek.near) log.debug(L.player.seekIndexUnused({ track: o.label, reason: asText(seek.why) }));
}

/**
 * 직접 링크는 SSRF 가드(SafeUrl)를 통과해 연다. HLS VOD는 위치가 든 세그먼트부터 받는다.
 * 이을 수 있는 파일은 청크 스트림으로: 연 응답을 끝까지 내보내고, 끊기면 캐시 전환을 먼저 묻고 받은 위치부터 Range로 잇는다.
 * Range는 첫 응답의 최종 주소(리다이렉트, 재생 목록을 따라간 뒤)로 보낸다. 먼 위치면 형식의 인덱스로 그 앞 위치부터 받는다(seekIntoDirect)
 */
async function openDirect<R>(o: InputOptions<R>, url: string, hooks: Hooks): Promise<OpenedStream> {
  const input = await o.io.directStream(url, { startMs: o.startMs, liveOnly: o.liveOnly, reopen: o.reopen, onResumed: (info) => hooks.resumed(info), onTitle: o.onTitle });
  if (!input.resumable) return input;
  const { url: fileUrl, totalBytes, validator, fetch } = input.resumable;
  const base: ChunkedOptions = { url: fileUrl, totalBytes, chunkSize: config.stream.chunkBytes, ifRange: validator, fetchImpl: fetch, onInterrupt: (err) => hooks.interrupt(err), onResumed: (info) => hooks.resumed(info) };
  const extra = { headers: input.headers, bounded: input.bounded };
  input.on("error", () => {
    /* 앞부분을 읽고 인덱스를 찾는 동안 첫 응답에 오류를 받을 곳이 없다. 오류는 청크 스트림이 읽을 때 다시 받는다 */
  });
  // mp4인지 알 만큼만 먼저 읽는다. 먼 위치이거나 mp4면 인덱스를 볼 앞부분까지
  let { head, first } = await peekHead(input, 16, HEAD_TIMEOUT_MS);
  // 파일 전체가 첫 두 청크 안이면 처음부터 받아도 같다(인덱스를 보지 않는다)
  const far = o.startMs > 0 && totalBytes >= 2 * base.chunkSize;
  if (far || head.toString("latin1", 4, 8) === "ftyp") ({ head, first } = await peekHead(first, HEAD_BYTES, HEAD_TIMEOUT_MS));
  if (far) {
    const tried = await seekIntoDirect(o, { first, head }, base);
    if ("stream" in tried) return Object.assign(tried.stream, extra);
  }
  const moov = moovAtEnd(head, totalBytes);
  if (moov) return Object.assign(await openFaststart(o, { first, head, url }, base, moov), extra);
  return Object.assign(await o.io.openChunkedStream({ ...base, first }), extra);
}

/**
 * 먼 위치: 첫 응답의 앞부분으로 형식을 보고(media/seek-start의 seekDirect) 목표 앞 위치부터 Range로 받는다. 헤더(mp4는 0 포함)를 앞에 붙인다.
 * 이 경로로 못 열면 첫 응답을 반환한다(호출부가 처음부터 쓴다). 선택한 위치가 인덱스 문제로 열리지 않으면 처음부터 Range로 받는다
 */
async function seekIntoDirect<R>(o: InputOptions<R>, read: { first: Readable; head: Buffer }, base: ChunkedOptions): Promise<{ stream: OpenedStream } | { first: Readable }> {
  const { first, head } = read;
  if (!base.ifRange) {
    logSeekUnused(o, { why: L.player.seekNoValidator() });
    return { first };
  }
  const seek = await o.io.seekDirect({ url: base.url, head, totalBytes: base.totalBytes, startMs: o.startMs, chunkBytes: base.chunkSize, ifRange: base.ifRange, fetchImpl: base.fetchImpl! });
  if (!seek.ok) {
    logSeekUnused(o, seek);
    return { first };
  }
  const { layout } = seek;
  first.destroy();
  try {
    const stream = await o.io.openChunkedStream({ ...base, startByte: layout.startByte, endByte: layout.endByte, expectStart: layout.expectStart });
    log.debug(L.player.seekFromIndexDirect({ track: o.label, format: layout.format, startSeconds: sec(layout.startedAtMs), offsetBytes: layout.startByte, discardSeconds: sec(o.startMs - layout.startedAtMs) }));
    return { stream: Object.assign(withLead(stream, layout.head, layout.zeros), { startedAtMs: layout.startedAtMs, clock: layout.clock }) };
  } catch (error) {
    if (!isSeekMismatch(error)) throw error;
    log.warn(L.player.seekIndexOpenFailed({ track: o.label, error: describeStreamError(error) }));
    return { stream: await o.io.openChunkedStream(base) };
  }
}

/**
 * moov가 mdat 뒤에 있는 mp4. 파이프로는 moov를 찾은 뒤 mdat으로 돌아갈 수 없어 ffmpeg가 소리 없이 0으로 끝나므로, moov를 앞으로 옮긴 스트림을 만든다.
 * Range가 되면(검증값) moov를 따로 받아 mdat 내용을 청크 스트림으로 받는다. 안 되면 캐시하는 곡은 캐시를 기다리고(열기 실패로 던진다),
 * 캐시하지 않는 곡은 파일을 한 번 끝까지 받아 moov를 얻고 처음부터 다시 받는다(Media3가 Range 없는 서버에서 하는 것과 같다)
 */
async function openFaststart<R>(o: InputOptions<R>, read: { first: Readable; head: Buffer; url: string }, base: ChunkedOptions, at: { ftyp: { start: number; end: number }; mdat: { start: number; data: number; end: number } }): Promise<OpenedStream> {
  const { first, head } = read;
  if (base.ifRange) {
    const seek = await o.io.seekDirect({ url: base.url, head, totalBytes: base.totalBytes, startMs: o.startMs, chunkBytes: base.chunkSize, ifRange: base.ifRange, fetchImpl: base.fetchImpl!, fromStart: true });
    if (seek.ok) {
      first.destroy();
      const stream = await o.io.openChunkedStream({ ...base, startByte: seek.layout.startByte, endByte: seek.layout.endByte });
      log.debug(L.player.moovAtEndRelocated({ track: o.label }));
      return Object.assign(withLead(stream, seek.layout.head, 0), { startedAtMs: 0 });
    }
    log.debug(L.player.moovAtEndRangeUnused({ track: o.label, reason: asText(seek.why) }));
  }
  first.destroy();
  if (o.download) throw codedError("stream-failed", L.player.moovAtEndNeedsCache());
  log.warn(L.player.moovAtEndReread({ track: o.label }));
  return rereadFaststart(o, read.url, base.totalBytes, at);
}

/** 상자 헤더의 크기(64비트 크기 포함). 헤더를 다 받기 전이면 null */
function moovSizeOf(b: Buffer): number | null {
  if (b.length < 8) return null;
  const size = b.readUInt32BE(0);
  if (size !== 1) return size;
  return b.length >= 16 ? Number(b.readBigUInt64BE(8)) : null;
}

/** 상한(moov 16MB)까지 처음부터 받아 [ftyp], [mdat 헤더], [moov]를 모은다. mdat 내용은 읽고 버린다 */
async function scanMoov(body: Readable, at: { ftyp: { start: number; end: number }; mdat: { start: number; data: number; end: number } }): Promise<{ ftyp: Buffer; mdatHead: Buffer; moov: Buffer } | null> {
  const want = [
    { from: at.ftyp.start, to: at.ftyp.end },
    { from: at.mdat.start, to: at.mdat.data },
  ];
  const parts: Buffer[][] = [[], [], []];
  let moovEnd = Infinity;
  let pos = 0;
  try {
    for await (const chunk of body as AsyncIterable<Buffer>) {
      for (const [i, range] of want.entries()) if (pos < range.to && pos + chunk.length > range.from) parts[i].push(chunk.subarray(Math.max(0, range.from - pos), range.to - pos));
      if (pos + chunk.length > at.mdat.end) parts[2].push(chunk.subarray(Math.max(0, at.mdat.end - pos)));
      pos += chunk.length;
      if (moovEnd === Infinity) moovEnd = at.mdat.end + (moovSizeOf(Buffer.concat(parts[2])) ?? Infinity);
      if (moovEnd - at.mdat.end > MAX_MOOV_SCAN_BYTES) return null;
      if (pos >= moovEnd) break;
    }
  } finally {
    body.destroy();
  }
  const moov = Buffer.concat(parts[2]).subarray(0, moovEnd - at.mdat.end);
  return pos >= moovEnd ? { ftyp: Buffer.concat(parts[0]), mdatHead: Buffer.concat(parts[1]), moov } : null;
}

/** 범위 [from, to)만 내보낸다(앞은 읽고 버리고 뒤는 받지 않는다) */
function sliceOf(body: Readable, from: number, to: number): Readable {
  async function* parts() {
    let pos = 0;
    try {
      for await (const chunk of body as AsyncIterable<Buffer>) {
        const piece = chunk.subarray(Math.max(0, from - pos), Math.max(0, to - pos));
        pos += chunk.length;
        if (piece.length) yield piece;
        if (pos >= to) return;
      }
    } finally {
      body.destroy();
    }
  }
  return Readable.from(parts(), { objectMode: false });
}

/** Range 없이: 처음부터 끝까지 받아 moov를 얻고, 다시 처음부터 받아 moov를 앞으로 옮긴 헤더 뒤에 mdat 내용을 잇는다 */
async function rereadFaststart<R>(o: InputOptions<R>, url: string, totalBytes: number, at: { ftyp: { start: number; end: number }; mdat: { start: number; data: number; end: number } }): Promise<OpenedStream> {
  const open = () => o.io.directStream(url, { startMs: 0, liveOnly: o.liveOnly });
  const scanned = await scanMoov(await open(), at);
  if (!scanned) throw codedError("stream-failed", L.player.moovAtEndNotFound());
  const head = faststartHead(scanned.ftyp, scanned.moov, scanned.mdatHead, at.mdat.start, totalBytes);
  if (!Buffer.isBuffer(head)) throw codedError("stream-failed", head);
  const body = await open();
  // 두 응답이 같은 파일이라는 보장은 크기뿐이다(검증값이 없다)
  if (body.resumable?.totalBytes !== totalBytes) {
    body.destroy();
    throw codedError("stream-failed", L.player.moovAtEndChanged());
  }
  const payload: Readable & { stats?: undefined } = sliceOf(body, at.mdat.data, at.mdat.end);
  return Object.assign(withLead(payload, head, 0), { startedAtMs: 0 });
}

/**
 * 본문 앞 bytes 바이트를 읽고 되돌려 넣는다(본문은 그대로 이어 읽을 수 있다). ms 안에 다 오지 않으면 온 만큼.
 * 본문이 그 안에서 끝났으면 되돌릴 수 없어 읽은 것을 담은 새 본문을 반환한다
 */
async function peekHead(body: Readable, bytes: number, ms: number): Promise<{ head: Buffer; first: Readable }> {
  const parts: Buffer[] = [];
  let length = 0;
  const deadline = Date.now() + ms;
  while (length < bytes && !body.readableEnded && !body.destroyed && Date.now() < deadline) {
    const chunk = body.read() as Buffer | null;
    if (chunk) {
      parts.push(chunk);
      length += chunk.length;
      continue;
    }
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        for (const event of ["readable", "end", "error", "close"]) body.off(event, done);
        resolve();
      };
      const timer = setTimeout(done, deadline - Date.now());
      for (const event of ["readable", "end", "error", "close"]) body.once(event, done);
    });
  }
  const head = Buffer.concat(parts);
  if (body.readableEnded) return { head, first: Readable.from([head], { objectMode: false }) };
  if (head.length && !body.destroyed) body.unshift(head);
  return { head, first: body };
}

// 스트림이 열리지 않았다. 동시에 다운로드하던 캐시가 다운로드가 끝났거나 다운로드 중이면 그것을 쓴다. 없으면 원래 오류
async function cacheFallback(download: Download, streamError: unknown): Promise<string> {
  const file = download.filePath;
  if (fs.existsSync(file) && fs.statSync(file).size > 0) return file;
  const inFlight = download.wait(file);
  if (inFlight) {
    try {
      return await inFlight;
    } catch {
      // 다운로드 실패는 cache-download가 error로 남겼다. 원래 스트림 오류를 다시 던진다
    }
  }
  throw streamError;
}

function pipeResource<R>(o: InputOptions<R>, streamInfo: StreamInfo, audioStream: OpenedStream, hooks: Hooks): Opened<R> {
  // 스트림이 곡 중간부터 내보내면(세그먼트 스트림) 그 앞은 이미 건너뛰었다
  const startedAtMs = audioStream.startedAtMs ?? 0;
  const ffmpeg = o.io.spawnFfmpeg(buildFfmpegArgs({ seekMs: o.startMs - startedAtMs, inputSeekMs: audioStream.clock === "source" ? startedAtMs : 0, countSamples: audioStream.clock === "samples" }), "stream");
  // 입력을 닫아 ffmpeg가 0으로 끝나도 스트림이 깨졌으면 끝이 아니다. 오류와 덜 받은 채 끝남을 따로 적는다
  const kind = streamInfo.fragments ? L.player.inputSegments() : audioStream.stats ? L.player.inputChunked() : streamInfo.platform === "direct" ? L.player.inputDirect() : L.player.inputSingleGet();
  const health = new InputHealth(kind).watch(ffmpeg);

  // 소스를 교체할 수 있게 리소스 아래에 Splicer를 둔다. 스트림이 죽으면 AudioPlayer를
  // 거치지 않고 캐시 파일로 넘어가므로 공백이 들리지 않는다(onStreamLost).
  const playSource = new AudioSplicer(ffmpeg.stdout, { fadeMs: SWITCH_FADE_MS });

  const streamDetail = () => {
    const st = audioStream.stats?.();
    if (audioStream.describe) return audioStream.describe();
    return st ? L.player.chunkStreamDetail({ requests: st.requests, receivedBytes: st.received, totalBytes: st.totalBytes, idleSeconds: sec(st.idleMs), expiresInSeconds: st.expiresInS, startByte: st.startByte ?? 0, resuming: st.resuming ?? false }) : L.player.inputSingleGet();
  };
  health.detail = () => (audioStream.stats || audioStream.describe ? streamDetail() : null);
  // 끊기면 캐시 전환을 먼저 시도한다. 예약되면 청크 스트림은 이어받지 않고 받아 둔 데까지만 내보낸다
  hooks.interrupt = (err) => {
    log.debug(L.player.streamInterrupted({ error: describeStreamError(err), detail: streamDetail() }));
    return o.onStreamLost(playSource);
  };
  hooks.resumed = ({ attempts, downtimeMs, starvedMs }) => {
    const line = L.player.streamReconnected({ track: o.label, attempts, seconds: sec(downtimeMs) });
    if (starvedMs > 0) log.warn({ tags: ["retry"] }, L.player.streamReconnectedStarved({ reconnect: line, starvedSeconds: sec(starvedMs) }));
    else log.info({ tags: ["retry", "recovered"] }, line);
  };
  // 이어받기로도 못 살렸다. ffmpeg 입력을 닫아야 출력이 끝나 예약된 전환이나 Idle(→ 끊긴 위치부터 재개)로 넘어간다
  audioStream.on("error", (err: Error) => {
    log.debug(L.player.streamFailedUnrecoverable({ error: describeStreamError(err), detail: streamDetail() }));
    health.mark(L.player.inputStreamError({ error: describeStreamError(err) }));
    health.refused ??= refusedStatus(err);
    o.onStreamLost(playSource);
    if (!ffmpeg.stdin.destroyed && !ffmpeg.stdin.writableEnded) ffmpeg.stdin.end();
  });
  // ffmpeg가 끝나면 입력 스트림도 닫는다. .pipe 바깥이라 자동 정리 대상이 아니다.
  ffmpeg.once("exit", () => audioStream.destroy());
  audioStream.pipe(ffmpeg.stdin);
  // 캐시로 넘겨주기로 한 청크 스트림은 받은 데까지만 내보내고 끝난다. 전체 크기를 아는 스트림만 구분할 수 있다
  audioStream.once("end", () => {
    // 라디오 응답은 길이가 없어 연결이 끊겨도 Node가 정상 종료로 알린다. 다시 열어 봐야 방송이 끝났는지 안다
    if (audioStream.endless) health.mark(L.player.inputRadioClosed());
    const st = audioStream.stats?.();
    if (st && st.received < (st.endByte ?? st.totalBytes)) health.mark(L.player.inputEndedShort({ receivedBytes: st.received, totalBytes: st.endByte ?? st.totalBytes }));
  });
  // pipe 뒤에 붙인다. 먼저 붙이면 흐르기 시작한 데이터가 목적지 없이 버려진다
  audioStream.on("data", () => o.onProgress());

  // 직접 링크는 끝과 크기를 알 때만 동시에 다운로드한다(openPipe)
  const direct = streamInfo.platform === "direct";
  const downloading = Boolean(o.download) && (!direct || Boolean(audioStream.bounded));
  const facts: PathFacts = { kind: "pipe", live: Boolean(audioStream.live) || o.transport.live, bounded: direct ? Boolean(audioStream.bounded) : null, sizeBytes: audioStream.stats?.().totalBytes ?? null, downloading, cacheFile: null };
  return { ...resourceOf(o, playSource, facts), cacheFile: null, health, newestPart: audioStream.newestPart };
}

export { openInput };
