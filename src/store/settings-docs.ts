// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 설정 문서(settings.db의 documents). 이름 → JSON + 저장 번호.
// 저장할 때 받은 번호가 지금 번호와 다르면 거절한다(다른 탭, 다른 사람이 그사이 저장했다). 문서 형식은 읽는 쪽이 맞춘다

import Database from "better-sqlite3";
import fs from "fs";
import logger from "../infra/log/logger.ts";
import { codedError, codeOf, messageOf } from "../rules/error-kind.ts";
import { settingsDb } from "./settings-db.ts";
import { L } from "../infra/log/text.ts";
import { logTextError } from "../infra/log/log-text.ts";
const log = logger.child({ category: "config" });

/** 문서 하나. 없으면 data는 null, revision은 0 */
type Doc = { data: unknown; revision: number };

const conn = () => settingsDb.get();

// 망가진 문서는 없는 것으로(읽는 쪽이 기본값으로 돈다)
function parse(name: string, raw: string | undefined): unknown {
  if (raw === undefined) return null;
  try {
    return JSON.parse(raw);
  } catch (error) {
    log.warn(L.config.settingsDocParseFailed({ name, error: messageOf(error) }));
    return null;
  }
}

function read(name: string): Doc {
  const row = conn().prepare("SELECT data_json, revision FROM documents WHERE name = ?").get(name) as { data_json: string; revision: number } | undefined;
  return { data: parse(name, row?.data_json), revision: row?.revision ?? 0 };
}

/** 쓸 문서 하나. revision은 화면이 읽었을 때의 번호 */
type Write = { name: string; data: unknown; revision: number };

function writeOne({ name, data, revision }: Write): number {
  const now = read(name).revision;
  if (now !== revision) throw codedError("REVISION_CONFLICT", L.config.settingsDocConflict({ name, readRevision: revision, currentRevision: now }));
  conn()
    .prepare(
      `INSERT INTO documents (name, data_json, revision) VALUES (?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET data_json = excluded.data_json, revision = excluded.revision`,
    )
    .run(name, JSON.stringify(data), now + 1);
  return now + 1;
}

/** 번호가 지금 번호와 다르면 REVISION_CONFLICT 예외를 던진다. 새 번호를 돌려준다 */
const write = (name: string, data: unknown, revision: number): number => writeAll([{ name, data, revision }])[0];

/** 여러 문서를 한 트랜잭션으로. 하나라도 실패하면 아무것도 쓰지 않는다. 새 번호들을 같은 순서로 돌려준다 */
function writeAll(writes: Write[]): number[] {
  return conn().transaction(() => writes.map(writeOne))();
}

/** 문서를 모두 삭제한다(봇 설정 초기화: 읽는 쪽이 기본값을 쓴다. 기본값을 써 넣으면 그 버전의 기본값이 굳는다). 메모리는 호출한 쪽이 다시 읽는다 */
function removeAll(): number {
  return conn().prepare("DELETE FROM documents").run().changes;
}

/** 저장된 문서 이름(초기화 카드) */
function names(): string[] {
  return conn().prepare("SELECT name FROM documents").pluck().all() as string[];
}

/**
 * 봇이 켜지지 않은 채(스크립트) 문서 하나를 읽는다. 읽기 전용으로 열고 바로 닫는다(파일을 만들지 않고 구조도 건드리지 않는다).
 * 파일이 없거나 문서가 없으면 null. 파일은 있는데 읽지 못하면 경고하고 null, strict면 예외를 던진다(없음과 읽지 못함을 구분한다)
 */
function peek(file: string, name: string, { strict = false } = {}): unknown {
  if (!fs.existsSync(file)) return null;
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const row = db.prepare("SELECT data_json FROM documents WHERE name = ?").get(name) as { data_json: string } | undefined;
    return parse(name, row?.data_json);
  } catch (error) {
    if (codeOf(error) === "SQLITE_ERROR" && /^no such table/.test(messageOf(error))) return null; // 표가 없다(옛 파일)
    if (strict) throw logTextError(L.config.settingsDbReadFailed({ file, doc: name, error: codeOf(error) ?? messageOf(error) }), { cause: error });
    log.warn(L.config.settingsDbQueryFailed({ file, doc: name, error: codeOf(error) ?? messageOf(error) }));
    return null;
  } finally {
    db.close();
  }
}

export { read, write, writeAll, removeAll, names, peek };
export type { Doc, Write };
