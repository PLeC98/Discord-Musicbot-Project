// 청취 기록 표(운영자 패널 DB 브라우저)의 행을 listening.db에서 읽는다. 조회 워커(listening-query-worker)가 자기 읽기 전용 연결로 부른다.
// 표 하나의 행을 모두 읽고, 거르기와 정렬은 rules/grid-query가 한다(여기서 그 읽기 모양을 정한다. 화면 번들이 정규식 스레드 모듈에 닿지 않게 rules/listening-grid에 두지 않는다)

import type Database from "better-sqlite3";
import { LISTENING_COLUMNS, LISTENING_COLUMN_KINDS, LISTENING_KEY, changeOf, linkRowsOf, type AutoLink, type EditLink, type ListeningEditRow, type ListeningRow, type ListeningTable, type ListeningTrackRow } from "../rules/listening-grid.ts";
import type { ColumnKind } from "../rules/grid-filter.ts";
import type { GridSpec } from "../rules/grid-query.ts";

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const list = (v: unknown): string[] => {
  if (typeof v !== "string") return [];
  try {
    const value: unknown = JSON.parse(v);
    return Array.isArray(value) ? value.map(String) : [];
  } catch {
    return [];
  }
};

// 재생 항목마다: 항목, 판정 결과, 서버 기록의 재생 수와 마지막 재생, 지금 걸린 수정 번호
function trackRows(conn: Database.Database): ListeningTrackRow[] {
  const rows = conn
    .prepare(
      `SELECT i.key AS target, i.platform, i.title AS videoTitle, i.uploader AS channel, i.length_ms AS lengthMs,
         t.kind, t.artists, t.title, t.work, t.evidence, t.evidence_source AS source, t.version,
         (SELECT COUNT(*) FROM plays p WHERE p.item_key = i.key) AS plays,
         (SELECT MAX(p.started_at) FROM plays p WHERE p.item_key = i.key) AS lastPlayedAt,
         (SELECT MAX(e.id) FROM track_edits e WHERE e.target = i.key AND e.undone_at IS NULL) AS edited
       FROM items i LEFT JOIN track_info t ON t.target = i.key`,
    )
    .all() as Row[];
  return rows.map((r) => {
    const artistList = list(r.artists);
    const lengthMs = num(r.lengthMs);
    return {
      target: String(r.target),
      platform: String(r.platform),
      videoTitle: str(r.videoTitle),
      channel: str(r.channel),
      kind: str(r.kind) ?? "",
      artists: artistList.join(", "),
      artistList,
      title: str(r.title),
      work: str(r.work),
      evidence: str(r.evidence) ?? "",
      source: str(r.source),
      version: str(r.version),
      plays: Number(r.plays ?? 0),
      lastPlayedAt: num(r.lastPlayedAt),
      length: lengthMs === null ? null : Math.round(lengthMs / 1000),
      edited: num(r.edited),
    };
  });
}

const EDIT_COLUMNS = "id, op, target, kind, a_key AS a, b_key AS b, a_name AS aName, b_name AS bName, value, by, at, undone_at AS undoneAt, undone_by AS undoneBy";

function editRows(conn: Database.Database): ListeningEditRow[] {
  return (conn.prepare(`SELECT ${EDIT_COLUMNS} FROM track_edits`).all() as Row[]).map((r) => {
    const edit = { op: String(r.op), value: str(r.value), aName: str(r.aName), bName: str(r.bName), a: str(r.a), b: str(r.b) };
    return {
      id: Number(r.id),
      op: edit.op as ListeningEditRow["op"],
      target: str(r.target),
      kind: str(r.kind) as ListeningEditRow["kind"],
      aName: edit.aName,
      bName: edit.bName,
      value: edit.value,
      change: changeOf(edit),
      by: String(r.by),
      at: Number(r.at),
      undoneAt: num(r.undoneAt),
      undoneBy: str(r.undoneBy),
    };
  });
}

/** 표 하나의 행 전부 */
function listeningRows(conn: Database.Database, table: ListeningTable): ListeningRow[] {
  if (table === "tracks") return trackRows(conn);
  if (table === "edits") return editRows(conn);
  const autos = conn.prepare("SELECT kind, a_key AS a, b_key AS b, a_name AS aName, b_name AS bName, source FROM name_links").all() as AutoLink[];
  const edits = conn.prepare("SELECT id, op, kind, a_key AS a, b_key AS b, a_name AS aName, b_name AS bName FROM track_edits WHERE op IN ('link', 'cut') AND undone_at IS NULL").all() as EditLink[];
  return linkRowsOf(autos, edits);
}

// 셀의 원시 값(필터, 정렬)
function rawOf(row: ListeningRow, column: string): string | number | null {
  const value = (row as Record<string, unknown>)[column];
  return typeof value === "string" || typeof value === "number" ? value : null;
}

/** 표 하나의 읽기 모양(rules/grid-query) */
const listeningSpec = (table: ListeningTable): GridSpec<ListeningRow> => ({ columns: LISTENING_COLUMNS[table], kinds: LISTENING_COLUMN_KINDS[table] as Record<string, ColumnKind>, key: LISTENING_KEY[table], rawOf });

export { listeningRows, listeningSpec };
