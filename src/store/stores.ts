// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// DB 파일들을 함께 열고 닫는다. 구조 버전이 맞지 않으면 어느 파일이든 열지 않고 멈춘다(store/sqlite). 무엇을 어느 파일에 두나:
//   settings.db  사람이 정한 값(서버별 설정, 설정 문서, 비밀값). 삭제하지 않는다. 멈출 때 그 DB를 만든 버전의 봇으로 실행하라고 안내한다
//   users.db     해당 사용자 본인이 정한 값(개인 언어). 설정 스냅샷과 따로 둔다(복원해도 되돌아가지 않게). 멈출 때 settings.db처럼 그 DB를 만든 버전의 봇으로 실행하라고 안내한다
//   state.db     다시 시작했을 때 이어 갈 실행 상태(저장된 대기열, 음성 채널 상태, 재생 패널 위치). 멈출 때 삭제하고 다시 시작하라고 안내한다
//   cache.db     다시 다운로드하면 되는 것(캐시 파일 기록, 오디오 링크 데이터, 직접 지정한 음원, 외부 서비스의 응답). 같다. 오디오 캐시 초기화는 선택한 것의 표를 비운다
//   ai-requests.db  AI 리퀘스트 로그, 사용량 통계. 같다. 오디오 캐시 초기화, 백업과 무관하다
//   sessions.db  대시보드 로그인 세션과 그 세션의 디스코드 토큰(암호문). 같다(잃는 것은 로그인뿐이다). 세션을 다루는 것은 dashboard/session-store
//   listening.db 청취 기록(서버 기록, 개인 기록, 곡 정보). 다시 만들 수 없어 멈출 때 삭제하라고 하지 않고 옮기라고 안내한다

import path from "path";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "core" });
import { PROJECT } from "../infra/project-paths.ts";
import { fileBytes } from "./sqlite.ts";
import type { DbFile, Health } from "./sqlite.ts";
import type { LogText } from "../infra/log/log-text.ts";
import { settingsDb } from "./settings-db.ts";
import { usersDb } from "./users-db.ts";
import { stateDb } from "./state-db.ts";
import { cacheDb } from "./cache-db.ts";
import { aiLogDb } from "./ai-log-db.ts";
import { sessionDb } from "./session-db.ts";
import { listeningDb } from "./listening-db.ts";
import { L } from "../infra/log/text.ts";

// 여는 순서. 설정이 깨졌으면 다른 파일을 건드리기 전에 멈춘다
const FILES: DbFile[] = [settingsDb, usersDb, stateDb, cacheDb, aiLogDb, sessionDb, listeningDb];

/** dir: DB를 둘 폴더. 운영은 database/, 테스트는 임시 폴더. 하나라도 못 열면 연 것을 닫고 예외를 던진다 */
function open(dir = PROJECT.database) {
  try {
    for (const file of FILES) openOne(file, dir);
  } catch (error) {
    close();
    throw error;
  }
  log.info({ tags: ["startup"] }, L.core.databasesOpened());
}

// 못 열면 어느 파일인지 오류에 단다(dbFile: 그 파일의 라벨). 설정 DB면 기동이 복원하는 법을 알린다
function openOne(file: DbFile, dir: string) {
  try {
    file.open(path.join(dir, file.spec.fileName));
  } catch (error) {
    throw Object.assign(error as Error, { dbFile: file.spec.fileName });
  }
}

/**
 * 기동 시 열기 전에 파일마다 깨졌는지 본다(store/sqlite의 health). fileName: 파일 이름, label: 로그 이름,
 * lost: 지우고 새로 만들 수 있는 파일이면 잃는 것(다시 만들 수 없는 파일은 없다)
 */
function inspect(dir = PROJECT.database): Array<{ fileName: string; label: LogText; lost: LogText | null; health: Health }> {
  return FILES.map((file) => ({ fileName: file.spec.fileName, label: file.spec.label, lost: "lost" in file.spec.onMismatch ? file.spec.onMismatch.lost : null, health: file.health(path.join(dir, file.spec.fileName)) }));
}

function close() {
  for (const file of FILES) file.close();
}

/** 봇 상태 탭: DB 파일 크기 합(-wal 포함), 그 폴더, 행 수(오디오 링크 데이터, 직접 지정한 음원, SponsorBlock 구간, 저장된 대기열) */
function dbStats() {
  const count = (file: DbFile, table: string) => (file.get().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  const files = FILES.map((file) => file.get().name);
  return {
    dir: path.dirname(cacheDb.get().name),
    bytes: files.reduce((sum, file) => sum + fileBytes(file), 0),
    lookups: count(cacheDb, "track_lookup"),
    pins: count(cacheDb, "pinned_sources"),
    sponsorSegments: count(cacheDb, "sponsorblock_cache"),
    sessions: count(stateDb, "player_sessions"),
  };
}

export { open, close, inspect, dbStats };
