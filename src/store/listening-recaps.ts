// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 저장된 연간 리캡(saved_recaps). 보관 기간 때문에 어떤 해의 원본을 처음 지우기 전에 그 해의 연간 리캡을 계산해 둔 것이다.
// 리캡 화면은 원본이 지워진 해에 이것을 읽고, 다음 해의 작년 비교도 읽는다. 개인 기록을 삭제하거나 서버 기록을 끄면 함께 지운다

import { listeningDb } from "./listening-db.ts";
import { RECAP_VERSION, type Recap } from "../rules/listening-recap.ts";
import type { UserListening } from "./user-settings.ts";

/** guild: 서버 리캡(기록 당시 공개 채널만), user: 내 리캡(모든 서버) */
type RecapScope = "guild" | "user";

const conn = () => listeningDb.get();

/** 그해의 연간 리캡을 저장한다(있으면 덮어쓴다) */
function saveRecap(scope: RecapScope, owner: string, year: number, recap: Recap, at = Date.now()) {
  conn()
    .prepare(
      `INSERT INTO saved_recaps (scope, owner, year, recap, version, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(scope, owner, year) DO UPDATE SET recap = excluded.recap, version = excluded.version, created_at = excluded.created_at`,
    )
    .run(scope, owner, year, JSON.stringify(recap), recap.version, at);
}

/** 저장된 그 해의 연간 리캡. 없거나 읽을 수 없으면 null */
function savedRecap(scope: RecapScope, owner: string, year: number): Recap | null {
  const text = conn().prepare("SELECT recap FROM saved_recaps WHERE scope = ? AND owner = ? AND year = ?").pluck().get(scope, owner, year);
  if (typeof text !== "string") return null;
  try {
    // 형식이 다른 옛 버전(RECAP_VERSION)은 그릴 수 없어 없는 것으로 본다
    const recap = JSON.parse(text) as Recap;
    return recap.version === RECAP_VERSION ? recap : null;
  } catch {
    return null;
  }
}

/** 저장된 해(오름차순) */
/** 내보내기: 저장된 리캡 원문(형식 버전과 상관없이). recap은 저장한 JSON을 파싱한 값(파싱하지 못하면 원래 문자열) */
function savedRecapsRaw(scope: RecapScope, owner: string): Array<{ year: number; version: number; createdAt: number; recap: unknown }> {
  const rows = conn().prepare("SELECT year, version, created_at, recap FROM saved_recaps WHERE scope = ? AND owner = ? ORDER BY year").all(scope, owner) as Array<{ year: number; version: number; created_at: number; recap: string }>;
  return rows.map((r) => {
    let recap: unknown = r.recap;
    try {
      recap = JSON.parse(r.recap);
    } catch {
      // 풀지 못하는 원문은 글 그대로 준다
    }
    return { year: r.year, version: r.version, createdAt: r.created_at, recap };
  });
}

function savedYears(scope: RecapScope, owner: string): number[] {
  return conn().prepare("SELECT year FROM saved_recaps WHERE scope = ? AND owner = ? ORDER BY year").pluck().all(scope, owner) as number[];
}

/**
 * 남기면 안 되는 저장본을 지운다: 서버는 기록이 꺼졌거나 마지막 삭제보다 앞서 만든 것, 사람은 청취 기록 설정이 없거나 마지막 삭제보다 앞서 만든 것.
 * 지운 수를 반환한다
 */
function purgeSavedRecaps(people: ReadonlyMap<string, UserListening>): number {
  const db = conn();
  let removed = db
    .prepare(
      `DELETE FROM saved_recaps WHERE scope = 'guild' AND owner IN (
         SELECT guild_id FROM guild_state g WHERE g.enabled = 0 OR (g.deleted_at IS NOT NULL AND g.deleted_at > saved_recaps.created_at))`,
    )
    .run().changes;
  const drop = db.prepare("DELETE FROM saved_recaps WHERE scope = 'user' AND owner = ? AND created_at < ?");
  for (const owner of db.prepare("SELECT DISTINCT owner FROM saved_recaps WHERE scope = 'user'").pluck().all() as string[]) {
    const setting = people.get(owner);
    if (!setting) removed += drop.run(owner, Number.MAX_SAFE_INTEGER).changes;
    else if (setting.deletedAt !== null) removed += drop.run(owner, setting.deletedAt).changes;
  }
  return removed;
}

/** 그 서버(사람)의 기록 중 before 전에 시작한 가장 이른 재생의 시작 시각. 없으면 null */
function oldestBefore(scope: RecapScope, owner: string, before: number): number | null {
  const sql = scope === "guild" ? "SELECT MIN(started_at) FROM plays WHERE guild_id = ? AND started_at < ?" : "SELECT MIN(started_at) FROM personal_plays WHERE user_id = ? AND started_at < ?";
  const at = conn().prepare(sql).pluck().get(owner, before);
  return typeof at === "number" ? at : null;
}

/**
 * 그 서버(사람)의 기록에 [from, to)에 시작해 누가 들은 재생이 있나.
 * 리캡의 기간 메뉴가 기간마다 부른다(시작 시각 인덱스를 타는 한 행 조회)
 */
function heardIn(scope: RecapScope, owner: string, from: number, to: number): boolean {
  const table = scope === "guild" ? "plays WHERE guild_id = ?" : "personal_plays WHERE user_id = ?";
  return conn().prepare(`SELECT 1 FROM ${table} AND started_at >= ? AND started_at < ? AND heard_ms > 0 LIMIT 1`).pluck().get(owner, from, to) !== undefined;
}

/** 그 서버(사람)의 기록에 [from, to)에 시작한 그 재생 항목의 재생이 남아 있나 */
function heardItem(scope: RecapScope, owner: string, itemKey: string, from: number, to: number): boolean {
  const table = scope === "guild" ? "plays WHERE guild_id = ?" : "personal_plays WHERE user_id = ?";
  return conn().prepare(`SELECT 1 FROM ${table} AND item_key = ? AND started_at >= ? AND started_at < ? LIMIT 1`).pluck().get(owner, itemKey, from, to) !== undefined;
}

/** 그 사람이 [from, to)에 들은 서버(들은 재생이 많은 차례, limit곳까지) */
function heardGuilds(userId: string, from: number, to: number, limit: number): string[] {
  return conn().prepare("SELECT guild_id FROM personal_plays WHERE user_id = ? AND started_at >= ? AND started_at < ? AND heard_ms > 0 GROUP BY guild_id ORDER BY COUNT(*) DESC, guild_id LIMIT ?").pluck().all(userId, from, to, limit) as string[];
}

/** before 전에 시작한 재생을 limit개까지 지운다(시간 행은 함께 지워진다). 지운 수 */
function dropBefore(scope: RecapScope, owner: string, before: number, limit: number): number {
  const sql = scope === "guild" ? "DELETE FROM plays WHERE rowid IN (SELECT rowid FROM plays WHERE guild_id = ? AND started_at < ? LIMIT ?)" : "DELETE FROM personal_plays WHERE rowid IN (SELECT rowid FROM personal_plays WHERE user_id = ? AND started_at < ? LIMIT ?)";
  const db = conn();
  return db.transaction(() => {
    const gone = db.prepare(sql).run(owner, before, limit).changes;
    // 스냅샷 사본에서도 같은 기준으로 지우게 삭제 장부에 적는다(store/snapshots)
    if (gone) db.prepare("INSERT INTO snapshot_erasures (scope, owner, before, at) VALUES (?, ?, ?, ?)").run(scope, owner, before, Date.now());
    return gone;
  })();
}

export { saveRecap, savedRecap, savedYears, purgeSavedRecaps, oldestBefore, heardIn, heardItem, heardGuilds, dropBefore, savedRecapsRaw };
export type { RecapScope };
