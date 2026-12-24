// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널: 자동재생 탭(장르 목록, 장르 편집, 출처 편집, 전역 설정)

import { formatNumber } from "../../../dashboard/src/utils/locale.ts";

// 목록
const title = "자동재생";
const enable = "자동재생 켜기";
/** 장르 목록의 헤더(뒤에 개수가 붙는다) */
const genres = "장르";
const addGenre = "장르 추가";
const imported = (count: number) => `장르 ${count}개를 불러왔어요`;
const importedNote = (renamed: number) => (renamed ? `저장하면 반영돼요. 식별자가 겹친 ${renamed}개는 뒤에 숫자를 붙였어요.` : "저장하면 반영돼요.");
const importedAll = "자동재생 설정을 불러왔어요";
const importOneAll = "전체 내보내기 파일은 하나만 불러올 수 있어요";
const importBad = "장르 파일이 아니라 불러오지 않았어요";
const importDropped = "이 봇이 지원하지 않는 출처는 빼고 불러왔어요";
const droppedLine = (genre: string, types: string[]) => `${genre}: ${types.join(", ")}`;
const importOver = (count: number, max: number) => `장르는 ${max}개까지라 ${count}개는 불러오지 않았어요`;
const atMost = (max: number) => `${max}개까지만 추가할 수 있어요`;
const desc = "자동재생에 사용할 장르와 장르마다 곡을 가져올 출처를 설정해요.";
const global = "전역 설정";
const dragToReorder = "드래그해서 순서 바꾸기";
const noName = "이름 없음";
const sourceCount = (count: number) => `출처 ${count}`;
const empty = "장르가 없어요. 위의 +로 추가해요";
const savedNote = "다음 자동재생부터 반영돼요";
/** 자동재생을 껐거나 장르가 없게 저장했다. 켜 둔 서버의 자동재생도 함께 꺼진다 */
const savedOffNote = "바로 반영돼요";

// 장르 편집
const label = "표시 이름";
const labelPlaceholder = "표시 이름(비우면 식별자)";
const id = "식별자";
const idPlaceholder = "영어로 짧게(예: rock)";
const idTip = "봇 내부 구분과 AI 판정 프롬프트의 {{genre}}에 쓰여요. 영어로 작성하길 권장해요(예: k-pop, lo-fi).\n재생 중인 장르의 식별자를 바꾸면 그 서버는 장르를 다시 선택해야 해요.";
const removeGenre = "이 장르 삭제";
const exportGenre = "이 장르 내보내기";
const sources = "출처";
const sourcesDesc = "가중치가 높은 출처의 곡을 더 자주 선택하며, 곡을 가져오지 못하는 출처는 건너뛰어요.";
const overrides = "전역 설정 오버라이드";
const minDuration = "최소 길이(초)";
const maxDuration = "최대 길이(초)";
const currentGlobal = (value: number | string) => `현재 전역 값 ${value}`;
const noGlobalLimit = "전역 제한 없음";

// 검사
const problems = {
  noName: "식별자가 없어요",
  duplicate: "같은 식별자의 장르가 있어요",
  /** 식별자가 빈 장르를 검사에 넘길 때 쓰는 이름 */
  unnamed: "식별자 없는 장르",
  unknownType: (type: string) => `${type}: 알 수 없는 종류예요. 이 봇은 지원하지 않아요.`,
  unusable: (label: string) => `출처: ${label}\n${label} 키가 없어 해당 출처를 사용하지 않아요. 운영자 패널의 API 키 탭에서 입력해 주세요.`,
};

// 출처 편집
const source = {
  weight: "가중치",
  weightTip: "선택될 확률. 비우면 1",
  remove: "이 출처 삭제",
  typesLoading: "출처 종류를 불러오는 중이에요.",
  typesFailed: "출처 종류 목록을 불러오지 못했어요. 새로고침하면 다시 불러와요.",
  unknownType: "알 수 없는 종류예요. 이 봇은 지원하지 않아요.",
  unusable: (label: string) => `${label} 키가 없어 해당 출처를 사용하지 않아요. 운영자 패널의 API 키 탭에서 입력해 주세요.`,
  noKey: " (키 없음)",
  listSuggest: "입력하면 후보가 표시돼요. 후보에 없는 값은 입력하고 Enter",
  listPlain: "하나씩 입력하고 Enter",
  openUrl: "새 탭에서 열기",
  deepClose: "상세 설정 접기",
  deepOpen: (count: number) => `상세 설정 ${count}개 펼치기`,
  window: (depth: number) => `곡이 너무 많으면 상위 ${formatNumber(depth)}곡 중에서 선택해요.`,
  addPlaceholder: "출처 추가…",
  add: "출처 추가",
  none: "출처가 하나는 있어야 해요.",
};

// 전역 설정
const defaults = {
  desc: "곡 수 설정 외에는 장르별로 오버라이드가 가능해요.",
  prefetch: "대기열에 미리 넣을 곡 수",
  prefetchTip: "전역 설정 전용\n설정한 만큼 자동재생 곡을 준비하여 미리 대기열에 넣어요.",
  ifEmpty: (value: number | string) => `비우면 ${value}`,
  maxTip: "비우면 제한 없음",
  noLimit: "제한 없음",
  blocked: "제외 키워드",
  blockedTip: "키워드 출처에만 적용돼요. 검색어로 찾은 곡 제목에 이 키워드가 있으면 제외해요.\n(대소문자 무관, 영문은 단어 단위, 한글, 일본어는 포함 여부로 매칭)",
  blockedPlaceholder: "제외할 키워드를 입력하고 Enter",
};

export { title, enable, genres, addGenre, imported, importedNote, importedAll, importOneAll, importBad, importDropped, droppedLine, importOver, atMost, desc, global, dragToReorder, noName, sourceCount, empty, savedNote, savedOffNote, label, labelPlaceholder, id, idPlaceholder, idTip, removeGenre, exportGenre, sources, sourcesDesc, overrides, minDuration, maxDuration, currentGlobal, noGlobalLimit, problems, source, defaults };
