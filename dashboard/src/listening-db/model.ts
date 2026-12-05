// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 청취 기록 격자의 셀 글, 저장 전 고친 것, 고친 것에서 만드는 조작 목록

import { EDITABLE_KINDS, type EditableKind, type ListeningEditRow, type ListeningFields, type ListeningLinkRow, type ListeningOp, type ListeningRow, type ListeningTable, type ListeningTrackRow } from "../../../src/dashboard/contract/listening-db.ts";
import { formatDuration } from "../../../src/ui/format.ts";
import { stamp } from "../cache-db/model.ts";
import { text } from "../text/index.ts";
const T = text.listeningDb;
const G = text.dbGrid;

/** 곡 정보 표에서 편집할 수 있는 열 */
const EDITABLE = ["kind", "artists", "title", "work"] as const;
type EditableColumn = (typeof EDITABLE)[number];
const editable = (table: ListeningTable, column: string): column is EditableColumn => table === "tracks" && (EDITABLE as readonly string[]).includes(column);

/** 행의 키(바뀐 것, 선택한 것을 행 번호가 아니라 이것으로 든다) */
function keyOf(table: ListeningTable, row: ListeningRow): string {
  if (table === "tracks") return (row as ListeningTrackRow).target;
  if (table === "links") return (row as ListeningLinkRow).id;
  return String((row as ListeningEditRow).id);
}

/** 원시 값(복사, 이 값으로 필터) */
function rawText(row: ListeningRow, column: string): string {
  const value = (row as Record<string, unknown>)[column];
  return value === null || value === undefined ? "" : String(value);
}

const named = (names: Record<string, string>, value: string) => names[value] ?? value;
const TIME = new Set(["lastPlayedAt", "at", "undoneAt"]);

/** 셀 값의 글(그리는 것) */
function cellText(row: ListeningRow, column: string): string {
  const value = (row as Record<string, unknown>)[column];
  if (TIME.has(column)) return value === null || value === undefined ? "" : stamp(value as number);
  if (value === null || value === undefined || value === "") return column === "edited" || column === "undoneBy" ? "" : G.values.none;
  if (column === "kind") return named(T.values.kinds, String(value));
  if (column === "evidence") return named(T.values.evidence, String(value));
  if (column === "source") return named(T.values.sources, String(value));
  if (column === "state") return named(T.values.states, String(value));
  if (column === "op") return named(T.values.ops, String(value));
  if (column === "length") return formatDuration(Number(value), "--:--");
  return String(value);
}

// ── 고친 것(저장 전) ──

type NewLink = { id: number; kind: "artist" | "song"; a: string; b: string; artists: string };
type Changes = {
  /** 곡 정보 필드 고치기: 대상 → 고친 필드, 읽을 때의 수정 번호 */
  sets: Map<string, { fields: ListeningFields; expect: number | null }>;
  /** 후보 확인: 대상 → 화면에 표시된 가수와 곡 제목, 읽을 때의 수정 번호 */
  confirms: Map<string, { artists: string[]; title: string; expect: number | null }>;
  /** 자동 짝 끊기: 이름 짝 행 키 → 저장된 두 키 */
  cuts: Map<string, { kind: "artist" | "song"; aKey: string; bKey: string }>;
  /** 수정 되돌리기: 수정 번호 → 그 수정을 보여 준 행(테이블과 행 키) */
  undos: Map<number, { table: ListeningTable; key: string }>;
  newLinks: NewLink[];
};

const emptyChanges = (): Changes => ({ sets: new Map(), confirms: new Map(), cuts: new Map(), undos: new Map(), newLinks: [] });
const changeCount = (c: Changes) => c.sets.size + c.confirms.size + c.cuts.size + c.undos.size + c.newLinks.length;

const splitNames = (value: string) =>
  value
    .split(/\s*,\s*/)
    .map((one) => one.trim())
    .filter(Boolean);

/** 종류 입력(키 그대로나 보이는 이름)을 종류 키로 바꾼다. 모르는 것이면 null */
function kindOf(value: string): EditableKind | null {
  const typed = value.trim();
  const found = EDITABLE_KINDS.find((one) => one === typed || T.values.kinds[one] === typed);
  return found ?? null;
}

/** 셀 하나에 넣은 값을 고친 필드로 바꾼다. 종류를 읽지 못하면 null */
function fieldsOf(column: EditableColumn, value: string): ListeningFields | null {
  if (column === "kind") {
    const kind = kindOf(value);
    return kind ? { kind } : null;
  }
  if (column === "artists") return { artists: splitNames(value) };
  return { [column]: value.trim() || null };
}

/** 고친 필드가 표시할 글. 그 열을 고치지 않았으면 null */
function changedField(fields: ListeningFields | undefined, column: string): string | null {
  if (!fields || !(column in fields)) return null;
  const value = (fields as Record<string, unknown>)[column];
  if (column === "artists") return (value as string[]).join(", ");
  if (column === "kind") return named(T.values.kinds, String(value));
  return value === null ? G.values.none : String(value);
}

type Where = { table: ListeningTable; key: string; column: string | null };

/** 고친 것을 조작 목록으로 바꾼다. 조작마다 결과를 표시할 셀 위치를 함께 돌려준다 */
function opsOf(c: Changes): Array<{ op: ListeningOp; where: Where }> {
  const out: Array<{ op: ListeningOp; where: Where }> = [];
  for (const [target, one] of c.sets) out.push({ op: { op: "set", target, fields: one.fields, expect: one.expect }, where: { table: "tracks", key: target, column: Object.keys(one.fields)[0] ?? null } });
  for (const [target, one] of c.confirms) out.push({ op: { op: "confirm", target, artists: one.artists, title: one.title, expect: one.expect }, where: { table: "tracks", key: target, column: "evidence" } });
  for (const [key, one] of c.cuts) out.push({ op: { op: "cut", ...one }, where: { table: "links", key, column: "state" } });
  for (const [id, where] of c.undos) out.push({ op: { op: "undo", id }, where: { ...where, column: null } });
  for (const one of c.newLinks) {
    const op: ListeningOp = one.kind === "artist" ? { op: "link", kind: "artist", a: one.a.trim(), b: one.b.trim() } : { op: "link", kind: "song", artists: splitNames(one.artists), a: one.a.trim(), b: one.b.trim() };
    out.push({ op, where: { table: "links", key: `new:${one.id}`, column: null } });
  }
  return out;
}

/** 저장 전에 알리는 건수 */
function summaryOf(c: Changes): string[] {
  const parts: string[] = [];
  if (c.sets.size) parts.push(T.changes.sets(c.sets.size));
  if (c.confirms.size) parts.push(T.changes.confirms(c.confirms.size));
  if (c.cuts.size) parts.push(T.changes.cuts(c.cuts.size));
  if (c.newLinks.length) parts.push(T.changes.links(c.newLinks.length));
  if (c.undos.size) parts.push(T.changes.undos(c.undos.size));
  return parts;
}

export { EDITABLE, editable, keyOf, rawText, cellText, emptyChanges, changeCount, kindOf, fieldsOf, changedField, opsOf, summaryOf };
export type { EditableColumn, NewLink, Changes, Where };
