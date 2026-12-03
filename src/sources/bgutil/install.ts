// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// bgutil(POToken 공급자)을 목표 태그와 커밋으로 다운로드해 vendor/bgutil/<태그>-<받은 시각>/에 두고 state.json의 가리킴만 바꾼다. 쓰던 것은 이전 빌드로 남긴다.
// 임시 폴더에서 체크아웃, 설치, 빌드, 실행 테스트를 거친 뒤 잠금 안에서 버전 폴더로 옮기고 가리킴을 쓴다. 그 전에 실패하면 가리킴은 그대로다.
// 다운로드하고 빌드하는 몇 분 동안은 잠금을 쥐지 않는다(임시 폴더는 프로세스마다 따로다). 체크아웃, npm, tsc, 실행 테스트는 호출부가 넘긴다(테스트가 실제로 다운로드하지 않게)

import fs from "node:fs";
import path from "node:path";
import { rebuildTargets, rootInstallScripts } from "../../rules/bgutil-install.ts";
import { withLock } from "../../infra/folder-lock.ts";
import { renameRetry } from "../../infra/version-folders.ts";
import { EMPTY_STATE, readState, setAsideBroken, writeState, type BgutilBuild, type BgutilState } from "./state.ts";
import { ENTRY } from "./launch.ts";
import { L } from "../../infra/log/text.ts";
import { logTextError, type LogText } from "../../infra/log/log-text.ts";

/**
 * checkout: repoDir(아직 없는 경로)에 태그의 커밋을 받는다. npmCi, npmRebuild, tsc: serverDir에서 실행한다.
 * trial: serverDir의 서버를 띄워 expected 버전으로 응답하는지 본다. log: 진행 한 줄
 */
type InstallIo = {
  checkout(repoDir: string, tag: string, commit: string): Promise<void>;
  npmCi(serverDir: string): Promise<void>;
  npmRebuild(serverDir: string, names: string[]): Promise<void>;
  tsc(serverDir: string): Promise<void>;
  trial(serverDir: string, expected: string): Promise<{ ok: true } | { ok: false; reason: LogText }>;
  now(): number;
  pid: number;
  log(line: LogText): void;
};

/**
 * unchanged: 이미 그 태그와 커밋이다(다른 프로세스가 먼저 옮긴 경우 포함). installed: 받아서 가리킴을 바꿨다.
 * failed: 받거나 빌드하지 못했거나 실행 테스트를 통과하지 못했다(가리킴은 그대로). busy: 다른 프로세스가 폴더 잠금을 풀지 않았다. notes: 운영자에게 알릴 줄(깨진 기록을 옮긴 경우)
 */
type InstallOutcome = ({ kind: "unchanged"; tag: string; version: string } | { kind: "installed"; tag: string; version: string; from: string | null } | { kind: "failed"; tag: string; reason: string | LogText } | { kind: "busy"; holder: number | null }) & { notes: LogText[] };

/** 기록의 빌드가 이 태그와 커밋이고 실행 파일이 있으면 그 빌드, 아니면 null */
const sameBuild = (dir: string, build: BgutilBuild | null, tag: string, commit: string): BgutilBuild | null => (build && build.tag === tag && build.commit === commit && fs.existsSync(path.join(dir, build.folder, "server", ENTRY)) ? build : null);

/** 체크아웃한 server 폴더에서 설치, 빌드, 실행 테스트까지. 서버 버전을 반환한다. 실패하면 예외를 던진다 */
async function build(serverDir: string, io: InstallIo): Promise<string> {
  if (!fs.existsSync(serverDir)) throw logTextError(L.bgutil.serverFolderMissing());
  const pkg = JSON.parse(fs.readFileSync(path.join(serverDir, "package.json"), "utf8")) as { version?: unknown; scripts?: Record<string, unknown> };
  // npm ci --ignore-scripts가 건너뛰는 루트 설치 스크립트가 생겼으면 사람이 무엇을 하는지 본다
  const rootScripts = rootInstallScripts(pkg);
  if (rootScripts.length) throw logTextError(L.bgutil.rootInstallScripts({ scripts: rootScripts.join(", ") }));
  if (typeof pkg.version !== "string" || !pkg.version) throw logTextError(L.bgutil.serverVersionMissing());
  const targets = rebuildTargets(JSON.parse(fs.readFileSync(path.join(serverDir, "package-lock.json"), "utf8")));
  if (!targets.ok) throw logTextError(targets.why === "bad-name" ? L.bgutil.lockBadName({ key: targets.key }) : L.bgutil.lockDevOverlap({ names: targets.names.join(", ") }));
  const rebuild = targets.names;
  io.log(L.bgutil.stepNpmCi());
  await io.npmCi(serverDir);
  if (rebuild.length) {
    io.log(L.bgutil.stepRebuild({ names: rebuild.join(" ") }));
    await io.npmRebuild(serverDir, rebuild);
  }
  io.log(L.bgutil.stepTsc());
  await io.tsc(serverDir);
  io.log(L.bgutil.stepTrial({ version: pkg.version }));
  const tried = await io.trial(serverDir, pkg.version);
  if (!tried.ok) throw logTextError(L.bgutil.trialFailed({ reason: tried.reason }));
  return pkg.version;
}

/** 잠금 안에서 기록을 새로 읽고, 같은 것이 이미 있으면 버리고, 아니면 버전 폴더로 옮겨 가리킴을 쓴다 */
async function publish({ dir, tag, commit, version, repoDir, io, notes, force, lockWaitMs }: { dir: string; tag: string; commit: string; version: string; repoDir: string; io: InstallIo; notes: LogText[]; force: boolean; lockWaitMs?: number }): Promise<InstallOutcome> {
  const held = await withLock(
    dir,
    async (): Promise<InstallOutcome> => {
      const read = readState(dir);
      if (read.kind === "broken") {
        const aside = setAsideBroken(dir, io.now());
        notes.push(L.bgutil.stateSetAside({ error: read.error, file: path.basename(aside) }));
      }
      const state: BgutilState = read.kind === "ok" ? read.state : EMPTY_STATE;
      // 다운로드하는 사이 다른 프로세스가 같은 것을 먼저 옮겼다. 이전 빌드가 지금 빌드의 쌍둥이가 되지 않게 내 것을 버린다
      // --force는 같은 것이 있어도 새로 받으려는 것이라 대조하지 않는다
      const same = force ? null : sameBuild(dir, state.active, tag, commit);
      if (same) return { kind: "unchanged", tag, version: same.version, notes };
      const folder = `${tag}-${io.now()}`;
      if (!(await renameRetry(repoDir, path.join(dir, folder)))) return { kind: "failed", tag, reason: L.bgutil.publishRenameFailed(), notes };
      writeState(dir, { active: { folder, tag, commit, version }, previous: state.active ?? state.previous });
      return { kind: "installed", tag, version, from: state.active?.tag ?? null, notes };
    },
    lockWaitMs,
  );
  return held.ok ? held.value : { kind: "busy", holder: held.holder, notes };
}

/**
 * dir(vendor/bgutil)에 tag, commit을 받는다. tag는 isPlainTag, commit은 isCommitSha를 통과한 것이어야 한다.
 * force: 이미 그 태그와 커밋이어도 새 폴더에 다시 받는다(망가진 설치를 고칠 때). lockWaitMs: 옮길 때 다른 프로세스의 잠금을 기다리는 상한(테스트용, 기본 15분)
 */
async function installBgutil({ dir, tag, commit, force = false, io, lockWaitMs }: { dir: string; tag: string; commit: string; force?: boolean; io: InstallIo; lockWaitMs?: number }): Promise<InstallOutcome> {
  const notes: LogText[] = [];
  const read = readState(dir);
  const same = !force && read.kind === "ok" ? sameBuild(dir, read.state.active, tag, commit) : null;
  if (same) return { kind: "unchanged", tag, version: same.version, notes };
  const staging = path.join(dir, `.staging-${io.pid}-${io.now()}`);
  // checkoutPinned는 아직 없는 경로에 클론한다(있는데 .git이 없으면 거절한다)
  const repoDir = path.join(staging, "repo");
  try {
    fs.mkdirSync(staging, { recursive: true });
    io.log(L.bgutil.stepCheckout({ tag, commit: commit.slice(0, 12) }));
    await io.checkout(repoDir, tag, commit);
    const version = await build(path.join(repoDir, "server"), io);
    return await publish({ dir, tag, commit, version, repoDir, io, notes, force, lockWaitMs });
  } catch (error) {
    return { kind: "failed", tag, reason: (error as Error).message, notes };
  } finally {
    // 옮겼으면 빈 임시 폴더만 남고, 실패했으면 다운로드한 것(node_modules 포함)을 삭제한다. 삭제하지 못한 것은 봇의 기동 정리에 기댄다
    await fs.promises.rm(staging, { recursive: true, force: true, maxRetries: 2 }).catch(() => undefined);
  }
}

export { installBgutil };
export type { InstallIo, InstallOutcome };
