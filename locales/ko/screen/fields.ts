// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 입력 컴포넌트(단일 선택, 다중 선택, 칩, 태그, 구간, 이모지, 마크다운 편집)의 글

import type { EmojiGroupId } from "../../../dashboard/src/emoji-list/index.ts";

/** 선택 입력란의 검색(후보가 많을 때) */
const searchAmong = (count: number) => `${count}개 중에서 검색`;
const pick = "선택";
/** 다중 선택에서 둘 이상 선택했을 때 */
const pickedSummary = (first: string, more: number) => `${first} 외 ${more}개`;
const emojiChange = "이모지 변경";
const emojiPick = "이모지 선택";
const rangeStart = (label: string) => `${label} 시작`;
const rangeEnd = (label: string) => `${label} 끝`;
const typeForSuggestions = "입력하면 후보가 표시돼요";
const suggestLoading = "후보를 찾는 중이에요";
const suggestFailed = "후보를 불러오지 못했어요. Enter로 그대로 입력할 수 있어요";
const suggestNone = "후보가 없어요. Enter로 그대로 입력할 수 있어요";
/** 마크다운 링크를 넣을 때 선택한 글이 없으면 그 자리 */
const linkText = "링크 텍스트";
/** 마크다운 미리보기에서 멘션 자리(누구인지 모른다) */
const mentionUser = "@사용자";
const mentionRole = "@역할";
const mentionChannel = "#채널";

// 이모지 선택
const emojiSearch = "이름, 디스코드 이름, 이모지 붙여넣기";
const searchClear = "검색어 지우기";
const emojiLoading = "불러오는 중...";
const emojiNone = "일치하는 이모지가 없어요.";
const emojiClear = "비우기";
/** 글 입력란의 이모지 버튼(커서 위치에 넣는다) */
const emojiInsert = "이모지 넣기";
const appEmojiGroup = "앱 이모지";
/** 이모지 선택 목록의 분류 이름(분류 id 기준). 디스코드 한국어 선택기 그대로 */
const emojiGroups = { people: "사람", nature: "자연", food: "음식", activities: "활동", travel: "여행", objects: "사물", symbols: "기호", flags: "국기" } satisfies Record<EmojiGroupId, string>;
/** 저장된 앱 이모지가 봇의 앱에 없다(지웠거나 다른 봇의 이모지). 보낼 때는 빠진다 */
const appEmojiMissing = "삭제된 앱 이모지가 있어요. 보낼 때 그 이모지는 빠져요";
const emojiLoadFailed = "목록을 불러오지 못했어요. 대시보드를 다시 빌드했다면 새로고침해 주세요.";
const colorArea = "채도 및 밝기";
/** 채도, 밝기 판을 읽어 줄 때(퍼센트) */
const colorAreaValue = (saturation: number, brightness: number) => `채도 ${saturation}%, 밝기 ${brightness}%`;
const colorHue = "색상";
const colorDefault = "기본 색으로";
const colorFormat = "값 형식";
const colorHex = "HEX 값(#RRGGBB)";
/** RGB, HSV 입력란마다 읽어 줄 이름 */
const colorChannel = { r: "빨강(0~255)", g: "초록(0~255)", b: "파랑(0~255)", h: "색상(0~359도)", s: "채도(0~100%)", v: "밝기(0~100%)" } as const;

// 마크다운 서식 도구. 단축키는 쓰는 쪽이 붙인다
const format = {
  bold: "굵게",
  italic: "기울임",
  underline: "밑줄",
  strike: "취소선",
  spoiler: "스포일러",
  h1: "제목 1",
  h2: "제목 2",
  h3: "제목 3",
  small: "작은 글씨",
  quote: "인용",
  list: "목록",
  numbered: "번호 목록",
  code: "코드",
  codeBlock: "코드 블록",
  link: "링크",
  timestamp: "현재 시간 (시간대 자동 변환)",
};

// 날짜, 시간 선택
const datePicker = {
  placeholder: "날짜 및 시간",
  month: (year: number, month: number) => `${year}년 ${month}월`,
  year: (year: number) => `${year}년`,
  pickYear: "연도",
  monthName: (month: number) => `${month}월`,
  /** 요일 이름. Date.getDay의 차례(0이 일요일) */
  weekdays: ["일", "월", "화", "수", "목", "금", "토"],
  prevMonth: "이전 달",
  nextMonth: "다음 달",
  hour: "시",
  minute: "분",
  /** 선택한 시각을 지우고 처음으로 되돌린다 */
  reset: "초기화",
  apply: "적용",
  /** 선택한 시각(입력란에 적는 글). 올해면 연도를 뺀다 */
  summary: (d: Date) => {
    const two = (n: number) => String(n).padStart(2, "0");
    const year = d.getFullYear() === new Date().getFullYear() ? "" : `${d.getFullYear()}년 `;
    return `${year}${d.getMonth() + 1}월 ${d.getDate()}일 ${two(d.getHours())}:${two(d.getMinutes())}`;
  },
};

// 필터 창(좁은 화면에서 필터를 모아 둔 창)
const filter = "필터";
const filterApplied = (count: number) => `필터 ${count}개 적용됨`;

export { datePicker, filter, filterApplied, searchAmong, pick, pickedSummary, emojiChange, emojiPick, rangeStart, rangeEnd, typeForSuggestions, suggestLoading, suggestFailed, suggestNone, linkText, mentionUser, mentionRole, mentionChannel, emojiSearch, searchClear, emojiLoading, emojiNone, emojiClear, emojiInsert, appEmojiGroup, emojiGroups, appEmojiMissing, emojiLoadFailed, colorArea, colorAreaValue, colorHue, colorDefault, colorFormat, colorHex, colorChannel, format };
