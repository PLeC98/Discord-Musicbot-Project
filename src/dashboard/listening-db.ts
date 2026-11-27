// 청취 기록 표(운영자 패널 DB 브라우저의 "청취 기록")의 읽기와 쓰기. 모양은 contract/listening-db.
// 읽기는 조회 워커가 한다(재생 항목 수만큼 읽고 거르는 동안 봇 스레드가 막히지 않게). 쓰기는 모두 검사한 뒤 한 트랜잭션으로 쓰고, 고친 항목을 곧바로 다시 판정하게 한다.
// 공유 타입이 대시보드 층에 있어 usecases가 아니라 여기 둔다(캐시 DB의 dashboard/track-cache와 같다)

import { botLocale } from "../ui/language.ts";
import { LISTENING_ARTISTS_MAX, LISTENING_COLUMNS, LISTENING_OPS_MAX, LISTENING_PAGE_MAX, LISTENING_TEXT_MAX, isListeningTable, type ListeningOp, type ListeningOpName, type ListeningOpResult, type ListeningPage, type ListeningQuery, type ListeningWritten } from "./contract/listening-db.ts";
import type { FieldProblem } from "./contract/problem.ts";
import { gridQueryOf } from "../rules/grid-query.ts";
import { nameKey, songNode } from "../rules/track-info.ts";
import { codeOf } from "../rules/error-kind.ts";
import type { Code, Params } from "../rules/problems.ts";
import { queryGrid } from "../store/listening-query.ts";
import { listeningDb } from "../store/listening-db.ts";
import { trackInfoOf } from "../store/track-info.ts";
import * as edits from "../store/track-edits.ts";
import { judgeAgain } from "../usecases/track-info.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
import { asText } from "../infra/log/log-text.ts";
const log = logger.child({ category: "dashboard" });

/** 거절. 경로가 문제로 응답한다(errors의 pointer는 읽기면 /filters/<열>, /q, /sort, 쓰기면 /ops/<번호>/<필드>) */
type Refusal = { ok: false; code: Code; params?: Params; errors?: FieldProblem[] };

const refusal = (code: Code, errors?: FieldProblem[], params?: Params): Refusal => ({ ok: false, code, ...(params ? { params } : {}), ...(errors ? { errors } : {}) });

// ── 읽기 ──

/** URL 쿼리를 읽기로(contract의 listeningSearch의 역). 모르는 표, 모르는 열, 같은 키가 여럿, 정렬 열이 겹치면 거절한다 */
function queryOf(search: URLSearchParams): { ok: true; query: ListeningQuery } | Refusal {
  const tables = search.getAll("table");
  const table = tables.length === 1 ? tables[0] : null;
  if (!isListeningTable(table)) return refusal("bad-request");
  const read = gridQueryOf(search, LISTENING_COLUMNS[table], LISTENING_PAGE_MAX);
  if (!read.ok) return read;
  return { ok: true, query: { table, ...read.query } as ListeningQuery };
}

/** 표 하나의 구간을 조회 워커에서 읽는다. 워커가 바쁘면 stats-busy, 실패하면 stats-failed */
async function read(query: ListeningQuery): Promise<{ ok: true; page: ListeningPage } | Refusal> {
  try {
    const reply = await queryGrid(query.table, query, botLocale());
    if (!reply.ok && reply.detail !== undefined) log.warn(L.dashboard.regexFilterFailed({ error: reply.detail }));
    if (!reply.ok) return reply;
    return { ok: true, page: { table: query.table, rows: reply.rows, offset: query.offset, total: reply.total, matched: reply.matched } as ListeningPage };
  } catch (error) {
    return refusal(codeOf(error) === "STATS_BUSY" ? "stats-busy" : "stats-failed");
  }
}

// ── 쓰기 ──

const trimmed = (values: readonly string[]) => values.map((v) => v.trim()).filter(Boolean);
const tooLong = (value: string | null | undefined) => typeof value === "string" && value.length > LISTENING_TEXT_MAX;

type Problem = { field: string; code: Code } | null;

function setProblem(fields: Extract<ListeningOp, { op: "set" }>["fields"]): Problem {
  if (fields.kind === undefined && fields.artists === undefined && fields.title === undefined && fields.work === undefined) return { field: "fields", code: "nothing-to-save" };
  if (fields.artists && (fields.artists.length > LISTENING_ARTISTS_MAX || fields.artists.some(tooLong))) return { field: "fields/artists", code: "bad-request" };
  return tooLong(fields.title) || tooLong(fields.work) ? { field: "fields", code: "bad-request" } : null;
}

// 잇는 두 이름의 키(가수는 이름 키, 곡은 가수 모두와 곡 제목의 키)
const linkKeys = (op: Extract<ListeningOp, { op: "link" }>): [string, string] => (op.kind === "artist" ? [nameKey(op.a), nameKey(op.b)] : [songNode(op.artists, op.a), songNode(op.artists, op.b)]);

function linkProblem(op: Extract<ListeningOp, { op: "link" }>): Problem {
  if (op.kind === "song" && !trimmed(op.artists).length) return { field: "artists", code: "bad-request" };
  const [a, b] = linkKeys(op);
  return !nameKey(op.a) || !nameKey(op.b) || a === b ? { field: "b", code: "bad-request" } : null;
}

// 조작 하나의 값 검사(모양은 request-schemas가 봤다). 걸린 필드의 문제
function problemOf(op: ListeningOp): Problem {
  if (op.op === "set") return setProblem(op.fields);
  if (op.op === "confirm") return !trimmed(op.artists).length || !op.title.trim() ? { field: "artists", code: "bad-request" } : null;
  if (op.op === "link") return linkProblem(op);
  return op.op === "cut" && op.aKey === op.bKey ? { field: "bKey", code: "bad-request" } : null;
}

function validate(ops: ListeningOp[]): { ok: true } | Refusal {
  if (!ops.length) return refusal("nothing-to-save");
  if (ops.length > LISTENING_OPS_MAX) return refusal("too-many-items", undefined, { max: LISTENING_OPS_MAX });
  const errors: FieldProblem[] = [];
  for (const [i, op] of ops.entries()) {
    const problem = problemOf(op);
    if (problem) errors.push({ pointer: `/ops/${i}/${problem.field}`, code: problem.code });
  }
  return errors.length ? refusal(errors[0].code, errors) : { ok: true };
}

const exists = (target: string) => listeningDb.get().prepare("SELECT 1 FROM items WHERE key = ?").get(target) !== undefined;

// 끊는 짝의 표시 이름(자동 짝에서)
function namesOf(kind: string, a: string, b: string): { aName: string | null; bName: string | null } {
  const row = listeningDb.get().prepare("SELECT a_key AS a, a_name AS aName, b_name AS bName FROM name_links WHERE kind = ? AND ((a_key = ? AND b_key = ?) OR (a_key = ? AND b_key = ?)) LIMIT 1").get(kind, a, b, b, a) as { a: string; aName: string | null; bName: string | null } | undefined;
  if (!row) return { aName: null, bName: null };
  return row.a === a ? { aName: row.aName, bName: row.bName } : { aName: row.bName, bName: row.aName };
}

// 항목에 거는 수정(set, confirm) 하나
function applyItem(op: Extract<ListeningOp, { op: "set" | "confirm" }>, by: string, at: number, touched: Set<string>): ListeningOpResult {
  if (!exists(op.target)) return { ok: false, code: "gone" };
  const current = edits.currentEditOf(op.target);
  if (current !== op.expect) return { ok: false, code: "changed", current };
  if (op.op === "confirm") {
    const info = trackInfoOf(op.target);
    const same = info?.evidence === "candidate" && nameKey(info.title ?? "") === nameKey(op.title) && info.artists.map(nameKey).join("|") === trimmed(op.artists).map(nameKey).join("|");
    if (!same) return { ok: false, code: "not-candidate" };
  }
  const edit = op.op === "set" ? { op: "set" as const, target: op.target, fields: { ...op.fields, ...(op.fields.artists ? { artists: trimmed(op.fields.artists) } : {}) } } : { op: "confirm" as const, target: op.target, artists: trimmed(op.artists), title: op.title.trim() };
  touched.add(op.target);
  return { ok: true, id: edits.addEdit(edit, by, at) };
}

// 이름에 거는 수정(link, cut) 하나
function applyName(op: Extract<ListeningOp, { op: "link" | "cut" }>, by: string, at: number): ListeningOpResult {
  if (op.op === "link") {
    const [a, b] = linkKeys(op);
    if (edits.activePairOf("link", op.kind, a, b) !== null) return { ok: false, code: "already" };
    return { ok: true, id: edits.addEdit({ op: "link", kind: op.kind, aKey: a, bKey: b, aName: op.a.trim(), bName: op.b.trim() }, by, at) };
  }
  if (edits.activePairOf("cut", op.kind, op.aKey, op.bKey) !== null) return { ok: false, code: "already" };
  return { ok: true, id: edits.addEdit({ op: "cut", kind: op.kind, aKey: op.aKey, bKey: op.bKey, ...namesOf(op.kind, op.aKey, op.bKey) }, by, at) };
}

// 조작 하나를 쓴다(트랜잭션 안). touched: 다시 판정할 대상
function apply(op: ListeningOp, by: string, at: number, touched: Set<string>): ListeningOpResult {
  if (op.op === "set" || op.op === "confirm") return applyItem(op, by, at, touched);
  if (op.op === "link" || op.op === "cut") return applyName(op, by, at);
  const edit = edits.editOf(op.id);
  if (!edit) return { ok: false, code: "gone" };
  if (!edits.undoEdit(op.id, by, at)) return { ok: false, code: "already" };
  if (edit.target) touched.add(edit.target);
  return { ok: true };
}

const OP_NAMES: Record<ListeningOpName, string> = { set: "set", confirm: "confirm", link: "link", cut: "cut", undo: "undo" };

/**
 * 조작 목록을 쓴다. 모두 검사해 하나라도 걸리면 아무것도 쓰지 않고 거절한다. 결과는 조작 순서 그대로(조작마다 성공하거나 막힌다).
 * 쓴 뒤 고친 항목을 다시 판정하고, 이름 짝을 바꿨으면 이미 확인된 곡의 색인을 다시 만들게 한다. by: 로그와 수정 내역에 남길 사람
 */
function write(ops: ListeningOp[], by: string, at = Date.now()): { ok: true; written: ListeningWritten } | Refusal {
  const valid = validate(ops);
  if (!valid.ok) return valid;
  const touched = new Set<string>();
  const results = listeningDb.get().transaction(() => ops.map((op) => apply(op, by, at, touched)))();
  judgeAgain([...touched], true);
  const counts = new Map<ListeningOpName, { done: number; failed: number }>();
  for (const [i, op] of ops.entries()) {
    const count = counts.get(op.op) ?? { done: 0, failed: 0 };
    count[results[i].ok ? "done" : "failed"]++;
    counts.set(op.op, count);
  }
  const summary = [...counts].map(([name, { done, failed }]) => asText(L.dashboard.cacheOpCount({ op: OP_NAMES[name], count: done + failed, failed }))).join(", ");
  log.warn({ sub: "admin" }, L.dashboard.listeningEditsSaved({ summary, by }));
  return { ok: true, written: { results } };
}

export { queryOf, read, write };
export type { Refusal };
