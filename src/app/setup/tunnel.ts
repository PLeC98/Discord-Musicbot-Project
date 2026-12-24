// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 설정 서버를 다른 기기에서 여는 임시 터널(Cloudflare Quick Tunnel). 계정 없이 무작위 이름의 HTTPS 주소가 생기고, 프로그램이 끝나면 주소도 없어진다

import { spawn, type ChildProcess } from "node:child_process";
import dns from "node:dns/promises";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { setTimeout as wait } from "node:timers/promises";
import { toolEnv } from "../../config/tool-env.ts";
import { L } from "../../infra/log/text.ts";
import { logTextError } from "../../infra/log/log-text.ts";
import * as processRegistry from "../../infra/process-registry.ts";
import { PROJECT } from "../../infra/project-paths.ts";
import { fetchCloudflared, hasCloudflared } from "./cloudflared.ts";

/** 터널이 이 시간(ms) 안에 열리지 않으면 실패로 본다 */
const OPEN_MS = 60_000;
/** 터널의 이름이 DNS에 등록되기를 기다리는 상한과 확인하는 간격(ms). 보통 바로 등록되지만 Cloudflare가 밀리면 10분 넘게 걸린다 */
const NAMED_MS = 15 * 60_000;
const NAMED_GAP_MS = 3000;
/** DNS 서버가 답하지 않는 것이 이만큼 이어지면 확인할 수 없는 망으로 보고 더 기다리지 않는다 */
const SILENT_MAX = 3;
/** 강제 종료한 프로그램이 끝나기를 기다리는 상한(ms). 끝나야 Windows에서 실행 파일을 지울 수 있다 */
const EXIT_MS = 5000;

/** 무작위 이름은 낱말을 -로 이은 것이다. 오류 줄에 나오는 api.trycloudflare.com은 아니다 */
const HOST = /https:\/\/([a-z0-9]+(?:-[a-z0-9]+)+\.trycloudflare\.com)\b/;
const REGISTERED = /Registered tunnel connection/;
/** cloudflared의 로그 한 줄: 시각, 단계, 글 */
const FAILURE = /^\S+ (?:ERR|FTL) (.+)$/;

/** host: 터널의 호스트 이름, lost: 열린 뒤에 프로그램이 끝나면 끝난다, close: 두 번 호출해도 된다 */
type OpenTunnel = { host: string; lost: Promise<void>; close(): Promise<void> };

/** 바깥 경계. 테스트는 가짜를 넘긴다 */
type TunnelIo = { available(): boolean; fetch: typeof fetchCloudflared; run(file: string, args: string[]): ChildProcess; dir: string; openMs: number; isNamed: typeof isNamed; namedGapMs: number };

function runCloudflared(file: string, args: string[]): ChildProcess {
  // TUNNEL_로 시작하는 환경 변수는 cloudflared의 설정이다. 이 기기에서 따로 쓰는 터널의 토큰이나 주소가 섞이지 않게 뺀다
  const env = Object.fromEntries(Object.entries(toolEnv()).filter(([name]) => !name.toUpperCase().startsWith("TUNNEL_")));
  return spawn(file, args, { env, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
}

const TUNNEL_ZONE = "trycloudflare.com";
/**
 * 그 이름이 DNS에 등록됐는지 확인한다. DNS 서버가 답하지 않으면 null.
 * 이 기기의 DNS 대신 Cloudflare의 권한 서버에 묻는다: 등록되기 전에 물으면 공유기가 그 주소를 없는 이름으로 기억해, 등록된 뒤에도 같은 집의 휴대폰이 한동안 열지 못한다
 */
async function isNamed(host: string): Promise<boolean | null> {
  try {
    const servers = await dns.resolveNs(TUNNEL_ZONE);
    const resolver = new dns.Resolver({ timeout: 3000, tries: 1 });
    resolver.setServers((await Promise.all(servers.map((name) => dns.resolve4(name)))).flat());
    return (await resolver.resolve4(host)).length > 0;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return code === "ENOTFOUND" || code === "ENODATA" ? false : null;
  }
}

const REAL_TUNNEL: TunnelIo = { available: () => hasCloudflared(), fetch: fetchCloudflared, run: runCloudflared, dir: path.join(PROJECT.vendor, "cloudflared"), openMs: OPEN_MS, isNamed, namedGapMs: NAMED_GAP_MS };

/** onVerified: 서명을 확인했다, onOpen: 터널은 열렸고 이름이 등록되기를 기다린다, signal: 취소하면 받기를 멈추고 프로그램을 끝낸다 */
type Opening = { signal: AbortSignal; onProgress?: (ratio: number) => void; onVerified?: (signer: string) => void; onOpen?: () => void };

/**
 * 프로그램을 받아 확인하고 이 기기의 port로 이어지는 터널을 연다. 주소를 열 수 있게 되면 끝난다. 못 열면 받은 것을 지우고 예외를 던진다
 */
async function openTunnel(port: number, { signal, onProgress, onVerified, onOpen }: Opening, io: TunnelIo = REAL_TUNNEL): Promise<OpenTunnel> {
  const clean = () => fs.rmSync(io.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  let child: ChildProcess | null = null;
  const exited = Promise.withResolvers<string>();
  const close = async () => {
    if (child) {
      processRegistry.kill(child);
      await Promise.race([exited.promise, new Promise((resolve) => setTimeout(resolve, EXIT_MS).unref())]);
    }
    clean();
  };
  try {
    const { file, signer } = await io.fetch(io.dir, { signal, onProgress });
    signal.throwIfAborted();
    onVerified?.(signer);
    // 사용자 폴더의 cloudflared 설정을 읽지 않게 빈 설정을 준다
    const settings = path.join(io.dir, "config.yml");
    fs.writeFileSync(settings, "{}\n");
    // http2: 기본값(QUIC)은 UDP 포트를 열어 Windows 방화벽이 허용할지 묻는 창을 띄운다
    child = io.run(file, ["tunnel", "--no-autoupdate", "--config", settings, "--protocol", "http2", "--metrics", "127.0.0.1:0", "--url", `http://127.0.0.1:${port}`]);
    const unregister = processRegistry.register(child, "cloudflared");
    const finish = (code: string) => {
      unregister();
      exited.resolve(code);
    };
    child.once("exit", (code, killed) => finish(String(code ?? killed)));
    child.once("error", (error) => finish(String((error as NodeJS.ErrnoException).code ?? error.name)));
    const host = await hostOf(child, exited.promise, signal, io.openMs);
    onOpen?.();
    await untilNamed(host, exited.promise, signal, io);
    return { host, lost: exited.promise.then(() => undefined), close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** 이름이 등록될 때까지 기다린다. 확인할 수 없는 망이면 등록된 것으로 본다 */
async function untilNamed(host: string, exited: Promise<string>, signal: AbortSignal, { isNamed, namedGapMs }: TunnelIo): Promise<void> {
  let gone: string | null = null;
  void exited.then((code) => (gone = code));
  const until = performance.now() + NAMED_MS;
  for (let silent = 0; silent < SILENT_MAX;) {
    const named = await isNamed(host);
    if (gone !== null) throw logTextError(L.config.tunnelExited({ code: gone, last: null }));
    if (named) return;
    silent = named === null ? silent + 1 : 0;
    if (performance.now() > until) throw logTextError(L.config.tunnelNotNamed({ minutes: NAMED_MS / 60_000 }));
    await wait(namedGapMs, undefined, { signal });
  }
}

/** 터널의 이름이 정해지고 Cloudflare에 연결될 때까지 기다린다 */
function hostOf(child: ChildProcess, exited: Promise<string>, signal: AbortSignal, openMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let host: string | null = null;
    let last: string | null = null;
    const timer = setTimeout(() => reject(logTextError(L.config.tunnelTimeout({ seconds: openMs / 1000, last }))), openMs);
    signal.addEventListener("abort", () => reject(signal.reason as Error), { once: true });
    void exited.then((code) => {
      clearTimeout(timer);
      reject(logTextError(L.config.tunnelExited({ code, last })));
    });
    // 이어지는 줄도 계속 읽는다. 읽지 않으면 파이프가 차서 프로그램이 멈춘다
    readline.createInterface({ input: child.stderr! }).on("line", (line) => {
      host ??= HOST.exec(line)?.[1] ?? null;
      last = FAILURE.exec(line)?.[1] ?? last;
      if (!host || !REGISTERED.test(line)) return;
      clearTimeout(timer);
      resolve(host);
    });
  });
}

export { openTunnel, REAL_TUNNEL };
export type { OpenTunnel, TunnelIo };
