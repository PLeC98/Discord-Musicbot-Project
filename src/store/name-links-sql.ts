// 실제로 쓰는 이름 짝을 읽는 SQL. 판정이 남긴 자동 짝에서 사람이 끊은 짝을 빼고, 사람이 이은 짝을 더한다.
// 봇 스레드(이미 확인된 곡의 색인)와 통계 조회 워커가 같은 SQL을 써서 두 곳의 묶음이 달라지지 않는다(워커에서도 불러올 수 있게 다른 모듈을 불러오지 않는다).
// 끊기는 정확히 그 두 키 사이의 짝만 뺀다(묶는 순서와 상관없이 같은 결과). 사람이 이은 짝의 target은 "edit:수정 번호"다

const EFFECTIVE_LINKS_SQL = `
  SELECT l.target, l.kind, l.a_key AS a, l.b_key AS b, l.a_name AS aName, l.b_name AS bName, l.source
  FROM name_links l
  WHERE NOT EXISTS (
    SELECT 1 FROM track_edits e
    WHERE e.op = 'cut' AND e.undone_at IS NULL AND e.kind = l.kind
      AND ((e.a_key = l.a_key AND e.b_key = l.b_key) OR (e.a_key = l.b_key AND e.b_key = l.a_key))
  )
  UNION ALL
  SELECT 'edit:' || e.id, e.kind, e.a_key, e.b_key, e.a_name, e.b_name, 'edit'
  FROM track_edits e
  WHERE e.op = 'link' AND e.undone_at IS NULL`;

export { EFFECTIVE_LINKS_SQL };
