// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 설정 페이지(/setting, 계정 메뉴의 설정): 화면(이 브라우저의 화면 설정), 언어, 개인정보보호(내 청취 기록, 로그인한 기기, 개인 데이터)

const title = "설정";
/** 탭 이름(레일, 휴대폰 탭 목록, 검색 결과의 위치), 탭 레일의 이름과 검색 팝업의 이름(읽어 준다) */
const tabs = { display: "화면", notify: "알림", privacy: "개인정보보호" };
const tabsLabel = "설정 탭";
const searchTitle = "설정 검색";
const groupTheme = "테마";
const artColor = { label: "앨범 아트 색 사용", desc: "재생 중인 곡의 앨범 아트로 테마 색을 만들어요." };
const artWallpaper = { label: "앨범 아트 배경", desc: "재생 중인 곡의 앨범 아트를 배경에 흐리게 표시해요." };
const groupScreen = "화면";
const clock = { label: "시계", desc: "PC 화면의 사이드바에 시계를 표시해요." };

/** 내 청취 기록(디스코드 /privacy와 같은 값) */
const listening = {
  title: "청취 기록",
  label: "내 청취 기록",
  desc: "켜면 내가 들은 곡과 청취 시간을 기록해 내 통계에 써요. 다른 멤버에게는 보이지 않아요.",
  on: "사용",
  paused: "사용 중지됨",
  menuLabel: "내 청취 기록 설정 바꾸기",
  turnOn: "사용 설정",
  resume: "다시 사용",
  resumeSub: "지금부터 다시 기록해요",
  pause: "사용 중지",
  pauseSub: "지난 기록은 남기고 새로 기록하지 않아요",
  pauseAndDelete: "사용 중지 및 기록 삭제",
  pauseAndDeleteSub: "새로 기록하지 않고 지금까지의 기록을 모두 삭제해요",
  delete: "기록 삭제",
  deleteSub: "남아 있는 기록을 모두 삭제해요",
  confirmTitle: "개인 청취 기록을 삭제할까요?",
  confirmBody: "지금까지 기록된 개인 청취 기록을 모두 삭제해요. 되돌릴 수 없어요.",
  confirmDelete: "삭제",
  loadFailed: "청취 기록 설정을 불러오지 못했어요.",
  saveFailed: "청취 기록 설정을 저장하지 못했어요.",
};

/** 기록 보관 기간 고르기(설정 페이지의 내 청취 기록, 서버 설정의 청취 기록) */
const retention = {
  label: "기록 보관 기간",
  forever: "무기한",
  months: (n: number) => `${n}개월`,
  /** note, confirmBody는 내 기록, guild로 시작하는 것은 서버 기록(지우기 전에 연간 리캡을 저장한다) */
  note: "줄이면 다음 정리 때 그보다 오래된 기록이 지워져요.",
  guildNote: "줄이면 다음 정리 때 그보다 오래된 기록이 지워져요. 지우기 전에 연간 리캡을 저장해 둬요.",
  failed: "기록 보관 기간을 저장하지 못했어요.",
  confirmTitle: "기록 보관 기간을 줄일까요?",
  confirmBody: (months: number) => `다음 정리 때 ${months}개월보다 오래된 기록이 지워져요. 지운 기록은 되돌릴 수 없어요.`,
  guildConfirmBody: (months: number) => `다음 정리 때 ${months}개월보다 오래된 기록이 지워져요. 지우기 전에 연간 리캡을 저장해 둬요. 지운 기록은 되돌릴 수 없어요.`,
  confirmOk: "줄이기",
};

/** 통계의 시간대 고르기(설정 페이지의 내 청취 기록, 서버 설정의 청취 기록). auto: 정하지 않으면 쓰는 봇 시스템의 시간대, suggest: 이 브라우저의 시간대로 바꾸는 버튼 */
const timeZone = {
  label: "통계 시간대",
  auto: (zone: string) => `봇 시스템 시간대 (${zone})`,
  suggest: (zone: string) => `이 기기의 시간대(${zone})로 바꾸기`,
  failed: "시간대를 저장하지 못했어요.",
};

const devices = {
  title: "로그인한 기기",
  current: "이 기기",
  unknown: "알 수 없는 기기",
  unknownDesc: "이 기능 전에 로그인한 뒤 쓰지 않은 세션",
  private: "내부망",
  now: "지금",
  /** 브라우저, OS. 하나만 알면 그것만 적는다 */
  name: (browser: string | null, os: string | null) => [browser, os].filter(Boolean).join(" · "),
  signOut: "로그아웃",
  signOutOthers: "다른 기기 로그아웃",
  confirmTitle: "다른 기기에서 모두 로그아웃할까요?",
  confirmBody: "현재 기기를 제외한 모든 기기에서 로그아웃해요.\n타 기기들과 유출, 복사된 로그인이 전부 해제돼요.",
  done: (n: number) => (n ? `다른 기기 ${n}대에서 로그아웃했어요` : "다른 기기에는 로그인돼 있지 않았어요"),
  loadFailed: "로그인한 기기를 불러오지 못했어요.",
  failed: "로그아웃하지 못했어요.",
  attribution: "IP Geolocation by DB-IP",
};

/** 개인 데이터 받기와 계정 삭제. 이름과 삭제 확인, 결과의 설명은 디스코드(/privacy)와 같은 문장(bot.privacy) */
const account = {
  title: "개인 데이터",
  exportLabel: "개인 데이터 받기",
  exportDesc: "봇에 저장된 개인 데이터와 로그인한 기기 기록을 파일로 받아요.",
  exportButton: "받기",
  exportFailed: "개인 데이터를 받지 못했어요.",
  eraseLabel: "계정 삭제",
  eraseDesc: "봇에 저장된 개인 데이터를 전부 삭제하고 모든 기기에서 로그아웃해요.",
  eraseButton: "삭제",
  eraseFailed: "계정을 삭제하지 못했어요.",
  done: "확인",
};

/** 새 리캡 알림(대시보드의 배너와 점). 서버 채널의 리캡 공지와는 따로다. 주기의 이름과 툴팁은 봇 문구(text.bot.recap.cadence) */
const recapAnnounce = {
  title: "대시보드 리캡 알림",
  label: "알림 주기",
  desc: "새 리캡이 나오면 서버 목록 위 배너와 리캡 버튼의 점으로 알려요. 서버 채널의 공지와는 별개예요.",
  loadFailed: "대시보드 리캡 알림 설정을 불러오지 못했어요.",
  failed: "대시보드 리캡 알림 주기를 바꾸지 못했어요.",
};

export { title, tabs, recapAnnounce, tabsLabel, searchTitle, groupTheme, artColor, artWallpaper, groupScreen, clock, listening, timeZone, retention, devices, account };
