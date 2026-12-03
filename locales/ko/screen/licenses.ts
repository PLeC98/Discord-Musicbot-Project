// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 라이선스 대화상자(계정 메뉴)

const title = "라이선스";
const thisBot = "이 봇";
const runningSource = "운영 소스 코드";
const originalProject = "원본 프로젝트";
const originalSource = "원본 소스 코드";
const sourceUnknown = "소스 코드 주소를 불러오지 못했어요";
const groupFontsArt = "글꼴 및 이미지";
const groupLibraries = "라이브러리";
const groupData = "데이터";
const groupLookups = "곡 정보 조회";

/** 목록의 이름, 설명(영어 이름 그대로인 것은 utils/licenses에) */
const items = {
  twemojiArt: "Twemoji",
  twemojiArtNote: "ⓒ Twitter, Inc 및 기여자",
  d2codingNote: "ⓒ NAVER Corporation",
  modelRegistry: "PocketRisu 모델 레지스트리",
  modelRegistryNote: "AI 모델 정보",
  cmudictNote: "영어 끝소리, 조사 선택",
  emojibaseNote: "이모지 선택기의 이모지 이름과 검색어",
  gemmaTokenizer: "Gemma 4 토크나이저",
  gemmaTokenizerNote: "토큰 수 세기",
  unihanNote: "한자 읽기, 조사 선택",
  dbipNote: "로그인 기기 접속 지역",
  musicbrainzNote: "가수, 곡 제목, 장르, 발매일",
  appleTerms: "Apple 이용 약관",
  itunesNote: "장르",
  vocadbNote: "보컬 합성 곡의 장르, 곡 이름의 다른 표기",
  acoustidNote: "소리로 곡 찾기",
};

export { title, thisBot, runningSource, originalProject, originalSource, sourceUnknown, groupFontsArt, groupLibraries, groupData, groupLookups, items };
