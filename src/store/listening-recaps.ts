// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡의 기간 메뉴가 읽고 보관 기간 정리가 지우는 기록 범위. 리캡은 따로 저장하지 않고 볼 때마다 남은 원본에서 계산한다

import { listeningDb } from "./listening-db.ts";

/** guild: 서버 기록, user: 개인 기록 */
type RecapScope = "guild" | "user";

const conn = () => listeningDb.get();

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

export { oldestBefore, heardIn, heardGuilds, dropBefore };
export type { RecapScope };
