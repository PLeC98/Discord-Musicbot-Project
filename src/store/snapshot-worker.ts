// 스냅샷 파일 작업 워커. 사본을 검사하고, 지운 데이터를 사본에서도 지운다. better-sqlite3는 동기라 메인 스레드에서 돌리면 그동안 음성 프레임 타이머가 멈춘다.
// 메시지 하나에 일 하나를 하고 답한다. 오류는 메시지 글로 돌려준다(로그 문구는 메인이 그린다)

import { parentPort } from "node:worker_threads";
import Database from "better-sqlite3";
import { messageOf } from "../rules/error-kind.ts";

/** 검사 하나의 결과. detail: 실패면 검사 결과 첫 줄이나 여는 오류 */
type CheckResult = { file: string; ok: boolean; detail: string | null };
/** 사람별 개인 기록 설정: [사용자 id, 마지막 삭제 시각(없으면 null)] */
type PersonEntry = [string, number | null];
/**
 * 일. check: 파일마다 검사(full이면 integrity_check, 아니면 quick_check).
 * erase: live(지금 listening.db)의 서버 상태와 스냅샷 삭제 장부, people로 files(청취 기록 사본)에서 지운 데이터를 지운다
 */
type SnapshotJob = { check: { files: string[]; full: boolean } } | { erase: { live: string; people: PersonEntry[]; files: string[] } };
/** erase의 답. removed: 파일마다 지운 행 수, journalMax: 적용한 장부의 마지막 번호(0이면 장부가 비었다) */
type EraseResult = { removed: number[]; journalMax: number };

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

type GuildRow = { guild_id: string; enabled: number; deleted_at: number | null };
type JournalRow = { id: number; scope: string; owner: string; play_id: string | null; before: number | null };

// 메인의 정리(purgeStep, purgePersonalStep, purgeSavedRecaps)처럼 지우되, 기록된 삭제만 따른다: 서버의 끄기와 삭제 시각, 사람의 삭제 시각, 장부(골라 지운 재생, 보관 기간의 기준 시각, 모든 사람 초기화 owner "*").
// 메인과 달리 "설정이 없는 사람"을 지우지 않는다. users.db를 잃어 새로 만들면 모두가 설정이 없어 보이고, 사본은 그때 남은 마지막 사본이다
const ERASE = [
  `DELETE FROM plays WHERE id IN (SELECT p.id FROM plays p JOIN temp.g g ON g.guild_id = p.guild_id WHERE g.enabled = 0 OR (g.deleted_at IS NOT NULL AND p.recorded_from < g.deleted_at))`,
  `DELETE FROM plays WHERE id IN (SELECT p.id FROM plays p JOIN temp.j j ON j.scope = 'guild' AND j.owner = p.guild_id WHERE j.play_id = p.id OR p.started_at < j.before)`,
  `DELETE FROM personal_plays WHERE rowid IN (SELECT pp.rowid FROM personal_plays pp JOIN temp.u u ON u.user_id = pp.user_id WHERE pp.recorded_from < u.deleted_at)`,
  `DELETE FROM personal_plays WHERE rowid IN (SELECT pp.rowid FROM personal_plays pp JOIN temp.j j ON j.scope = 'user' AND (j.owner = pp.user_id OR j.owner = '*') WHERE j.play_id = pp.play_id OR pp.started_at < j.before)`,
  `DELETE FROM saved_recaps WHERE scope = 'guild' AND owner IN (SELECT guild_id FROM temp.g g WHERE g.enabled = 0 OR g.deleted_at > saved_recaps.created_at)`,
  // 저장된 리캡은 보관 기간이 원본을 지우기 전에 남긴 것이라 보관 기간 장부로는 지우지 않는다
  `DELETE FROM saved_recaps WHERE scope = 'user' AND (created_at < (SELECT deleted_at FROM temp.u u WHERE u.user_id = saved_recaps.owner) OR EXISTS (SELECT 1 FROM temp.j j WHERE j.scope = 'user' AND j.owner = '*' AND saved_recaps.created_at < j.before))`,
];

// 사본 하나에서 지운다. 지웠으면 VACUUM으로 빈 페이지에 남은 내용까지 없앤다. 지운 행 수를 돌려준다
function eraseOne(file: string, guilds: GuildRow[], people: PersonEntry[], journal: JournalRow[]): number {
  const db = new Database(file, { fileMustExist: true });
  try {
    db.pragma("foreign_keys = ON");
    db.exec(`CREATE TEMP TABLE g (guild_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, deleted_at INTEGER);
             CREATE TEMP TABLE u (user_id TEXT PRIMARY KEY, deleted_at INTEGER);
             CREATE TEMP TABLE j (scope TEXT NOT NULL, owner TEXT NOT NULL, play_id TEXT, before INTEGER)`);
    let removed = 0;
    db.transaction(() => {
      const putGuild = db.prepare("INSERT INTO temp.g VALUES (?, ?, ?)");
      for (const g of guilds) putGuild.run(g.guild_id, g.enabled, g.deleted_at);
      const putPerson = db.prepare("INSERT INTO temp.u VALUES (?, ?)");
      for (const [userId, deletedAt] of people) putPerson.run(userId, deletedAt);
      const putJournal = db.prepare("INSERT INTO temp.j VALUES (?, ?, ?, ?)");
      for (const j of journal) putJournal.run(j.scope, j.owner, j.play_id, j.before);
      for (const sql of ERASE) removed += db.prepare(sql).run().changes;
      // 사본 속 장부는 쓸 데가 없다(장부는 지금 파일의 것만 본다)
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'snapshot_erasures'").get()) db.prepare("DELETE FROM snapshot_erasures").run();
    })();
    if (removed > 0) db.exec("VACUUM");
    return removed;
  } finally {
    db.close();
  }
}

function erase(live: string, people: PersonEntry[], files: string[]): EraseResult {
  const source = new Database(live, { readonly: true, fileMustExist: true });
  let guilds: GuildRow[];
  let journal: JournalRow[];
  try {
    guilds = source.prepare("SELECT guild_id, enabled, deleted_at FROM guild_state").all() as GuildRow[];
    journal = source.prepare("SELECT id, scope, owner, play_id, before FROM snapshot_erasures ORDER BY id").all() as JournalRow[];
  } finally {
    source.close();
  }
  return { removed: files.map((file) => eraseOne(file, guilds, people, journal)), journalMax: journal.at(-1)?.id ?? 0 };
}

parentPort?.on("message", (job: SnapshotJob) => {
  try {
    const reply = "check" in job ? job.check.files.map((file) => check(file, job.check.full)) : erase(job.erase.live, job.erase.people, job.erase.files);
    parentPort?.postMessage({ reply });
  } catch (error) {
    parentPort?.postMessage({ error: messageOf(error) });
  }
});

export type { SnapshotJob, CheckResult, EraseResult, PersonEntry };
