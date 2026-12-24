// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그 파일 보기의 모양(/api/admin/logs/files, /api/admin/logs/file, /api/admin/logs/file/download). 봇과 화면이 같이 읽으므로 Node를 import하지 않는다.
// 줄은 실시간 로그와 같은 필드이고(levels의 WireFields), 필터도 실시간 로그와 같다(matchesLog).
// 페이지는 파일 안의 바이트 위치(offset)로 넘긴다. 지금 쓰는 파일은 꽉 차면 이름이 바뀌어 떼어지므로, 파일은 첫 줄의 시각(since)으로 알아본다

import { koMatch } from "../../rules/ko-search.ts";
import type { LevelName, WireFields } from "../../infra/log/levels.ts";

/** 한 페이지에 받는 줄 수, 그 상한 */
const FILE_PAGE_LINES = 300;
const FILE_PAGE_MAX = 500;
/** 시각으로 갔을 때 그 줄 뒤로 함께 받는 줄 수(그 줄이 페이지의 맨 끝에 붙지 않게) */
const AT_AFTER_LINES = 50;
/** 검색어의 상한(글자 수). 넘으면 앞부분만 쓴다(자음 검색어가 길면 찾는 시간이 그만큼 는다) */
const LOG_SEARCH_MAX = 200;

/** 로그 파일 하나. 줄이 없으면 firstAt, lastAt은 0 */
type LogFile = {
  name: string;
  size: number;
  modifiedAt: number;
  /** 지금 쓰는 파일 */
  current: boolean;
  firstAt: number;
  lastAt: number;
  lines: number;
  /** 파일에 나온 카테고리, 태그(필터 선택지) */
  categories: string[];
  tags: string[];
};
/** 파일 목록. 지금 쓰는 파일이 먼저, 떼어 낸 파일은 최근 것부터. enabled: 파일 로그를 쓰는지(껐어도 이전에 쓴 파일은 남아 있을 수 있다) */
type LogFileList = { enabled: boolean; files: LogFile[] };

/** 파일의 한 줄. offset은 그 줄이 시작하는 바이트 위치(다음 페이지의 커서) */
type FileLine = WireFields & { offset: number };
/**
 * 한 페이지. name, since는 읽은 파일(보던 파일이 떼어졌으면 떼어 낸 파일의 이름이 온다). more는 앞에, later는 뒤에 줄이 더 있다.
 * matches는 검색어가 있을 때 필터를 모두 건 채 파일 전체에서 맞은 줄 수(처음 받는 페이지에만: before, after 없이)
 */
type FilePage = { name: string; since: number; lines: FileLine[]; more: boolean; later: boolean; matches?: number };

/** 필터. 비운 필드는 필터링하지 않는다 */
type LogFilter = { levels?: ReadonlySet<LevelName>; category?: string; tag?: string; q?: string };

/** 줄이 필터에 맞는지. 검색은 글, 카테고리, 하위 카테고리, 태그, 문구 코드(값 안의 것 포함)에서 한다(조합 중인 한글, 초성도) */
function matchesLog(line: Pick<WireFields, "level" | "text" | "category" | "sub" | "tags" | "events">, filter: LogFilter): boolean {
  if (filter.levels && !filter.levels.has(line.level)) return false;
  if (filter.category && line.category !== filter.category) return false;
  if (filter.tag && !(line.tags ?? []).includes(filter.tag)) return false;
  const q = filter.q?.trim();
  return !q || [line.text, line.category ?? "", line.sub ?? "", ...(line.tags ?? []), ...(line.events ?? [])].some((one) => koMatch(one, q));
}

export { FILE_PAGE_LINES, FILE_PAGE_MAX, AT_AFTER_LINES, LOG_SEARCH_MAX, matchesLog };
/** 운영자 감사 기록 파일 목록(최신순). 감사 기록(audit-날짜)과 파기 기록(erasures-월) 파일 */
type AuditFileList = { files: Array<{ name: string; bytes: number }> };

export type { LogFile, LogFileList, FileLine, FilePage, LogFilter, AuditFileList };
