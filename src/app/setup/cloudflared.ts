// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 터널 프로그램(cloudflared) 다운로드. 첫 설정에서 다른 기기를 골랐을 때만 최신 버전을 받아 한 번 쓰고 지운다.
// 버전을 고정하지 않으므로 Cloudflare의 서명으로 확인한다. 서명이 맞지 않으면 실행하지 않는다.
// Linux는 고정한 키로 패키지 저장소 색인의 OpenPGP 서명을, Windows와 macOS는 실행 파일의 코드 서명을 본다

import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { toolEnv } from "../../config/tool-env.ts";
import { fileInDeb } from "../../infra/deb.ts";
import { httpFor, reasonOf } from "../../infra/http.ts";
import { L } from "../../infra/log/text.ts";
import { logTextError, type LogText } from "../../infra/log/log-text.ts";
import { fileInTarGz } from "../../infra/tar.ts";
import { pinnedKey, verifySignedText } from "../../infra/openpgp.ts";
import { PROJECT } from "../../infra/project-paths.ts";

const PACKAGES = "https://pkg.cloudflare.com/cloudflared";
const RELEASE = "https://github.com/cloudflare/cloudflared/releases/latest/download";
const SIGNING_FINGERPRINT = "CC94 B39C 77AE 7342 A68B 8962 8A68 2D30 8D4E 5E73";
const SIGNING_KEY = path.join(PROJECT.data, "cloudflare-signing-key.asc");
const SIGNER = "Cloudflare, Inc.";
/** Node의 아키텍처 이름 → 패키지 저장소의 이름 */
const LINUX_ARCH: Partial<Record<string, string>> = { x64: "amd64", arm64: "arm64", arm: "armhf" };
/** Node의 아키텍처 이름 → macOS 릴리스 파일의 이름 */
const MAC_ARCH: Partial<Record<string, string>> = { x64: "amd64", arm64: "arm64" };
/** macOS의 codesign에 요구하는 조건: Apple이 발급한 Developer ID 인증서로 서명했고 팀이 Cloudflare다 */
const MAC_REQUIREMENT = ["anchor apple generic", "certificate 1[field.1.2.840.113635.100.6.2.6] exists", "certificate leaf[field.1.2.840.113635.100.6.1.13] exists", 'certificate leaf[subject.OU] = "68WVV388M8"'].join(" and ");

/** 받는 파일의 크기 상한. 색인과 실행 파일(2026년 말 Windows 56MB, Linux 패키지와 macOS 압축 파일 20MB) */
const INDEX_MAX = 256 * 1024;
const PROGRAM_MAX = 200 * 1024 * 1024;
const TOTAL_MS = 15 * 60_000;
/** 코드 서명 확인의 제한 시간. 운영체제가 인증서 폐기 목록을 받아 올 수 있다 */
const SIGNATURE_MS = 60_000;

const packages = httpFor("cloudflare");
const github = httpFor("github");
const run = promisify(execFile);

/** 이 기기에서 받아 확인할 수 있는가. Windows의 arm64는 x64 프로그램을 실행한다 */
const hasCloudflared = (platform: NodeJS.Platform = process.platform, arch: string = process.arch) => platform === "win32" || (platform === "linux" && arch in LINUX_ARCH) || (platform === "darwin" && arch in MAC_ARCH);

type Fetching = { signal: AbortSignal; onProgress?: (ratio: number) => void };

async function download(http: typeof github, url: string, max: number, { signal, onProgress }: Fetching): Promise<Buffer> {
  const file = path.posix.basename(new URL(url).pathname);
  const failed = (error: string | LogText) => logTextError(L.config.tunnelDownloadFailed({ file, error }));
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    const res = await http.fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(TOTAL_MS)]) });
    if (!res.ok || !res.body) throw failed(`HTTP ${res.status}`);
    const total = Number(res.headers.get("content-length"));
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > max) throw failed(L.config.tunnelFileTooBig({ bytes: max }));
      chunks.push(chunk);
      if (total > 0) onProgress?.(Math.min(size / total, 1));
    }
  } catch (error) {
    throw error instanceof Error && "logText" in error ? error : failed(reasonOf(error));
  }
  return Buffer.concat(chunks);
}

const sha256 = (data: Buffer) => crypto.createHash("sha256").update(data).digest("hex");
function sameSum(data: Buffer, want: string | undefined, file: string) {
  if (!want || sha256(data) !== want) throw logTextError(L.config.tunnelSumMismatch({ file }));
}

/** 색인(InRelease)의 SHA256 절에서 그 파일의 값 */
function indexedSum(index: string, file: string): string | undefined {
  const section = /^SHA256:\n((?: .*(?:\n|$))+)/m.exec(index)?.[1] ?? "";
  return section
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .find((parts) => parts[2] === file)?.[0];
}

/** 색인의 서명 → 색인에 적힌 Packages의 SHA-256 → Packages에 적힌 패키지의 SHA-256을 차례로 확인한다 */
async function fromPackages(arch: string, fetching: Fetching): Promise<Buffer> {
  const base = `${PACKAGES}/dists/any`;
  const list = `main/binary-${arch}/Packages`;
  const quiet = { signal: fetching.signal };
  const signed = await download(packages, `${base}/InRelease`, INDEX_MAX, quiet);
  const index = verifySignedText(signed.toString("utf8"), pinnedKey(fs.readFileSync(SIGNING_KEY, "utf8"), SIGNING_FINGERPRINT));
  const packed = await download(packages, `${base}/${list}`, INDEX_MAX, quiet);
  sameSum(packed, indexedSum(index, list), "Packages");
  const fields = new Map(
    packed
      .toString("utf8")
      .split("\n\n")[0]
      .split("\n")
      .map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()]),
  );
  const file = fields.get("Filename") ?? "";
  if (fields.get("Package") !== "cloudflared" || !/^pool\/[\w./-]+\.deb$/.test(file) || file.includes("..")) throw logTextError(L.config.tunnelSumMismatch({ file: "Packages" }));
  const deb = await download(packages, `${PACKAGES}/${file}`, PROGRAM_MAX, fetching);
  sameSum(deb, fields.get("SHA256"), path.posix.basename(file));
  return fileInDeb(deb, "/usr/bin/cloudflared");
}

/** 릴리스의 압축 파일에서 실행 파일을 꺼낸다 */
async function fromMacArchive(arch: string, fetching: Fetching): Promise<Buffer> {
  const name = `cloudflared-darwin-${arch}.tgz`;
  const program = fileInTarGz(await download(github, `${RELEASE}/${name}`, PROGRAM_MAX, fetching), "/cloudflared");
  if (!program) throw logTextError(L.zip.tarBroken({ file: name }));
  return program;
}

/** codesign이 끝까지 실행됐으면 종료 코드와 출력(stderr에 쓴다). 실행하지 못했거나 제한 시간을 넘기면 예외를 던진다 */
async function codesign(args: string[], signal: AbortSignal): Promise<{ ok: boolean; said: string }> {
  try {
    const { stderr } = await run("/usr/bin/codesign", args, { env: toolEnv(), signal, timeout: SIGNATURE_MS });
    return { ok: true, said: stderr };
  } catch (error) {
    const { code, stderr } = error as { code?: unknown; stderr?: string };
    if (typeof code !== "number") throw error;
    return { ok: false, said: stderr ?? "" };
  }
}

async function checkMacSignature(file: string, signal: AbortSignal): Promise<void> {
  const { ok, said } = await codesign(["--verify", "--strict", `-R=${MAC_REQUIREMENT}`, file], signal);
  if (ok) return;
  const shown = await codesign(["--display", "--verbose=2", file], signal);
  throw logTextError(L.config.tunnelSignatureWrong({ status: said.split("\n")[0].replace(`${file}: `, ""), signer: /^Authority=(.+)$/m.exec(shown.said)?.[1] ?? null }));
}

async function checkWindowsSignature(file: string, signal: AbortSignal): Promise<void> {
  const script = "$s = Get-AuthenticodeSignature -LiteralPath $env:SIGNED_FILE; $n = if ($s.SignerCertificate) { $s.SignerCertificate.GetNameInfo('SimpleName', $false) }; [Console]::Out.Write(\"$($s.Status)|$n\")";
  const env: NodeJS.ProcessEnv = { ...toolEnv(), SIGNED_FILE: file };
  // PowerShell 7에서 봇을 실행하면 그 모듈 경로를 물려받은 Windows PowerShell이 서명 확인 모듈을 불러오지 못한다
  for (const name of Object.keys(env)) if (name.toUpperCase() === "PSMODULEPATH") delete env[name];
  const { stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { env, signal, timeout: SIGNATURE_MS, windowsHide: true });
  const [status, signer] = stdout.split("|");
  if (status !== "Valid" || signer !== SIGNER) throw logTextError(L.config.tunnelSignatureWrong({ status, signer: signer || null }));
}

/** 운영체제에 코드 서명을 확인시킨다. 유효하지 않거나 서명자가 Cloudflare가 아니면 예외를 던진다 */
const checkCodeSignature = (file: string, signal: AbortSignal, platform: NodeJS.Platform = process.platform) => (platform === "darwin" ? checkMacSignature(file, signal) : checkWindowsSignature(file, signal));

function programOf(platform: NodeJS.Platform, arch: string, fetching: Fetching): Promise<Buffer> {
  if (platform === "win32") return download(github, `${RELEASE}/cloudflared-windows-amd64.exe`, PROGRAM_MAX, fetching);
  if (platform === "darwin") return fromMacArchive(MAC_ARCH[arch] ?? arch, fetching);
  return fromPackages(LINUX_ARCH[arch] ?? arch, fetching);
}

/**
 * dir에 받아 확인하고 실행 파일의 경로와 서명자를 반환한다. 받지 못했거나 서명이 맞지 않으면 예외를 던진다.
 * dir의 앞선 내용은 지운다. 다 쓴 뒤에 지우는 것은 호출하는 쪽이 한다
 */
async function fetchCloudflared(dir: string, fetching: Fetching, platform: NodeJS.Platform = process.platform, arch: string = process.arch): Promise<{ file: string; signer: string }> {
  const program = await programOf(platform, arch, fetching);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, platform === "win32" ? "cloudflared.exe" : "cloudflared");
  fs.writeFileSync(file, program, { mode: 0o700 });
  if (platform !== "linux") await checkCodeSignature(file, fetching.signal, platform);
  return { file, signer: SIGNER };
}

/** 테스트가 가짜 전송을 넣는다. null이면 진짜 fetch */
function useFetch(fake: typeof fetch | null) {
  packages.useFetch(fake);
  github.useFetch(fake);
}

export { hasCloudflared, fetchCloudflared, checkCodeSignature, useFetch };
