// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 틀: 위 막대, 세로 막대, 계정 메뉴, 알림함, 세션, 시계, 없는 주소

const notFoundTitle = "페이지 없음";
const notFound = "페이지를 찾을 수 없어요!\n주소가 잘못되었거나 없어진 페이지예요.";

// 위 막대
const topBar = "상단 바";
const serverList = "서버 목록";
const serverSettingsSuffix = "- 서버 설정";
const serverStatsSuffix = "- 서버 통계";
const adminPanel = "운영자 패널";
const openMenu = "메뉴 열기";
/** 권한 수준 오버라이드 중임을 알리는 줄. tier는 선택한 계층의 이름 */
const viewingAs = "권한으로 보는 중";
const clearViewAs = "해제";

// 세로 막대(서버 막대)
const serverRail = "서버";
const sidebarWidth = "사이드바 폭";
const sidebarExpand = "사이드바 펼치기";
const sidebarCollapse = "사이드바 접기";
const closeMenu = "메뉴 닫기";
const allServers = "모든 서버";

// 계정 메뉴
const brightness = "화면 밝기";
const settings = "설정";
/** 탭 페이지(운영자 패널, 설정)의 검색: label 레일과 검색칸의 이름, results 결과 목록의 이름(읽어 준다), empty 결과 없음 */
const panelSearch = { label: "검색", results: "검색 결과", empty: "일치하는 항목이 없어요" };
const myStats = "내 통계";
const myRecap = "내 리캡";
const licenses = "라이선스";
/** 계정 메뉴의 더 알아보기(소스 코드, 라이선스). sourceCode: 저장소가 GitHub, GitLab이 아닐 때의 이름 */
const learnMore = "더 알아보기";
const sourceCode = "소스 코드";
/** 비공개 세션(계정 메뉴와 그 창). until은 끝나는 때(시각, 오늘이 아니면 날짜도), minutes는 길이(분) */
const incognito = {
  label: "비공개 세션",
  activeUntil: (until: string) => `${until}까지 기록하지 않아요`,
  title: "비공개 세션",
  body: "고른 시간 동안 내 청취 기록을 남기지 않아요. 지금 듣는 곡부터 적용되고, 서버 통계에는 그대로 들어가요.",
  activeBody: (until: string) => `${until}까지 내 청취 기록을 남기지 않아요. 끝내면 지금부터 다시 기록해요.`,
  length: "기록하지 않을 시간",
  custom: "직접 입력",
  hours: "시간",
  mins: "분",
  minutes: (m: number) => [Math.floor(m / 60) ? `${Math.floor(m / 60)}시간` : "", m % 60 ? `${m % 60}분` : ""].filter(Boolean).join(" "),
  start: "시작",
  end: "종료",
  started: (until: string) => `비공개 세션을 시작했어요. ${until}까지 기록하지 않아요.`,
  ended: "비공개 세션을 끝냈어요. 지금부터 다시 기록해요.",
  failed: "비공개 세션 설정을 바꾸지 못했어요.",
};
/** 청취 기록을 켜라는 안내(계정 메뉴의 배너와 닫을 때의 창). dot: 프로필 이미지의 점을 읽어 주는 말, days: 닫은 뒤 다시 안내하기까지의 날수 */
const listeningOffer = {
  banner: "내 리캡 사용을 위해서는 청취 기록 동의가 필요해요",
  dot: "청취 기록 동의 안내",
  closeTitle: "청취 기록 안내를 닫을까요?",
  closeBody: (days: number) => `언제든지 설정에서 청취 기록을 켤 수 있어요.\n닫기를 고르면 ${days}일 뒤에 다시 안내해요.`,
  decline: "다시 알리지 않기",
  failed: "청취 기록 안내를 닫지 못했어요.",
};
const logout = "로그아웃";
const logoutFailed = "로그아웃하지 못했어요.";
/** 계정이 바뀐 탭의 버튼 */
const reload = "새로고침";
/** 최근 로그인을 확인하지 못했을 때의 안내 문구다(민감한 조작 실행 전) */
const checkFailed = "로그인 상태를 확인하지 못했어요.";
const modeDark = "어둡게";
const modeLight = "밝게";
const modeSystem = "시스템";

// 알림함
const inbox = "알림";
const inboxUnread = (count: number) => `알림 ${count}개 안 읽음`;
const inboxClear = "지우기";
const inboxRemoveOne = "이 알림 지우기";
const inboxEmpty = "알림 없음";
/** 알림 카드의 때 */
const ago = { now: "지금", minutes: (n: number) => `${n}분`, hours: (n: number) => `${n}시간` };
/** 알림 카드의 복사 버튼(제목, 본문, 세부, 코드 줄) */
const noticeCopy = "알림 내용 복사";
const noticeCopied = "복사했어요";

// 세션이 끝났거나 연결이 끊겼을 때
const loginAgain = "다시 로그인";
const retry = "다시 시도";
const reconnecting = "실시간 갱신(SSE)이 끊어져 다시 연결하는 중이에요.";
const loginAgainBody = "로그인 창에서 다시 로그인하면 이 탭에서 이어서 쓸 수 있어요. 고치던 내용은 그대로 남아 있어요.";
const later = "나중에";
const loggedIn = "로그인했어요";
const openLoginWindow = "로그인 창 열기";
/** 로그인 창을 연 뒤 대화상자에 보이는 말 */
const loginWindowOpen = "로그인 창에서 로그인을 마치면 그 창은 자동으로 닫히고 여기서 이어서 할 수 있어요.";
/** 로그인 창의 끝(/login-done) */
const loginDoneTitle = "로그인했어요";
const loginDoneBody = "원래 탭에서 이어서 할 수 있어요. 이 창이 닫히지 않으면 직접 닫아 주세요.";
const notLoggedInYet = "아직 로그인되지 않았어요. 로그인 창에서 로그인을 마쳐 주세요.";
const reauthBody = "로그인 창에서 다시 로그인하면 하던 작업을 이어서 할 수 있어요. 고치던 내용은 그대로 남아 있어요.";

// 시계(사이드바)
const clockLabel = (hh: string, mm: string) => `${hh}시 ${mm}분`;
const year = (n: number) => `${n}년`;
const month = (n: number) => `${n}월`;
const day = (n: number) => `${n}일`;

/** 열려 있는 동안 봇이 다시 켜졌는데 저장하지 않은 편집이 있어 새로고침하지 않았다 */
const botRestarted = { title: "봇이 다시 시작됐어요", body: "저장하지 않은 변경 사항이 있어 화면을 새로고침하지 않았어요. 먼저 저장한 뒤 새로고침하면 최신 상태를 볼 수 있어요.", action: "새로고침" };

export {
  notFoundTitle,
  notFound,
  topBar,
  serverList,
  serverSettingsSuffix,
  serverStatsSuffix,
  adminPanel,
  openMenu,
  viewingAs,
  clearViewAs,
  serverRail,
  sidebarWidth,
  sidebarExpand,
  sidebarCollapse,
  closeMenu,
  allServers,
  brightness,
  settings,
  panelSearch,
  myStats,
  myRecap,
  licenses,
  learnMore,
  sourceCode,
  incognito,
  listeningOffer,
  logout,
  logoutFailed,
  reload,
  checkFailed,
  modeDark,
  modeLight,
  modeSystem,
  inbox,
  inboxUnread,
  inboxClear,
  inboxRemoveOne,
  inboxEmpty,
  ago,
  noticeCopy,
  noticeCopied,
  loginAgain,
  retry,
  reconnecting,
  loginAgainBody,
  later,
  loggedIn,
  openLoginWindow,
  loginWindowOpen,
  loginDoneTitle,
  loginDoneBody,
  notLoggedInYet,
  reauthBody,
  clockLabel,
  year,
  month,
  day,
  botRestarted,
};
