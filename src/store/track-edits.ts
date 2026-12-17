// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 곡 정보의 수정(track_edits) 읽기와 쓰기. 수정은 지우지 않고 쌓는다(되돌리면 되돌린 시각을 적는다).
// 항목을 대상으로 한 수정은 그 항목과 함께, 이름에 건 수정(link, cut)은 그 이름을 쓰는 곳이 없어지면 정리된다

import { listeningDb } from "./listening-db.ts";
import { RULE_VERSION, type TrackEdit, type TrackEditFields } from "../rules/track-info.ts";
import { mergeTitle, nameKey } from "../rules/track-title.ts";
import { ERASED_EDITOR } from "../rules/listening.ts";

const conn = () => listeningDb.get();

type EditOp = "set" | "confirm" | "link" | "cut";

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

/** 새 수정. set: 고친 필드, confirm: 확인한 가수와 곡 제목, link: 이을 두 키와 표시 이름, cut: 끊을 두 키 */
type NewEdit = { op: "set"; target: string; fields: TrackEditFields } | { op: "confirm"; target: string; artists: string[]; title: string } | { op: "link"; kind: "artist" | "song"; aKey: string; bKey: string; aName: string; bName: string } | { op: "cut"; kind: "artist" | "song"; aKey: string; bKey: string; aName: string | null; bName: string | null };

const COLUMNS = "id, op, target, kind, a_key AS aKey, b_key AS bKey, a_name AS aName, b_name AS bName, value, by, at, undone_at AS undoneAt, undone_by AS undoneBy";

/** 수정 한 건을 기록한다(호출하는 쪽의 트랜잭션 안에서). 새 수정 번호 */
function addEdit(edit: NewEdit, by: string, at: number): number {
  const row = edit.op === "set" || edit.op === "confirm" ? { target: edit.target, kind: null, aKey: null, bKey: null, aName: null, bName: null, value: JSON.stringify(edit.op === "set" ? edit.fields : { artists: edit.artists, title: edit.title }) } : { target: null, kind: edit.kind, aKey: edit.aKey, bKey: edit.bKey, aName: edit.aName, bName: edit.bName, value: null };
  return Number(
    conn()
      .prepare("INSERT INTO track_edits (op, target, kind, a_key, b_key, a_name, b_name, value, by, at) VALUES (@op, @target, @kind, @aKey, @bKey, @aName, @bName, @value, @by, @at)")
      .run({ op: edit.op, ...row, by, at }).lastInsertRowid,
  );
}

function editOf(id: number): EditRow | null {
  return (conn().prepare(`SELECT ${COLUMNS} FROM track_edits WHERE id = ?`).get(id) as EditRow | undefined) ?? null;
}

/** 되돌린다. 이미 되돌렸거나 없으면 false */
function undoEdit(id: number, by: string, at: number): boolean {
  return conn().prepare("UPDATE track_edits SET undone_at = ?, undone_by = ? WHERE id = ? AND undone_at IS NULL").run(at, by, id).changes > 0;
}

/** 대상의 지금 수정 번호(되돌리지 않은 set, confirm 중 마지막). 없으면 null. 화면에 표시된 상태와 지금 상태가 같은지 맞춰 본다 */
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

/** 대상마다 판정에 넘길 수정. set은 되돌리지 않은 것을 순서대로 겹친다(뒤에 고친 필드가 앞선다), confirm은 마지막 것 */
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

// 곡 제목 짝의 키를 현재 규칙으로 다시 만든다(가수 키는 그대로 두고 곡 제목 키만). 제목이 없으면 원래 키
const songKeyNow = (key: string, title: string | null) => {
  const titleKey = title ? nameKey(mergeTitle(title)) : "";
  return titleKey ? `${key.split("\u0000")[0]}\u0000${titleKey}` : key;
};

/**
 * 이름에 건 수정(link, cut, 되돌린 것 포함) 중 두 키 모두 쓰는 곳이 없어진 것을 지우는 훑기의 한 단계. 쓰는 곳: 곡 정보의 정규화 키(song_key)에 든 가수와 곡, 자동 이름 짝의 키.
 * 곡 정보와 이름 짝을 limit 행씩 나눠 읽어 쓰는 키를 모으고, 다 읽으면 지운다. 반환한 상태를 다음 단계에 넘기고, null이면 끝난다.
 * 규칙이 바뀌어 곡 제목 키가 달라진 곡 제목 짝의 수정은 지우지 않고 키를 갱신한다. 규칙 버전이 낮은 곡 정보가 남아 있는 동안에는 이름 수정을 지우지 않는다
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
  const all = db.prepare("SELECT id, kind, a_key, b_key, a_name, b_name FROM track_edits WHERE op IN ('link', 'cut')").raw().all() as Array<[number, string, string, string, string | null, string | null]>;
  const drop = db.prepare("DELETE FROM track_edits WHERE id = ?");
  const rekey = db.prepare("UPDATE track_edits SET a_key = ?, b_key = ? WHERE id = ?");
  // 다시 판정 전의 곡 정보는 옛 키를 쓰므로 갱신한 키를 쓰는 곳이 없어 보인다
  const judging = db.prepare("SELECT 1 FROM track_info WHERE rule_version < ? LIMIT 1").get(RULE_VERSION) !== undefined;
  let removed = 0;
  db.transaction(() => {
    for (const [id, kind, a, b, aName, bName] of all) {
      const [nowA, nowB] = kind === "song" ? [songKeyNow(a, aName), songKeyNow(b, bName)] : [a, b];
      if (nowA !== a || nowB !== b) rekey.run(nowA, nowB, id);
      else if (!judging && !used.has(a) && !used.has(b)) removed += drop.run(id).changes;
    }
  })();
  return { state: null, removed };
}

/** 계정 삭제: 해당 사용자가 고치거나 되돌린 수정의 사용자 id 를 ERASED_EDITOR 로 바꾼다(수정 내역은 남는다). 바꾼 칸 수 */
function forgetEditor(userId: string): number {
  const db = conn();
  return db.transaction(() => db.prepare("UPDATE track_edits SET by = ? WHERE by = ?").run(ERASED_EDITOR, userId).changes + db.prepare("UPDATE track_edits SET undone_by = ? WHERE undone_by = ?").run(ERASED_EDITOR, userId).changes)();
}

export { forgetEditor, addEdit, editOf, undoEdit, currentEditOf, activePairOf, editsFor, purgeNameEditsStep };
export type { EditOp, EditRow, NewEdit, NamePurge };
