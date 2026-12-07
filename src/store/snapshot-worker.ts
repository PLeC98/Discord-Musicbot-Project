// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 스냅샷 파일 작업 워커. 사본을 검사하고, 지운 데이터를 사본에서도 지운다. better-sqlite3는 동기라 메인 스레드에서 돌리면 그동안 음성 프레임 타이머가 멈춘다.
// 메시지 하나에 일 하나를 하고 답한다. 오류는 메시지 글로 돌려준다(로그 문구는 메인이 변환한다)

import fs from "node:fs";
import { parentPort } from "node:worker_threads";
import Database from "better-sqlite3";
import { messageOf } from "../rules/error-kind.ts";
import { ERASED_EDITOR } from "../rules/listening.ts";

/** 검사 하나의 결과. detail: 실패면 검사 결과 첫 줄이나 여는 오류 */
type CheckResult = { file: string; ok: boolean; detail: string | null };
/** 사람별 개인 기록 설정: [사용자 id, 마지막 삭제 시각(없으면 null)] */
type PersonEntry = [string, number | null];
type GuildRow = { guild_id: string; enabled: number; deleted_at: number | null };
type JournalRow = { id: number; scope: string; owner: string; play_id: string | null; before: number | null };
/** 지운 계정: [사용자 id, 삭제 요청 시각]. 그 시각 전에 기록을 시작한 개인 기록과 만든 개인 리캡을 지운다 */
type AccountEntry = [string, number];
/** 사본에서 지울 근거. 메인이 지금 listening.db, users.db, 계정 삭제 큐에서 한 번 읽어 사본마다 같은 것을 넘긴다 */
type EraseSpec = { guilds: GuildRow[]; people: PersonEntry[]; journal: JournalRow[]; accounts: AccountEntry[] };
/**
 * 일. check: 파일마다 검사(full이면 integrity_check, 아니면 quick_check).
 * erase: 청취 기록 사본 file에서 spec대로 지운 결과를 작업 파일 out에 쓴다. 원본은 읽기만 한다.
 * eraseUsers: 사용자 데이터 사본 file에서 users(지운 계정의 사용자 id)의 행을 지운 결과를 out에 쓴다
 */
type SnapshotJob = { check: { files: string[]; full: boolean } } | { erase: { file: string; out: string; spec: EraseSpec } } | { eraseUsers: { file: string; out: string; users: string[] } };
/** erase가 돌려주는 값. removed: 지운 행 수(0이면 out을 만들지 않았다), problem: 검사나 대조에 걸렸으면 그 까닭(out은 지웠다) */
type EraseResult = { removed: number; problem: string | null };

function check(file: string, full: boolean): CheckResult {
  try {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      const first = db.pragma(full ? "integrity_check(1)" : "quick_check(1)", { simple: true });
      return first === "ok" ? { file, ok: true, detail: null } : { file, ok: false, detail: String(first) };
    } finally {
      db.close();
    }
  } catch (error) {
    return { file, ok: false, detail: messageOf(error) };
  }
}

// 메인의 정리(purgeStep, purgePersonalStep, purgeSavedRecaps)처럼 지우되, 기록된 삭제만 따른다: 서버의 끄기와 삭제 시각, 사람의 삭제 시각, 장부(골라 지운 재생, 보관 기간의 기준 시각, 모든 사람 초기화 owner "*").
// 메인과 달리 "설정이 없는 사람"을 지우지 않는다. users.db를 잃어 새로 만들면 모두가 설정이 없어 보이고, 사본은 그때 남은 마지막 사본이다.
// 규칙마다 지울 행의 rowid를 고르는 SELECT다. 원본에서는 세기만 하고 작업 파일에서 지운다
const ERASE: ReadonlyArray<{ table: string; rows: string }> = [
  { table: "plays", rows: `SELECT p.rowid FROM plays p JOIN temp.g g ON g.guild_id = p.guild_id WHERE g.enabled = 0 OR (g.deleted_at IS NOT NULL AND p.recorded_from < g.deleted_at)` },
  { table: "plays", rows: `SELECT p.rowid FROM plays p JOIN temp.j j ON j.scope = 'guild' AND j.owner = p.guild_id WHERE j.play_id = p.id OR p.started_at < j.before` },
  { table: "personal_plays", rows: `SELECT pp.rowid FROM personal_plays pp JOIN temp.u u ON u.user_id = pp.user_id WHERE pp.recorded_from < u.deleted_at` },
  { table: "personal_plays", rows: `SELECT pp.rowid FROM personal_plays pp JOIN temp.j j ON j.scope = 'user' AND (j.owner = pp.user_id OR j.owner = '*') WHERE j.play_id = pp.play_id OR pp.started_at < j.before` },
  { table: "saved_recaps", rows: `SELECT r.rowid FROM saved_recaps r JOIN temp.g g ON g.guild_id = r.owner WHERE r.scope = 'guild' AND (g.enabled = 0 OR g.deleted_at > r.created_at)` },
  // 저장된 리캡은 보관 기간이 원본을 지우기 전에 남긴 것이라 보관 기간 장부로는 지우지 않는다
  {
    table: "saved_recaps",
    rows: `SELECT r.rowid FROM saved_recaps r WHERE r.scope = 'user' AND (r.created_at < (SELECT deleted_at FROM temp.u u WHERE u.user_id = r.owner) OR EXISTS (SELECT 1 FROM temp.j j WHERE j.scope = 'user' AND j.owner = '*' AND r.created_at < j.before))`,
  },
  // 지운 계정: 삭제 요청 전에 기록을 시작한 개인 기록과 만든 개인 리캡(재가입 뒤의 것은 남긴다)
  { table: "personal_plays", rows: `SELECT pp.rowid FROM personal_plays pp JOIN temp.a a ON a.user_id = pp.user_id WHERE pp.recorded_from < a.before` },
  { table: "saved_recaps", rows: `SELECT r.rowid FROM saved_recaps r JOIN temp.a a ON a.user_id = r.owner WHERE r.scope = 'user' AND r.created_at < a.before` },
];

// 지운 계정이 고치거나 되돌린 곡 정보 수정: 행은 남기고 사용자 id 를 ERASED_EDITOR 로 바꾼다(삭제 요청 전의 것만). 사용자 id 칸과 그 시각 칸
const EDITORS: ReadonlyArray<{ column: string; at: string }> = [
  { column: "by", at: "at" },
  { column: "undone_by", at: "undone_at" },
];
const editorOf = ({ column, at }: { column: string; at: string }) => `EXISTS (SELECT 1 FROM temp.a a WHERE a.user_id = track_edits.${column} AND track_edits.${at} < a.before)`;

// 행이 줄어든 주인을 표마다 찾는다(orig는 원본, main은 작업 파일). 행이 줄 수 있는 주인은 기록된 삭제가 가리킨 주인뿐이다
const SHRUNK: ReadonlyArray<{ table: string; owner: string; allowed: string }> = [
  { table: "plays", owner: "guild_id", allowed: "SELECT guild_id FROM temp.g WHERE enabled = 0 OR deleted_at IS NOT NULL UNION SELECT owner FROM temp.j WHERE scope = 'guild'" },
  { table: "personal_plays", owner: "user_id", allowed: "SELECT user_id FROM temp.u WHERE deleted_at IS NOT NULL UNION SELECT owner FROM temp.j WHERE scope = 'user' UNION SELECT user_id FROM temp.a" },
  {
    table: "saved_recaps",
    owner: "scope || ':' || owner",
    allowed: "SELECT 'guild:' || guild_id FROM temp.g WHERE enabled = 0 OR deleted_at IS NOT NULL UNION SELECT 'user:' || user_id FROM temp.u WHERE deleted_at IS NOT NULL UNION SELECT 'user:' || owner FROM temp.j WHERE scope = 'user' UNION SELECT 'user:' || user_id FROM temp.a",
  },
];

// 지울 근거를 임시 표에 싣는다(원본을 읽기 전용으로 연 연결에서도 임시 표는 만들 수 있다)
function loadSpec(db: Database.Database, { guilds, people, journal, accounts }: EraseSpec) {
  db.exec(`CREATE TEMP TABLE g (guild_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, deleted_at INTEGER);
           CREATE TEMP TABLE u (user_id TEXT PRIMARY KEY, deleted_at INTEGER);
           CREATE TEMP TABLE j (scope TEXT NOT NULL, owner TEXT NOT NULL, play_id TEXT, before INTEGER);
           CREATE TEMP TABLE a (user_id TEXT PRIMARY KEY, before INTEGER NOT NULL)`);
  db.transaction(() => {
    const putGuild = db.prepare("INSERT INTO temp.g VALUES (?, ?, ?)");
    for (const g of guilds) putGuild.run(g.guild_id, g.enabled, g.deleted_at);
    const putPerson = db.prepare("INSERT INTO temp.u VALUES (?, ?)");
    for (const [userId, deletedAt] of people) putPerson.run(userId, deletedAt);
    const putJournal = db.prepare("INSERT INTO temp.j VALUES (?, ?, ?, ?)");
    for (const j of journal) putJournal.run(j.scope, j.owner, j.play_id, j.before);
    const putAccount = db.prepare("INSERT INTO temp.a VALUES (?, ?)");
    for (const [userId, before] of accounts) putAccount.run(userId, before);
  })();
}

const hasTable = (db: Database.Database, name: string) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

// 원본에서 지울 행을 센다(겹치는 규칙이 있어 rowid를 합쳐 센다)
function countTargets(db: Database.Database): number {
  let total = 0;
  for (const table of new Set(ERASE.map((rule) => rule.table))) {
    const rows = ERASE.filter((rule) => rule.table === table).map((rule) => rule.rows);
    total += db
      .prepare(`SELECT COUNT(*) FROM (${rows.join(" UNION ")})`)
      .pluck()
      .get() as number;
  }
  if (hasTable(db, "track_edits"))
    for (const editor of EDITORS)
      total += db
        .prepare(`SELECT COUNT(*) FROM track_edits WHERE ${editorOf(editor)}`)
        .pluck()
        .get() as number;
  return total;
}

/** 작업 파일(main)에서 행이 줄었는데 기록된 삭제가 가리키지 않은 주인. 원본을 orig로 붙이고 spec을 실은 연결이어야 한다 */
function strays(db: Database.Database): string[] {
  const out: string[] = [];
  for (const { table, owner, allowed } of SHRUNK) {
    const sql = `SELECT o.k FROM (SELECT ${owner} AS k, COUNT(*) AS c FROM orig.${table} GROUP BY k) o
                 LEFT JOIN (SELECT ${owner} AS k, COUNT(*) AS c FROM main.${table} GROUP BY k) n ON n.k = o.k
                 WHERE COALESCE(n.c, 0) < o.c AND o.k NOT IN (${allowed})`;
    // "모든 사람 초기화" 장부(owner *)가 있으면 개인 기록은 누구의 것이든 줄어들 수 있다
    const everyone = table !== "plays" && db.prepare("SELECT 1 FROM temp.j WHERE scope = 'user' AND owner = '*'").get();
    const found = db.prepare(sql).pluck().all() as string[];
    if (!everyone) out.push(...found.map((k) => `${table}:${k}`));
    else if (table === "saved_recaps") out.push(...found.filter((k) => !k.startsWith("user:")).map((k) => `${table}:${k}`));
  }
  return out;
}

// 작업 파일에서 지우고 다듬는다. 지운 행 수
function eraseInto(out: string, spec: EraseSpec): number {
  const db = new Database(out, { fileMustExist: true });
  try {
    db.pragma("foreign_keys = ON");
    loadSpec(db, spec);
    let removed = 0;
    db.transaction(() => {
      for (const rule of ERASE) removed += db.prepare(`DELETE FROM ${rule.table} WHERE rowid IN (${rule.rows})`).run().changes;
      if (hasTable(db, "track_edits")) for (const editor of EDITORS) removed += db.prepare(`UPDATE track_edits SET ${editor.column} = ? WHERE ${editorOf(editor)}`).run(ERASED_EDITOR).changes;
      // 사본 속 장부는 쓸 데가 없다(장부는 지금 파일의 것만 본다)
      if (hasTable(db, "snapshot_erasures")) db.prepare("DELETE FROM snapshot_erasures").run();
    })();
    // 지운 행이 빈 페이지에 남지 않게 다시 쓴다
    db.exec("VACUUM");
    return removed;
  } finally {
    db.close();
  }
}

// 다듬은 작업 파일을 검사하고 원본과 대조한다. 문제가 없으면 null
function verify(out: string, file: string, spec: EraseSpec): string | null {
  const db = new Database(out, { readonly: true, fileMustExist: true });
  try {
    const first = db.pragma("integrity_check(1)", { simple: true });
    if (first !== "ok") return String(first);
    const broken = db.pragma("foreign_key_check") as unknown[];
    if (broken.length) return `foreign_key_check: ${broken.length}`;
    loadSpec(db, spec);
    const left = countTargets(db);
    if (left) return `left: ${left}`;
    db.prepare("ATTACH DATABASE ? AS orig").run(file);
    const stray = strays(db);
    return stray.length ? `stray: ${stray.slice(0, 5).join(", ")}` : null;
  } finally {
    db.close();
  }
}

/** 청취 기록 사본 file에서 지운 결과를 out에 쓰고 fsync한다. 원본은 고치지 않는다. 지울 것이 없거나 문제가 있으면 out을 남기지 않는다 */
function erase(file: string, out: string, spec: EraseSpec): EraseResult {
  const source = new Database(file, { readonly: true, fileMustExist: true });
  let targets: number;
  try {
    loadSpec(source, spec);
    targets = countTargets(source);
  } finally {
    source.close();
  }
  if (!targets) return { removed: 0, problem: null };
  fs.rmSync(out, { force: true });
  try {
    // 사본은 저널 모드 DELETE로 닫혀 있어 파일 하나가 곧 DB다
    fs.copyFileSync(file, out);
    const removed = eraseInto(out, spec);
    const problem = verify(out, file, spec);
    if (problem) {
      fs.rmSync(out, { force: true });
      return { removed: 0, problem };
    }
    const fd = fs.openSync(out, "r+");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    return { removed, problem: null };
  } catch (error) {
    fs.rmSync(out, { force: true });
    throw error;
  }
}

// 사용자 데이터 사본에서 지운 계정의 행을 지운다. 원본에서 세고, 작업 파일에서 지우고 검사한 뒤 대상 밖의 행 수를 원본과 대조한다
function eraseUsers(file: string, out: string, users: string[]): EraseResult {
  const load = (db: Database.Database) => {
    db.exec("CREATE TEMP TABLE x (user_id TEXT PRIMARY KEY)");
    const put = db.prepare("INSERT OR IGNORE INTO temp.x VALUES (?)");
    for (const id of users) put.run(id);
  };
  const source = new Database(file, { readonly: true, fileMustExist: true });
  let targets: number;
  try {
    load(source);
    targets = hasTable(source, "user_settings") ? (source.prepare("SELECT COUNT(*) FROM user_settings WHERE user_id IN (SELECT user_id FROM temp.x)").pluck().get() as number) : 0;
  } finally {
    source.close();
  }
  if (!targets) return { removed: 0, problem: null };
  fs.rmSync(out, { force: true });
  try {
    fs.copyFileSync(file, out);
    const db = new Database(out, { fileMustExist: true });
    let removed: number;
    let problem: string | null = null;
    try {
      load(db);
      removed = db.prepare("DELETE FROM user_settings WHERE user_id IN (SELECT user_id FROM temp.x)").run().changes;
      db.exec("VACUUM");
      const first = db.pragma("integrity_check(1)", { simple: true });
      db.prepare("ATTACH DATABASE ? AS orig").run(file);
      const others = (from: string) => db.prepare(`SELECT COUNT(*) FROM ${from}.user_settings WHERE user_id NOT IN (SELECT user_id FROM temp.x)`).pluck().get() as number;
      if (first !== "ok") problem = String(first);
      else if (others("main") !== others("orig")) problem = "stray: user_settings";
    } finally {
      db.close();
    }
    if (problem) {
      fs.rmSync(out, { force: true });
      return { removed: 0, problem };
    }
    const fd = fs.openSync(out, "r+");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    return { removed, problem: null };
  } catch (error) {
    fs.rmSync(out, { force: true });
    throw error;
  }
}

parentPort?.on("message", (job: SnapshotJob) => {
  try {
    const reply = "check" in job ? job.check.files.map((file) => check(file, job.check.full)) : "erase" in job ? erase(job.erase.file, job.erase.out, job.erase.spec) : eraseUsers(job.eraseUsers.file, job.eraseUsers.out, job.eraseUsers.users);
    parentPort?.postMessage({ reply });
  } catch (error) {
    parentPort?.postMessage({ error: messageOf(error) });
  }
});

export { strays };
export type { SnapshotJob, CheckResult, EraseResult, EraseSpec, PersonEntry, GuildRow, JournalRow, AccountEntry };
