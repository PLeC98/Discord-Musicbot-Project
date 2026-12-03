// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import { ffmpegPath } from "./path.ts";
import { toolEnv } from "../../config/tool-env.ts";
import { AUDIO_FORMATS, inputFilter } from "./input-filter.ts";
import * as procRegistry from "../../infra/process-registry.ts";
import logger from "../../infra/log/logger.ts";
import { messageOf } from "../../rules/error-kind.ts";
import { exitText, exitVerdict } from "./exit.ts";
import { L } from "../../infra/log/text.ts";
const log = logger.child({ category: "ffmpeg" });

// 소리를 내는 ffmpeg(playback-input, 갭리스 전환)
const PLAYING = new Set(["stream", "playback", "switch"]);

/**
 * ffmpeg 자식 프로세스를 실행한다.
 *
 * prism.FFmpeg는 쓰지 않는다(prism-media@1.3.5). `command` 옵션을 무시하고 자체 탐색한 바이너리를
 * 쓰며, stderr를 비우지 않아 로그를 켜면 파이프 버퍼가 차서 멈추고, `'close'`가 Duplex로 가
 * 프로세스 종료와 어긋난다.
 *
 * @param {string[]} args 완전한 ffmpeg 인자. 출력 대상까지 호출부가 지정한다.
 *   재생은 `pipe:1`, 검사는 `-f null -`이라 여기서 임의로 붙일 수 없다.
 * @param {string} label 로그, 레지스트리 표기용 ("stream" | "playback" | "switch" | "probe")
 * @param {{killOnStdoutClose?: boolean}} opts stdout이 닫히면 ffmpeg를 죽인다(기본 true). stdout을 읽지 않는 검사(probe)는 false
 */
function spawnFfmpeg(args: string[], label: string, { killOnStdoutClose = true }: { killOnStdoutClose?: boolean } = {}): ChildProcessWithoutNullStreams {
  const bin = ffmpegPath();
  const child = spawn(bin, args, { windowsHide: true, env: toolEnv() });

  // 봇이 강제 종료돼도 고아로 남지 않도록 등록(라이브 스트리밍은 알아서 끝나지 않는다).
  // 소리를 내는 것은 재생, 검사는 실행한 문맥의 작업(지금 곡, 다음 곡)
  const release = procRegistry.register(child, `ffmpeg:${label}`, { job: PLAYING.has(label) ? "play" : undefined });

  // stderr 끝 1000자를 모아 두기만 하고, 실패로 끝났을 때만 종료 줄에 함께 남긴다.
  let stderrTail = "";
  child.stderr.on("data", (chunk) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-1000);
  });
  child.stderr.on("error", () => {
    /* 종료 중 파이프 오류는 무시 */
  });

  // ffmpeg가 먼저 죽으면 stdin 쓰기가 EPIPE로 터진다. 잡지 않으면 uncaughtException이 된다.
  child.stdin.on("error", () => {
    /* 소비자 쪽에서 종료를 감지해 처리한다 */
  });

  // 소비자(@discordjs/voice)가 stdout을 파괴하면 ffmpeg는 write에서 막힌 채 남으므로 죽인다(prism의 _cleanup()이 하던 일).
  // stdout을 소비하지 않는 검사(probe)는 이 정리를 걸지 않는다(조기 종료 방지).
  // closedByUs: 우리가 손을 떼서 죽인 것인가. 끝까지 읽지 않은 stdout이 닫혔다면 닫은 쪽은 소비자, 즉 우리다
  // (스킵, 위치 이동, 갭리스 전환에서 옛 소스를 버릴 때). ffmpeg가 알아서 끝나도 close가 exit보다 먼저 올 수 있어
  // 프로세스가 살아 있는지만으로는 판별할 수 없다. 우리가 닫으면 ffmpeg는 파이프 쓰기가 실패해 알아서 죽는다(exit.ts)
  let closedByUs = false;
  if (killOnStdoutClose) {
    child.stdout.on("close", () => {
      if (child.stdout.readableEnded) return;
      closedByUs = true;
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    });
  }

  child.on("error", (err) => {
    release();
    log.error(L.ffmpeg.spawnFailed({ job: label, error: err.message, path: bin }));
  });

  child.on("exit", (code, signal) => {
    release();
    const detail = stderrTail.trim() ? `: ${stderrTail.trim()}` : "";
    const verdict = exitVerdict({ code, signal, closedByUs });
    if (verdict === "crash") log.error(L.ffmpeg.exitedAbnormally({ job: label, exit: exitText(code, signal), detailSuffix: detail }));
    else if (verdict === "cleanup") log.debug(L.ffmpeg.cleanupExited({ job: label, exit: exitText(code, signal) }));
    else if (verdict === "failed") log.warn(L.ffmpeg.exitedFailed({ job: label, exit: exitText(code, signal), closedByUs, detailSuffix: detail }));
  });

  return child;
}

type ProbeInfo = { durationSec: number | null; codec: string | null; bitrateKbps: number | null };

/**
 * ffmpeg가 파일을 열어 내놓는 안내문에서 우리가 쓰는 세 가지를 추출한다.
 * 파싱만 한다. 프로세스를 실행하지 않으므로 테스트가 실물 파일 없이 고정할 수 있다.
 *
 * 비트레이트는 스트림 줄에 적힌 값이 있으면 그쪽을 쓴다. `Duration:` 줄의 값은 컨테이너 전체지만
 * 오디오 전용 파일에서는 둘이 거의 같고 스트림 줄에 없는 형식도 많아 폴백으로 쓴다.
 */
function parseProbeOutput(text: unknown): ProbeInfo {
  const out: ProbeInfo = { durationSec: null, codec: null, bitrateKbps: null };
  const str = String(text || "");

  const dur = str.match(/Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (dur) {
    const sec = Number(dur[1]) * 3600 + Number(dur[2]) * 60 + parseFloat(dur[3]);
    // 헤더는 100분의 1초까지 적는다. 버리지 않는다(캐시 길이, 표시가 이 값을 쓴다)
    if (Number.isFinite(sec) && sec > 0) out.durationSec = Math.round(sec * 100) / 100;
  }

  const stream = str.match(/Audio:\s*([A-Za-z0-9_.-]+)([^\r\n]*)/);
  if (stream) {
    out.codec = stream[1].toLowerCase();
    const perStream = stream[2].match(/,\s*(\d+)\s*kb\/s/);
    if (perStream) out.bitrateKbps = Number(perStream[1]);
  }
  // 컨테이너 값은 영상이 섞여 있으면 오디오 비트레이트가 아니다. 모르는 채로 두는 편이 낫다.
  // 호출부가 "상한을 넘음"으로 보고 멀쩡한 opus를 다시 인코딩하기 때문이다.
  if (out.bitrateKbps === null && !/Stream #\d+:\d+[^\r\n]*:\s*Video:/.test(str)) {
    const container = str.match(/Duration:[^\r\n]*?bitrate:\s*(\d+)\s*kb\/s/);
    if (container) out.bitrateKbps = Number(container[1]);
  }
  if (out.bitrateKbps !== null && !(out.bitrateKbps > 0)) out.bitrateKbps = null;

  return out;
}

/**
 * 로컬 오디오 파일 안에 무엇이 들었는지 확인한다. 열지 못하면 전부 null.
 *
 * `-c copy -f null -`은 디코딩 없이 헤더만 읽어 금방 끝난다. 길이, 코덱, 비트레이트가
 * 한 번에 나오므로 따로 조회할 일이 없다.
 */
function probeAudio(file: string): Promise<ProbeInfo> {
  return new Promise((resolve) => {
    const unknown: ProbeInfo = { durationSec: null, codec: null, bitrateKbps: null };
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawnFfmpeg(["-hide_banner", ...inputFilter(AUDIO_FORMATS, "file"), "-i", file, "-c", "copy", "-f", "null", "-"], "probe", { killOnStdoutClose: false });
    } catch (error) {
      log.warn(L.ffmpeg.probeSpawnFailed({ file, error: messageOf(error) }));
      return resolve(unknown);
    }

    let out = "";
    // 필요한 것(길이, 스트림 줄)은 모두 앞쪽에 나온다. 앞 64KB만 둔다
    child.stderr.on("data", (chunk) => {
      if (out.length < 65536) out += chunk.toString();
    });
    child.on("error", () => resolve(unknown));
    child.on("exit", () => resolve(parseProbeOutput(out)));
  });
}

/**
 * 로컬 오디오 파일의 실제 길이(초). 알아낼 수 없으면 null.
 * 파일 크기로 추산한 길이는 VBR에서 양방향으로 크게 어긋나 쓰지 않는다. 길이는 다운로드해 둔 파일을 재서 얻는다.
 */
async function probeDurationSec(file: string): Promise<number | null> {
  return (await probeAudio(file)).durationSec;
}

export { spawnFfmpeg, probeAudio, probeDurationSec };
export const _internals = { parseProbeOutput };
export type { ProbeInfo };
