// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 폴더마다 프로세스 하나. 같은 폴더에서 봇이 둘 뜨면 DB, 토큰, 자식 프로세스 기록을 동시에 써서 서로 덮어쓰고 같은 명령에 두 번 응답한다.
// 그 폴더의 잠금 파일(.instance.lock, SQLite)에 배타적 트랜잭션을 쥔 채 연결을 열어 둔다. SQLite 잠금은 OS 파일 잠금(fcntl, LockFileEx)이라
// 프로세스가 어떻게 끝나든 커널이 놓고, 아이노드에 걸리므로 같은 볼륨을 보는 다른 컨테이너의 프로세스도 막는다(네트워크 네임스페이스와 상관없다).
// 잠금 파일은 지우거나 교체하지 않는다. 같은 프로세스에서 다른 SQLite 라이브러리(better-sqlite3)로 열지 않는다(fcntl 잠금은 같은 프로세스의
// 파일 디스크립터 중 하나만 닫혀도 풀린다). 설치 전 확인(scripts/check-bot-stopped)이 node_modules 없이 호출하므로 Node 기본 모듈만 쓴다

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { L } from "./log/text.ts";

/** 잠금 파일과 쥔 프로세스 정보 파일의 이름. 폴더를 비우는 곳(봇 전체 초기화)도 이 둘은 지우지 않는다 */
const LOCK_FILES = [".instance.lock", ".instance.json"] as const;
const [LOCK_FILE, HOLDER_FILE] = LOCK_FILES;

// SQLite 결과 코드 SQLITE_BUSY: 다른 연결이 잠금을 쥐고 있다
const SQLITE_BUSY = 5;

/** 봇이 적는 작업 이름. 스크립트는 자기 파일 경로(scripts/<이름>.ts)를 적는다 */
const BOT_TASK = "bot";

/**
 * 잠금을 쥐지 못했을 때 그 잠금을 쥔 프로세스. holder: 같은 호스트면 그 pid, elsewhere: 다른 호스트(컨테이너)면 호스트 이름, task: 쥔 쪽이 적은 작업 이름.
 * 정보 파일은 참고용이다(쥔 직후 적으므로 잠깐 이전 프로세스의 것일 수 있다). 읽지 못하면 셋 다 null
 */
type Held = { ok: true; release(): Promise<void> } | { ok: false; holder: number | null; elsewhere: string | null; task: string | null };

type Holder = Omit<Extract<Held, { ok: false }>, "ok">;

// 잠금을 쥔 연결. 참조가 사라져 GC가 연결을 닫으면 잠금이 풀리므로 놓을 때까지 여기 둔다
const open = new Set<DatabaseSync>();

const UNKNOWN: Holder = { holder: null, elsewhere: null, task: null };

function holderOf(dir: string): Holder {
  try {
    const { pid, host, task } = JSON.parse(fs.readFileSync(path.join(dir, HOLDER_FILE), "utf8")) as { pid?: unknown; host?: unknown; task?: unknown };
    if (!Number.isInteger(pid) || typeof host !== "string") return UNKNOWN;
    const named = typeof task === "string" ? task : null;
    return host === os.hostname() ? { holder: pid as number, elsewhere: null, task: named } : { holder: null, elsewhere: host, task: named };
  } catch {
    // 아직 적지 않았거나 다른 프로세스가 적는 중이다. 모름(null)으로 반환한다
    return UNKNOWN;
  }
}

/** 쥔 쪽이 봇인가. 작업 이름을 모르면 null */
const heldByBot = (held: Holder): boolean | null => (held.task === null ? null : held.task === BOT_TASK);

/** 거절 문구의 holder 값: 잠금을 쥔 쪽의 작업 이름과 PID 또는 호스트 */
const holderText = (held: Holder) => L.core.lockHolder({ task: held.task, pid: held.holder, host: held.elsewhere });

function noteHolder(dir: string, task: string | null) {
  const file = path.join(dir, HOLDER_FILE);
  // 잠금을 쥔 프로세스만 적으므로 파일 이름이 겹치지 않는다
  const part = `${file}.part`;
  fs.writeFileSync(part, JSON.stringify({ pid: process.pid, host: os.hostname(), task, startedAt: Date.now() }));
  fs.renameSync(part, file);
}

/**
 * 이 폴더의 잠금을 쥔다(폴더가 없으면 만든다). 다른 프로세스가 쥐고 있으면 기다리지 않고 ok: false를 반환한다.
 * task: 이 프로세스의 작업 이름(BOT_TASK나 스크립트 경로). 잠금을 얻지 못한 다른 프로세스의 거절 문구에 보인다. 쥔 잠금은 프로세스가 끝날 때 OS가 놓는다.
 * release는 테스트, 정상 종료, 잠깐만 쥐는 곳이 먼저 놓을 때 쓴다
 */
async function acquireInstanceLock(dir: string, task: string | null = null): Promise<Held> {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, LOCK_FILE), { timeout: 0 });
  try {
    // 이 파일에는 아무것도 쓰지 않으므로 저널은 메모리에 둔다. 디스크 저널을 쓰면 쥐는 동안 곁 파일(-journal)이 남는다
    db.prepare("PRAGMA journal_mode = MEMORY").get();
    db.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    db.close();
    if ((error as { errcode?: number }).errcode === SQLITE_BUSY) return { ok: false, ...holderOf(dir) };
    throw error;
  }
  open.add(db);
  try {
    noteHolder(dir, task);
  } catch {
    // 정보 파일은 거절 로그의 참고용일 뿐이다. 못 적어도 잠금은 쥔 상태다
  }
  return {
    ok: true,
    release: async () => {
      if (!open.delete(db)) return;
      db.close();
    },
  };
}

export { acquireInstanceLock, heldByBot, holderText, BOT_TASK, LOCK_FILES };
export type { Held };
