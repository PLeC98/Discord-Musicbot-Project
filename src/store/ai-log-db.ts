// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// AI 리퀘스트 로그 DB(ai-requests.db). AI 보조가 모델과 주고받은 것(requests)과 그 가벼운 통계(usage)를 둔다.
// requests는 원문까지 담아 무거워 저장 용량(AI_LOG_MAX_MB)을 넘으면 오래된 것부터 삭제한다. usage는 가벼워 삭제하지 않는다(로그를 삭제해도 통계는 남는다).
// 설정이 아니므로 백업, 내보내기에는 담지 않는다.
// 구조 버전이 맞지 않으면 열지 않고 멈춘다(삭제하고 다시 시작하라고 안내한다). 표를 더하기만 하면 버전을 올리지 않는다.

import { DbFile } from "./sqlite.ts";
import { koMatch } from "../rules/ko-search.ts";
import type { Db } from "./sqlite.ts";
import { L } from "../infra/log/text.ts";

const aiLogDb = new DbFile({
  label: L.core.aiLogDbLabel(),
  fileName: "ai-requests.db",
  version: 1,
  synchronous: "NORMAL",
  onMismatch: { lost: L.core.aiLogDbLost() },
  // 삭제한 공간을 파일에서 돌려준다(로그를 계속 순환 삭제하고, 비우면 파일도 줄어야 한다)
  autoVacuum: "INCREMENTAL",
  createTables,
});

function createTables(db: Db) {
  // 목록의 한국어 검색(조합 중인 글자, 초성). 화면의 실시간 필터와 같은 규칙이고, 연결마다 단다
  db.function("ko_match", { deterministic: true }, (text: unknown, q: unknown) => (koMatch(String(text ?? ""), String(q ?? "")) ? 1 : 0));
  db.exec(`
            -- 주고받은 것 하나. 키는 쓰기 전에 가렸다. 토큰 열이 NULL이면 못 읽었다. cost_usd가 NULL이면 가격 모름
            CREATE TABLE IF NOT EXISTS requests (
                id                INTEGER PRIMARY KEY AUTOINCREMENT,
                at                INTEGER NOT NULL,
                source            TEXT NOT NULL,
                provider          TEXT NOT NULL,
                model             TEXT NOT NULL DEFAULT '',
                name              TEXT NOT NULL DEFAULT '',
                url               TEXT NOT NULL,
                method            TEXT NOT NULL,
                status            INTEGER,
                ok                INTEGER NOT NULL,
                aborted           INTEGER NOT NULL DEFAULT 0,
                took_ms           INTEGER NOT NULL,
                first_ms          INTEGER,
                attempt           INTEGER NOT NULL DEFAULT 1,
                guild_id          TEXT,
                genre             TEXT,
                candidates        INTEGER,
                input_tokens      INTEGER,
                output_tokens     INTEGER,
                cached_tokens     INTEGER,
                reasoning_tokens  INTEGER,
                cost_usd          REAL,
                error             TEXT,
                truncated         INTEGER NOT NULL DEFAULT 0,
                size_bytes        INTEGER NOT NULL,
                request_headers   TEXT NOT NULL,
                request_body      TEXT NOT NULL,
                response          TEXT NOT NULL
            );

            -- 통계 한 행(requests와 같은 요청, 원문 없이). day는 봇 시간대의 YYYY-MM-DD
            CREATE TABLE IF NOT EXISTS usage (
                id                INTEGER PRIMARY KEY AUTOINCREMENT,
                at                INTEGER NOT NULL,
                day               TEXT NOT NULL,
                source            TEXT NOT NULL,
                provider          TEXT NOT NULL,
                model             TEXT NOT NULL DEFAULT '',
                name              TEXT NOT NULL DEFAULT '',
                guild_id          TEXT,
                ok                INTEGER NOT NULL,
                took_ms           INTEGER NOT NULL,
                input_tokens      INTEGER NOT NULL DEFAULT 0,
                output_tokens     INTEGER NOT NULL DEFAULT 0,
                cached_tokens     INTEGER NOT NULL DEFAULT 0,
                reasoning_tokens  INTEGER NOT NULL DEFAULT 0,
                cost_usd          REAL
            );
            CREATE INDEX IF NOT EXISTS idx_usage_at ON usage(at);
        `);
}

export { aiLogDb };
