// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 여러 화면이 같은 뜻으로 쓰는 버튼, 짧은 말

const cancel = "취소";
const close = "닫기";
/** 위 막대의 뒤로(상위 화면으로) */
const back = "뒤로";
/** 저절로 닫히는 닫기 버튼의 툴팁 */
const closeIn = (seconds: number) => `닫기(${seconds}초 뒤 자동으로 닫혀요)`;
const remove = "삭제";
const reset = "초기화";
const all = "전체";
const noMatch = "일치하는 항목이 없어요";
const toServerList = "서버 목록으로";
/** 오류 알림의 보고 링크 */
const reportToDeveloper = "봇 개발자에게 보고하기";

const add = "추가";
const expand = "펼치기";
const collapse = "접기";
const clearValue = "비우기";
/** 저장소 설명서로 가는 버튼(카드 헤더) */
const docs = "설명서";
const docsTip = "봇 저장소의 설명서를 새 탭에서 열어요.";
/** 읽는 중 표시(로딩 인디케이터, 막대, 스켈레톤)의 화면 읽기 이름. 무엇을 읽는지 따로 이름이 없을 때 */
const loading = "불러오는 중";

export { cancel, close, back, closeIn, remove, reset, all, noMatch, toServerList, reportToDeveloper, add, expand, collapse, clearValue, docs, docsTip, loading };
