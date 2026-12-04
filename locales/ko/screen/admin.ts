// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널 공통

/** 권한 수준 오버라이드의 계층 라벨과 설명 */
const tiers = {
  "server-manager": { label: "서버 관리자", desc: "같은 음성 채널에 없어도 조작할 수 있어요. (서버 관리 권한)" },
  dj: { label: "DJ", desc: "재생 조작은 되지만 봇과 같은 음성 채널에 있어야 해요." },
  user: { label: "일반 유저", desc: "DJ 역할을 지정한 서버에서는 조작이 막히고 곡 추가만 할 수 있어요." },
};

// 패널 틀
const back = "뒤로";
const tabsLabel = "운영자 패널 탭";
const unsavedTab = "저장하지 않은 변경이 있어요";
const dbNotYet = "캐시 DB는 아직 준비되지 않았어요";
const leaveConfirm = { title: "저장하지 않고 나갈까요?", body: "변경한 설정이 저장되지 않았어요. 나가면 변경 내용이 사라져요.", confirm: "나가기" };
/** 탭 이름 */
const tabs = {
  status: "봇 상태",
  guilds: "서버 관리",
  db: "DB 브라우저",
  logs: "실시간 로그",
  settings: "일반",
  youtube: "유튜브",
  update: "업데이트",
  age: "연령 제한",
  keys: "API 키",
  presence: "상태 문구",
  appearance: "디스플레이",
  emojis: "앱 이모지",
  autoplay: "자동재생",
  ai: "AI 보조",
  backup: "백업 및 초기화",
  info: "봇 정보",
  dev: "개발자 옵션",
};
/** 패널 검색(레일 맨 위, 휴대폰 탭 선택 화면 맨 위). title: 팝업의 이름, results: 결과 목록의 이름(둘 다 화면에는 보이지 않고 화면 읽기 프로그램이 읽어 준다) */
const search = { label: "검색", title: "운영자 패널 검색", results: "검색 결과", empty: "일치하는 항목이 없어요" };
const failed = { status: "봇 상태를 불러오지 못했어요.", guilds: "서버 목록을 불러오지 못했어요.", bgutil: "bgutil 설치 상태를 확인하지 못했어요." };

export { tiers, back, tabsLabel, unsavedTab, dbNotYet, leaveConfirm, tabs, search, failed };
