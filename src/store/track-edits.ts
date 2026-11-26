// 곡 정보의 수정(listening.db의 track_edits) 읽기와 쓰기. 무엇을 고칠 수 있고 언제 다시 판정할지는 부르는 쪽이 정한다.
// 수정은 지우지 않고 쌓는다(되돌리면 되돌린 시각을 적는다). 항목을 대상으로 한 수정은 그 항목과 함께 정리되고,
// 이름에 건 수정(link, cut)은 그 이름을 쓰는 곡 정보가 없어지면 정리된다(store/listening-guilds)

import { listeningDb } from "./listening-db.ts";
import type { TrackEdit, TrackEditFields } from "../rules/track-info.ts";

const conn = () => listeningDb.get();

type EditOp = "set" | "confirm" | "link" | "cut";

/** 수정 한 행 */
type EditRow = {
  id: number;
  op: EditOp;
  target: string | null;
  kind: "artist" | "song" | null;
  aKey: string | null;
  bKey: string | null;
  aName: string | null;
  bName: string | null;
  value: string | null;
  by: string;
  at: number;
  undoneAt: number | null;
  undoneBy: string | null;
};

/** 새 수정. set: 고친 칸, confirm: 본 가수와 곡 제목, link: 이을 두 키와 표시 이름, cut: 끊을 두 키 */
type NewEdit = { op: "set"; target: string; fields: TrackEditFields } | { op: "confirm"; target: string; artists: string[]; title: string } | { op: "link"; kind: "artist" | "song"; aKey: string; bKey: string; aName: string; bName: string } | { op: "cut"; kind: "artist" | "song"; aKey: string; bKey: string; aName: string | null; bName: string | null };

const COLUMNS = "id, op, target, kind, a_key AS aKey, b_key AS bKey, a_name AS aName, b_name AS bName, value, by, at, undone_at AS undoneAt, undone_by AS undoneBy";

/** 수정 한 건을 기록한다(부르는 쪽의 트랜잭션 안에서). 새 수정 번호 */
function addEdit(edit: NewEdit, by: string, at: number): number {
  const row = edit.op === "set" || edit.op === "confirm" ? { target: edit.target, kind: null, aKey: null, bKey: null, aName: null, bName: null, value: JSON.stringify(edit.op === "set" ? edit.fields : { artists: edit.artists, title: edit.title }) } : { target: null, kind: edit.kind, aKey: edit.aKey, bKey: edit.bKey, aName: edit.aName, bName: edit.bName, value: null };
  return Number(
    conn()
      .prepare("INSERT INTO track_edits (op, target, kind, a_key, b_key, a_name, b_name, value, by, at) VALUES (@op, @target, @kind, @aKey, @bKey, @aName, @bName, @value, @by, @at)")
      .run({ op: edit.op, ...row, by, at }).lastInsertRowid,
  );
}

/** 수정 하나. 없으면 null */
function editOf(id: number): EditRow | null {
  return (conn().prepare(`SELECT ${COLUMNS} FROM track_edits WHERE id = ?`).get(id) as EditRow | undefined) ?? null;
}

/** 되돌린다. 이미 되돌렸거나 없으면 false */
function undoEdit(id: number, by: string, at: number): boolean {
  return conn().prepare("UPDATE track_edits SET undone_at = ?, undone_by = ? WHERE id = ? AND undone_at IS NULL").run(at, by, id).changes > 0;
}

/** 대상의 지금 수정 번호(되돌리지 않은 set, confirm 중 마지막). 없으면 null. 화면에 보인 상태와 지금 상태가 같은지 맞춰 본다 */
function currentEditOf(target: string): number | null {
  return (conn().prepare("SELECT MAX(id) FROM track_edits WHERE target = ? AND undone_at IS NULL").pluck().get(target) as number | null) ?? null;
}

/** 같은 짝(순서 상관없음)에 걸린, 되돌리지 않은 link나 cut의 번호. 없으면 null */
function activePairOf(op: "link" | "cut", kind: string, aKey: string, bKey: string): number | null {
  return (conn().prepare("SELECT id FROM track_edits WHERE op = ? AND kind = ? AND undone_at IS NULL AND ((a_key = ? AND b_key = ?) OR (a_key = ? AND b_key = ?)) LIMIT 1").pluck().get(op, kind, aKey, bKey, bKey, aKey) as number | undefined) ?? null;
}

const parseFields = (value: string | null): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(value ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** 대상마다 판정에 넘길 수정. set은 되돌리지 않은 것을 차례로 겹친다(뒤에 고친 칸이 앞선다), confirm은 마지막 것 */
function editsFor(targets: readonly string[]): Map<string, TrackEdit> {
  const out = new Map<string, TrackEdit>();
  const read = conn().prepare("SELECT op, value FROM track_edits WHERE target = ? AND undone_at IS NULL AND op IN ('set', 'confirm') ORDER BY id");
  for (const target of targets) {
    const rows = read.all(target) as Array<{ op: "set" | "confirm"; value: string | null }>;
    if (!rows.length) continue;
    const edit: TrackEdit = {};
    for (const r of rows) {
      const fields = parseFields(r.value);
      if (r.op === "set") edit.set = { ...edit.set, ...(fields as TrackEditFields) };
      else if (Array.isArray(fields.artists) && typeof fields.title === "string") edit.confirm = { artists: fields.artists.map(String), title: fields.title };
    }
    out.set(target, edit);
  }
  return out;
}

const PREFIX = /^(?:cover|derivative|unknown|not-music|broadcast):/;

/**
 * 이름에 건 수정(link, cut, 되돌린 것 포함) 중 그 이름을 쓰는 곳이 없어진 것을 지우는 훑기의 한 단계. 쓰는 곳: 곡 정보의 합치는 키(song_key)에 들어 있는 가수와 곡, 자동 이름 짝의 키.
 * 두 키 중 하나라도 쓰이면 남긴다. 봇 스레드를 오래 막지 않게 곡 정보와 이름 짝을 limit 행씩 나눠 읽고(쓰는 키를 모은다), 다 읽으면 지운다.
 * 이름에 건 수정이 없으면 훑지 않는다. 돌려준 상태를 다음 단계에 넘기고, null이면 끝난다
 */
type NamePurge = { used: Set<string>; table: "track_info" | "name_links"; after: number };

function purgeNameEditsStep(state: NamePurge | null, limit: number): { state: NamePurge | null; removed: number } {
  const db = conn();
  if (!state) {
    if (db.prepare("SELECT 1 FROM track_edits WHERE op IN ('link', 'cut') LIMIT 1").get() === undefined) return { state: null, removed: 0 };
    state = { used: new Set(), table: "track_info", after: 0 };
  }
  if (state.table === "track_info") {
    const rows = db.prepare("SELECT rowid, song_key FROM track_info WHERE rowid > ? AND song_key IS NOT NULL ORDER BY rowid LIMIT ?").raw().all(state.after, limit) as Array<[number, string]>;
    for (const [, key] of rows) {
      const [artists = "", title = ""] = key.replace(PREFIX, "").split("\u0000");
      const keys = artists.split("|").filter(Boolean);
      for (const one of keys) state.used.add(one);
      state.used.add(`${[...new Set(keys)].sort().join("|")}\u0000${title}`);
    }
    state = rows.length < limit ? { ...state, table: "name_links", after: 0 } : { ...state, after: rows.at(-1)?.[0] ?? state.after };
    return { state, removed: 0 };
  }
  const rows = db.prepare("SELECT rowid, a_key, b_key FROM name_links WHERE rowid > ? ORDER BY rowid LIMIT ?").raw().all(state.after, limit) as Array<[number, string, string]>;
  for (const [, a, b] of rows) state.used.add(a).add(b);
  if (rows.length === limit) return { state: { ...state, after: rows.at(-1)?.[0] ?? state.after }, removed: 0 };
  const used = state.used;
  const gone = (db.prepare("SELECT id, a_key, b_key FROM track_edits WHERE op IN ('link', 'cut')").raw().all() as Array<[number, string, string]>).filter(([, a, b]) => !used.has(a) && !used.has(b)).map(([id]) => id);
  const drop = db.prepare("DELETE FROM track_edits WHERE id = ?");
  db.transaction(() => {
    for (const id of gone) drop.run(id);
  })();
  return { state: null, removed: gone.length };
}

export { addEdit, editOf, undoEdit, currentEditOf, activePairOf, editsFor, purgeNameEditsStep };
export type { EditOp, EditRow, NewEdit, NamePurge };
