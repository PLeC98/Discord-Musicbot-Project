// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 끝까지 돌리는 ffmpeg 작업(테스트, 검사, 인코딩). 재생의 spawnFfmpeg와 달리 출력을 모아 끝난 코드와 함께 돌려준다.
// signal로 멈추고, timeoutMs를 넘거나 진행(-progress)이 stallMs 동안 멈추면 끊는다. 표준 오류는 끝의 64KB만 둔다(긴 인코딩의 경고가 쌓이지 않게). 줄마다 받으려면 onStderrLine.
// 실행한 것은 자식 프로세스 레지스트리에 올린다(봇이 갑자기 꺼져도 다음 기동에 치운다). bindCores면 CPU 선호도를 인코딩용 코어로 설정한다(infra/cpu-affinity)

import { spawn } from "node:child_process";
import { ffmpegPath } from "./path.ts";
import { toolEnv } from "../../config/tool-env.ts";
import * as procRegistry from "../../infra/process-registry.ts";
import { bindCommand, bindProcess } from "../../infra/cpu-affinity.ts";
import type { Job } from "../../infra/process-job.ts";
import { messageOf } from "../../rules/error-kind.ts";
import logger from "../../infra/log/logger.ts";
import { L } from "../../infra/log/text.ts";
const log = logger.child({ category: "ffmpeg" });

/** 남겨 둘 표준 오류의 끝 */
const STDERR_KEEP = 64 * 1024;
/** 진행을 받는 인자(-progress를 표준 오류로). stallMs를 쓰려면 인자에 있어야 한다(없으면 진행이 오지 않아 stallMs에 끊긴다) */
const PROGRESS_ARGS = ["-progress", "pipe:2", "-nostats"];

type FfmpegJob = {
  /** 표준 입력으로 줄 것 */
  input?: Buffer;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** 진행(-progress의 out_time_us)이 이만큼 늘지 않으면 끊는다. 느린 기기에서 길게 도는 인코딩은 끊지 않고 멈춘 것만 끊는다 */
  stallMs?: number;
  /** 표준 출력을 모으지 않는다(파일로 쓰는 일) */
  discardStdout?: boolean;
  onStderrLine?: (line: string) => void;
  /** 레지스트리에 적을 이름(ffmpeg:<label>)과 하는 일 */
  label?: string;
  job?: Job;
  /** CPU 선호도를 인코딩용 코어로 설정한다 */
  bindCores?: boolean;
  /** 봇에게 양보한다(낮은 우선순위, infra/process-priority) */
  lowPriority?: boolean;
};
/** 진행 감시: feed에 표준 오류 줄을 주면 out_time_us가 늘 때마다 다시 잰다. stallMs 동안 늘지 않으면 onStall */
function progressWatch(stallMs: number, onStall: () => void) {
  let last = -1;
  let timer = setTimeout(onStall, stallMs);
  return {
    feed(line: string) {
      const time = /^out_time_us=(\d+)/.exec(line);
      if (!time || Number(time[1]) <= last) return;
      last = Number(time[1]);
      clearTimeout(timer);
      timer = setTimeout(onStall, stallMs);
    },
    stop: () => clearTimeout(timer),
  };
}

/** 종료 코드(실행하지 못했거나 신호로 종료됐으면 null), 종료 신호, 모은 출력(텍스트, 바이트 그대로), 중단된 원인(취소, 시간 초과) */
type FfmpegResult = { code: number | null; signal: NodeJS.Signals | null; stdout: string; output: Buffer; stderr: string; aborted: boolean; timedOut: boolean };

/**
 * 작업 ffmpeg에 넘길 환경 변수(봇의 비밀값 환경 변수는 뺀다). 리눅스의 glibc는 스레드마다 메모리 아레나를 따로 만들어서, 스레드가 많은 인코더(SVT-AV1)를 돌리면 인코딩이 길어질수록 메모리 사용량이 는다.
 * 아레나를 하나로 제한하면 늘지 않고 속도는 그대로다. 운영자가 MALLOC_ARENA_MAX를 줬으면 그 값을 쓴다. glibc가 아닌 환경은 이 변수를 읽지 않는다
 */
const jobEnv = (platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = toolEnv()): NodeJS.ProcessEnv => (platform === "linux" ? { MALLOC_ARENA_MAX: "1", ...env } : env);

/** setTimeout이 받는 가장 긴 지연(ms, 32비트 부호 정수, 약 24.8일). 넘기면 Node가 1ms로 바꿔 곧바로 끊는다(긴 영상의 작업 시간 상한이 넘는다) */
const MAX_TIMER_MS = 2 ** 31 - 1;

function runFfmpeg(args: string[], { input, signal, timeoutMs, stallMs, discardStdout = false, onStderrLine, label = "job", job, bindCores = false, lowPriority = false }: FfmpegJob = {}): Promise<FfmpegResult> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve({ code: null, signal: null, stdout: "", output: Buffer.alloc(0), stderr: "", aborted: true, timedOut: false });
    let child;
    try {
      const command = { file: ffmpegPath(), args: ["-hide_banner", "-nostdin", ...args] };
      const { file, args: line } = bindCores ? bindCommand(command.file, command.args) : command;
      child = spawn(file, line, { windowsHide: true, stdio: [input ? "pipe" : "ignore", "pipe", "pipe"], env: jobEnv() });
    } catch (error) {
      return resolve({ code: null, signal: null, stdout: "", output: Buffer.alloc(0), stderr: String(error), aborted: false, timedOut: false });
    }
    if (bindCores) bindProcess(child.pid);
    const release = procRegistry.register(child, `ffmpeg:${label}`, { job, lowPriority });
    const chunks: Buffer[] = [];
    let stderr = "";
    let partial = "";
    let timedOut = false;
    const kill = () => child.kill("SIGKILL");
    const timer = timeoutMs ? setTimeout(() => ((timedOut = true), kill()), Math.min(timeoutMs, MAX_TIMER_MS)) : null;
    const watch = stallMs ? progressWatch(stallMs, () => ((timedOut = true), kill())) : null;
    signal?.addEventListener("abort", kill, { once: true });
    child.stdout?.on("data", (chunk: Buffer) => {
      if (!discardStdout) chunks.push(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      // -progress의 "키=값" 줄은 남기지 않는다(실패했을 때 끝 줄이 오류가 아니라 진행으로 채워진다)
      stderr = (stderr + text.replace(/^[a-z_]+=[^\n]*\n?/gm, "")).slice(-STDERR_KEEP);
      if (!onStderrLine && !watch) return;
      const lines = (partial + text).split(/\r\n|\r|\n/);
      partial = lines.pop() ?? "";
      for (const line of lines) {
        if (!line) continue;
        watch?.feed(line);
        onStderrLine?.(line);
      }
    });
    const done = (code: number | null, extra = "", ended: NodeJS.Signals | null = null) => {
      if (timer) clearTimeout(timer);
      watch?.stop();
      signal?.removeEventListener("abort", kill);
      release();
      const output = Buffer.concat(chunks);
      resolve({ code, signal: ended, stdout: output.toString("utf8"), output, stderr: stderr + extra, aborted: signal?.aborted ?? false, timedOut });
    };
    child.on("error", (error) => done(null, String(error)));
    child.on("close", (code, ended) => done(code, "", ended));
    if (input) {
      // ffmpeg가 입력을 다 읽기 전에 끝나면 쓰기가 EPIPE로 터진다. 끝난 코드, 표준 오류는 close가 넘긴다
      child.stdin?.on("error", (error) => log.trace(L.ffmpeg.inputWriteFailed({ job: label, error: messageOf(error) })));
      child.stdin?.end(input);
    }
  });
}

export { runFfmpeg, progressWatch, jobEnv, PROGRESS_ARGS, MAX_TIMER_MS };
export type { FfmpegJob, FfmpegResult };
