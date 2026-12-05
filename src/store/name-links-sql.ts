// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 실제로 쓰는 이름 짝을 읽는 SQL. 판정이 남긴 자동 짝에서 사람이 끊은 짝을 빼고, 사람이 이은 짝(target은 "edit:수정 번호")을 더한다.
// 봇 스레드와 통계 조회 워커가 같은 SQL을 써야 두 곳의 이름 그룹이 같다. 워커에서도 불러오므로 다른 모듈을 불러오지 않는다

// 끊기는 정확히 그 두 키 사이의 짝만 뺀다(묶는 순서와 상관없이 같은 결과)
const NOT_CUT = `NOT EXISTS (
    SELECT 1 FROM track_edits e
    WHERE e.op = 'cut' AND e.undone_at IS NULL AND e.kind = l.kind
      AND ((e.a_key = l.a_key AND e.b_key = l.b_key) OR (e.a_key = l.b_key AND e.b_key = l.a_key))
  )`;

/** 사람이 이은 짝 */
const MANUAL_LINKS_SQL = `
  SELECT 'edit:' || e.id AS target, e.kind, e.a_key AS a, e.b_key AS b, e.a_name AS aName, e.b_name AS bName, 'edit' AS source
  FROM track_edits e
  WHERE e.op = 'link' AND e.undone_at IS NULL`;

/** 실제로 쓰는 이름 짝 전부(한 번에) */
const EFFECTIVE_LINKS_SQL = `
  SELECT l.target, l.kind, l.a_key AS a, l.b_key AS b, l.a_name AS aName, l.b_name AS bName, l.source
  FROM name_links l
  WHERE ${NOT_CUT}
  UNION ALL ${MANUAL_LINKS_SQL}`;

/** 끊지 않은 자동 짝 중 rowid가 @after 초과 @until 이하인 것(나눠 읽기). 다 읽은 뒤 사람이 이은 짝(MANUAL_LINKS_SQL)을 더하면 EFFECTIVE_LINKS_SQL과 같다 */
const AUTO_LINKS_RANGE_SQL = `
  SELECT l.target, l.kind, l.a_key AS a, l.b_key AS b, l.a_name AS aName, l.b_name AS bName, l.source
  FROM name_links l
  WHERE l.rowid > @after AND l.rowid <= @until AND ${NOT_CUT}`;

export { EFFECTIVE_LINKS_SQL, AUTO_LINKS_RANGE_SQL, MANUAL_LINKS_SQL };
