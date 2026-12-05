// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널 DB 브라우저의 캐시 DB 문구. 격자가 함께 쓰는 문구는 db-grid에 있다.
// 단어는 DB 도구, 엑셀에서 흔히 쓰는 말 그대로 쓴다(테이블, 행, 열, 셀, 필터, 헤더, 정렬). 셀 툴팁은 값만으로 알 수 없는 것에만 단다

import type { TrackCacheTable, TrackFileUse } from "../../../src/dashboard/contract/track-cache.ts";

const tables: Record<TrackCacheTable, string> = { requests: "링크 데이터", files: "캐시 파일", age: "연령 제한" };

/** 열 이름 */
const columns: Record<string, string> = {
  requestKey: "요청",
  platform: "플랫폼",
  title: "제목",
  artist: "아티스트",
  audioUrl: "재생 음원",
  pinnedAt: "지정 시각",
  file: "파일 상태",
  size: "크기",
  plays: "재생 수",
  lastPlayedAt: "마지막 재생",
  ageMarkedAt: "연령 제한",
  check: "재생 테스트",
  audioKey: "캐시 키",
  channel: "채널",
  status: "상태",
  duration: "길이",
  downloadedAt: "다운로드 시각",
  requests: "요청 수",
  videoId: "영상 ID",
  markedAt: "등록 시각",
  source: "원본",
};
/** 열 헤더 툴팁: 이름만으로 뜻이 덜 읽히는 열 */
const columnTips: Record<string, string> = {
  requestKey: "봇이 받은 요청(링크, 자동재생이면 그 출처의 키)",
  audioUrl: "이 요청에 재생하는 음원. 편집하면 직접 지정한 음원이 되고, 지정하지 않은 행은 봇이 자동으로 찾은 음원이에요",
  pinnedAt: "음원을 직접 지정한 시각. 비어 있으면 자동으로 찾은 음원이에요",
  audioKey: "캐시 파일을 가리키는 키(유튜브 yt:, 사운드클라우드 sc:, 직접 링크 dl:)",
  requests: "이 캐시 파일을 재생 음원으로 쓰는 요청 수",
  source: "다운로드한 뒤 원본을 확인한 결과. 재생 테스트를 하거나, 캐시로 재생한 곡을 봇이 주기적으로 확인해요",
};

const tools = {
  newRow: "새 행: 아직 재생한 적 없는 요청에 음원을 미리 지정해요",
  newRowOff: "새 행은 링크 데이터 테이블에서만 추가할 수 있어요",
  probe: "재생 테스트",
  probeTip: "선택한 행의 음원이 지금 재생되는지 확인해요. 캐시 파일이 있으면 원본이 바뀌었는지도 봐요. 저장과 상관없이 바로 실행돼요",
  probing: (n: number) => `재생 테스트 중 ${n}`,
};

const cellMenu = {
  unpin: "음원 지정 해제",
  clearResult: "자동 검색 결과 지우기",
  deleteFile: (n: number) => (n > 1 ? `캐시 파일 삭제 (요청 ${n}개가 공유)` : "캐시 파일 삭제"),
  clearAge: "연령 제한 해제",
  openRequest: "요청 링크 열기",
  openAudio: "음원 링크 열기",
  probe: "재생 테스트",
};

/** 셀 값 */
const values = {
  file: { cached: "있음", downloading: "다운로드 중", error: "오류", none: "없음" },
  status: { cached: "완료", downloading: "다운로드 중", error: "오류", none: "없음" },
  checkOk: "재생 가능",
  checkLive: "라이브",
  checkFail: "재생 불가",
  source: { same: "같음", changed: "바뀜", ok: "재생 가능", gone: "원본 없음" },
};

/** 셀 툴팁. 값만으로는 알 수 없는 것(재생 불가 원인, 저장 실패 원인)에만 단다 */
const tips = {
  checkFailed: (reason: string, when: string) => `${reason} (${when} 테스트)`,
  /** 지정한 음원이 라이브: 라이브는 지정할 수 없어 틀 때 원래 요청으로 다시 찾는다 */
  pinnedLive: "라이브는 지정할 수 없어요. 틀 때 원래 요청으로 다시 찾아요",
  sourceChanged: (when: string) => `원본이 바뀌었어요. 캐시 파일을 삭제하면 다음 재생 때 새로 받아요 (${when} 확인)`,
  sourceOk: (when: string) => `재생은 되지만 캐시와 같은 원본인지는 알 수 없어요 (${when} 확인)`,
  sourceGone: (reason: string, when: string) => `${reason}. 캐시 파일은 그대로 재생해요 (${when} 확인)`,
};

/** 격자 아래 상태 줄에 잠깐 보이는 안내 */
const hints = {
  cantClear: (column: string) => `${column} 셀은 지울 수 없어요`,
  cantClearRow: "행을 삭제하려면 행 번호를 선택한 뒤 Delete를 눌러 주세요",
  tooMany: (max: number) => `한 번에 ${max}행까지 삭제할 수 있어요`,
};

const editPane = {
  readonly: "봇이 채우는 값이라 편집할 수 없어요.",
  kinds: { youtube: "유튜브 영상", soundcloud: "사운드클라우드 곡", direct: "직접 링크 오디오", spotify: "스포티파이", search: "검색어", unknown: "알 수 없는 링크" } as Record<string, string>,
  audioInfo: (kind: string, key: string) => `${kind} · 캐시 키 ${key}`,
  pinNote: "지정한 음원은 다음에 이 요청을 재생할 때부터 써요. 이미 대기열에 든 곡은 그대로예요.",
  unpinTo: (ledger: string) => `지정을 해제하면 자동으로 찾은 음원으로 돌아가요: ${ledger}`,
  unpinToNone: "지정을 해제하면 다음 재생 때 음원을 다시 찾아요.",
  sameAsRequest: "요청 링크를 그대로 재생해요.",
};

const changes = {
  summary: (n: number, parts: string[]) => `변경 ${n}건: ${parts.join(", ")}. 저장해야 반영돼요.`,
  pins: (n: number) => `음원 지정 ${n}`,
  unpins: (n: number) => `지정 해제 ${n}`,
  clears: (n: number) => `자동 검색 결과 지우기 ${n}`,
  rows: (n: number) => `요청 삭제 ${n}`,
  files: (n: number) => `캐시 파일 삭제 ${n}`,
  ages: (n: number) => `연령 제한 해제 ${n}`,
  newRows: (n: number) => `새 행 ${n}`,
};
const legend = { pinned: "직접 지정한 음원(재생 음원 열을 편집해 지정)" };

/** 저장 결과(실패한 셀의 원인) */
const results = {
  changed: "그사이 봇이 이 값을 바꿨어요. 새로고침한 뒤 다시 편집해 주세요",
  gone: "그사이 삭제된 행이에요",
  downloading: "캐시 파일을 다운로드하는 중이라 삭제하지 않았어요",
  failed: "캐시 파일을 삭제하지 못했어요(다른 프로그램이 열고 있을 수 있어요)",
  inUse: { playing: "재생 중인 곡이라 삭제하지 않았어요", queued: "대기열 앞쪽 곡이라 삭제하지 않았어요", "saved-session": "저장된 대기열 앞쪽 곡이라 삭제하지 않았어요", exporting: "내보내는 중이라 삭제하지 않았어요", measuring: "볼륨을 재는 중이라 삭제하지 않았어요", fingerprinting: "소리 지문을 만드는 중이라 삭제하지 않았어요" } as Record<TrackFileUse, string>,
  doneTitle: "캐시 DB에 저장했어요",
};

const botChanged = "새 변경 사항 불러오기";
const loadFailed = "캐시 DB를 불러오지 못했어요.";
const probeFailed = "재생 테스트를 시작하지 못했어요.";

export { tables, columns, columnTips, tools, cellMenu, values, tips, hints, editPane, changes, legend, results, botChanged, loadFailed, probeFailed };
