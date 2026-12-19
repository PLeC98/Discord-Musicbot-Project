// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 저장된 서버 연간 리캡(saved_recaps). 보관 기간 때문에 어떤 해의 원본을 처음 지우기 전에 그해의 연간 리캡을 계산해 둔 것이다.
// 원본이 지워진 해의 리캡과 다음 해 리캡의 작년 비교는 저장본을 읽는다. 서버 기록을 끄면 함께 지운다.
// 개인 기록은 저장하지 않는다(보관 기간이 지나면 그해의 내 리캡도 사라진다)

import { listeningDb } from "./listening-db.ts";
import { RECAP_VERSION, type Recap } from "../rules/listening-recap.ts";

/** guild: 서버 기록, user: 개인 기록 */
type RecapScope = "guild" | "user";

const conn = () => listeningDb.get();

/** 그해의 서버 연간 리캡을 저장한다(있으면 덮어쓴다) */
function saveRecap(guildId: string, year: number, recap: Recap, at = Date.now()) {
  conn()
    .prepare(
      `INSERT INTO saved_recaps (scope, owner, year, recap, version, created_at) VALUES ('guild', ?, ?, ?, ?, ?)
       ON CONFLICT(scope, owner, year) DO UPDATE SET recap = excluded.recap, version = excluded.version, created_at = excluded.created_at`,
    )
    .run(guildId, year, JSON.stringify(recap), recap.version, at);
}

/** 그해의 저장된 서버 연간 리캡. 없거나 읽을 수 없으면 null */
function savedRecap(guildId: string, year: number): Recap | null {
  const text = conn().prepare("SELECT recap FROM saved_recaps WHERE scope = 'guild' AND owner = ? AND year = ?").pluck().get(guildId, year);
  if (typeof text !== "string") return null;
  try {
    // 형식이 다른 옛 버전(RECAP_VERSION)은 그릴 수 없어 없는 것으로 본다
    const recap = JSON.parse(text) as Recap;
    return recap.version === RECAP_VERSION ? recap : null;
  } catch {
    return null;
  }
}

/** 서버 연간 리캡을 저장해 둔 해(오름차순) */
function savedYears(guildId: string): number[] {
  return conn().prepare("SELECT year FROM saved_recaps WHERE scope = 'guild' AND owner = ? ORDER BY year").pluck().all(guildId) as number[];
}

/** 남기면 안 되는 저장본(기록이 꺼진 서버의 것, 그 서버의 마지막 삭제보다 먼저 만든 것)을 지운다. 지운 수를 반환한다 */
function purgeSavedRecaps(): number {
  return conn()
    .prepare(
      `DELETE FROM saved_recaps WHERE scope = 'guild' AND owner IN (
         SELECT guild_id FROM guild_state g WHERE g.enabled = 0 OR (g.deleted_at IS NOT NULL AND g.deleted_at > saved_recaps.created_at))`,
    )
    .run().changes;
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

export { saveRecap, savedRecap, savedYears, purgeSavedRecaps, oldestBefore, heardIn, heardItem, heardGuilds, dropBefore };
export type { RecapScope };
