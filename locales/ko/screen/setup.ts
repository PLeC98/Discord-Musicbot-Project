// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 첫 설정 화면(dashboard/setup.html)의 문구. 터미널로 묻는 첫 설정의 문구는 bot/setup에 있다

import type { Reason } from "../../../src/dashboard/contract/setup.ts";

const title = "첫 설정";
const stepOf = (now: number, all: number) => `${all}단계 중 ${now}단계`;
const steps = {
  token: "봇 토큰",
  intents: "봇 권한",
  address: "대시보드 주소",
  login: "대시보드 로그인",
  basics: "기본 설정",
  start: "봇 시작",
};
/** 단계 목록에서 끝난 단계 아래에 보이는 값 */
const done = { applied: "모두 적용됨", notApplied: "적용하지 않은 항목 있음", login: "로그인 준비됨", settled: "미리 설정한 값" };
const back = "이전";
const cancel = "취소";
const next = "다음";
const check = "확인";
const later = "나중에";
const openPortal = "개발자 포털 열기";
const show = "입력한 값 보기";
const hide = "입력한 값 숨기기";
const copy = "복사";
const copied = "복사했어요";

const language = {
  setup: "첫 설정을 진행할 언어",
  bot: { label: "봇 기본 언어", help: "디스코드와 대시보드에 표시되는 언어예요. 서버와 사용자마다 다른 언어를 고를 수 있어요." },
  log: { label: "로그 언어", help: "터미널과 로그 파일에 표시되는 언어예요." },
};
const basics = {
  lead: "나중에 운영자 패널에서 바꿀 수 있어요.",
  sponsorblock: { title: "SponsorBlock 자동 스킵", body: "뮤직비디오의 인트로나 음악이 아닌 구간을 건너뛰어요. 비상업용으로만 쓸 수 있는 외부 데이터를 사용해요." },
  invite: { title: "/invite 명령어", body: "누구나 이 명령어로 봇 초대 링크를 볼 수 있어요. 내 서버에서만 쓸 봇이면 꺼 두세요." },
};
const token = {
  lead: "디스코드에서 봇을 만들고, 봇에 접속할 때 쓰는 토큰을 가져와요.",
  how: ["개발자 포털에서 신규 애플리케이션을 만들어요. 이미 만든 봇이 있으면 그 애플리케이션을 열어요.", "좌측에서 봇 메뉴로 들어가요.", "토큰을 초기화하고, 발급받은 토큰을 복사해요. 이미 발급받아 둔 토큰이 있으면 그걸 써도 좋아요."],
  label: "봇 토큰",
  placeholder: "복사한 토큰 붙여넣기",
  found: "이 봇으로 설정해요",
  owner: (operator: string | null, team: string | null) => [team && `${team} 팀의 봇`, operator && `봇 운영자: ${operator}`].filter(Boolean).join(" · "),
  change: "다른 토큰 입력",
};
const intents = {
  lead: "꺼져 있으면 일부 기능을 쓸 수 없어요.",
  rows: {
    messageContent: { title: "전용 채널에서 채팅으로 곡 추가", name: "Message Content Intent" },
    guildMembers: { title: "대시보드에서 서버 화면 열기", name: "Server Members Intent" },
  },
  userInstall: { lead: "이 봇은 서버에서만 쓸 수 있으니 꺼 두는 걸 추천해요.", title: "서버 대신 개인 계정에 봇 추가", name: "사용자 설치" },
  apply: "모두 적용",
  approval: "봇이 서버 100곳 이상에 있어서 디스코드의 승인을 받아야 켤 수 있어요. 승인은 개발자 포털에서 신청해요.",
  unknown: "디스코드가 상태를 알려 주지 않았어요. 개발자 포털의 봇 메뉴에서 두 인텐트가 켜져 있는지 확인해 주세요.",
};
const address = {
  lead: "봇 설정과 곡 관리를 하는 대시보드를 어디에서 열지 정해요.",
  local: { title: "이 기기에서만", body: "봇을 실행하는 이 기기의 브라우저로만 열어요." },
  localRemote: { title: "봇을 실행하는 기기에서만", body: "봇을 실행하는 기기의 브라우저로만 열어요. 지금 이 기기에서는 열 수 없어요." },
  other: { title: "다른 기기에서도", body: "휴대폰이나 다른 사람의 기기에서도 열어요." },
  label: "브라우저에 입력할 주소",
  guide: "외부 접속 설명서",
  advanced: "고급",
  port: "포트",
  /** 주소를 넣는 동안 그 아래에 보이는 안내 */
  notes: {
    https: (port: number) => `리버스 프록시가 봇을 실행하는 기기의 ${port} 포트로 연결되어 있어야 해요.`,
    lan: "같은 네트워크에 있는 기기에서만 열려요. 암호화되지 않으니 신뢰할 수 있는 네트워크에서만 쓰세요.",
  },
};
const login = {
  lead: "대시보드에는 디스코드 계정으로 로그인해요. 개발자 포털의 OAuth2 메뉴에서 두 가지를 설정해요.",
  open: "OAuth2 메뉴 열기",
  redirect: "리디렉션에 이 주소를 추가하고 저장해요.",
  secret: "클라이언트 시크릿을 초기화하고, 나온 값을 복사해요.",
  secretLabel: "클라이언트 시크릿",
  secretPlaceholder: "복사한 시크릿 붙여넣기",
  secretOk: "클라이언트 시크릿을 확인했어요",
  secretChange: "다시 입력",
  redirectOk: "리디렉션 주소가 등록되어 있어요",
  redirectMissing: "리디렉션에 이 주소가 아직 없어요. 추가한 뒤 변경 사항을 저장했는지 확인해 주세요.",
  redirectUnknown: "리디렉션 주소는 디스코드에서 확인할 수 없었어요. 추가하고 저장했는지 확인해 주세요.",
  recheck: "다시 확인",
  skip: "확인 없이 계속",
};
const start = {
  lead: "설정을 저장하고 봇을 켜요. 봇이 켜지면 대시보드 로그인 화면으로 이동해요.",
  leadRemote: "설정을 저장하고 봇을 켜요. 다음부터는 아래 주소로 접속해요.",
  leadOnly: "설정을 저장해요. 봇은 저장한 뒤에 따로 실행해 주세요.",
  rows: { bot: "봇", operator: "봇 운영자", address: "대시보드 주소" },
  change: "바꾸기",
  go: "봇 시작",
  save: "설정 저장",
  redirectMissing: "개발자 포털의 리디렉션에 대시보드 주소가 아직 없어요. 추가하기 전에는 대시보드에 로그인할 수 없어요.",
};
const progress = {
  title: "봇을 켜고 있어요",
  phases: { save: "설정 저장", tools: "필요한 프로그램 다운로드", dashboard: "대시보드 준비", discord: "디스코드 접속" },
  failedTitle: "봇을 켜지 못했어요",
  failed: "설정은 저장했어요. 봇을 실행한 터미널에서 원인을 확인하고 봇을 다시 실행해 주세요.",
  saveFailedTitle: "설정을 저장하지 못했어요",
  saveFailed: "봇을 실행한 터미널에서 원인을 확인하고 다시 실행해 주세요.",
  lost: "봇에서 응답이 없어요.",
  done: "봇이 켜졌어요",
  saving: "설정을 저장하고 있어요",
  saved: "설정을 저장했어요",
  savedOnly: "이제 봇을 실행하고 아래 주소로 접속해 주세요. 이 페이지는 닫아도 돼요.",
  opening: "로그인 화면으로 이동해요.",
  openNow: "대시보드 열기",
  remoteDone: "이제 이 주소로 접속해 주세요. 이 페이지는 닫아도 돼요.",
};
const closed = { title: "설정을 계속할 수 없어요", body: "봇을 실행한 터미널에 나온 주소를 다시 열어 주세요." };
const problems: Readonly<Record<Reason, string>> = {
  empty: "값을 입력해 주세요.",
  "looks-secret": "봇 토큰이 아니라 클라이언트 시크릿 같아요. 봇 메뉴에서 토큰을 복사해 주세요.",
  "looks-id": "봇 토큰이 아니라 애플리케이션 ID 같아요. 봇 메뉴에서 토큰을 복사해 주세요.",
  "looks-token": "클라이언트 시크릿이 아니라 봇 토큰 같아요. OAuth2 메뉴에서 시크릿을 복사해 주세요.",
  "token-wrong": "디스코드가 이 토큰을 거절했어요. 토큰을 초기화하면 이전 토큰은 쓸 수 없으니 마지막에 나온 토큰을 입력해 주세요.",
  "other-app": "다른 봇의 토큰이에요. 지금 쓰는 봇의 토큰만 입력할 수 있어요.",
  "secret-wrong": "디스코드가 이 시크릿을 거절했어요. 시크릿을 초기화하면 이전 시크릿은 쓸 수 없으니 마지막에 나온 값을 입력해 주세요.",
  "address-bad": "http:// 또는 https://로 시작하는 주소를 입력해 주세요.",
  "address-path": "도메인 뒤의 경로는 빼고 입력해 주세요.",
  "address-public-http": "외부에서 접속하는 주소는 https여야 해요. http로 열면 로그인 정보가 암호화되지 않아요.",
  "address-needs-https": "userdata/certs 폴더에 인증서가 있어서 https 주소만 쓸 수 있어요.",
  "port-bad": "포트는 1~65535 사이의 숫자여야 해요.",
  "port-used": "다른 프로그램이 이 포트를 쓰고 있어요. 다른 포트를 입력해 주세요.",
  "port-denied": "운영체제가 이 포트를 열지 못하게 막고 있어요. 다른 포트를 입력해 주세요.",
  incomplete: "앞 단계가 아직 끝나지 않았어요. 돌아가서 확인해 주세요.",
  discord: "디스코드에서 응답을 받지 못했어요. 잠시 뒤 다시 시도해 주세요.",
  code: "설정을 계속할 수 없어요. 봇을 실행한 터미널에 나온 주소를 다시 열어 주세요.",
  network: "설정을 계속할 수 없어요. 봇을 실행한 터미널에 나온 주소를 다시 열어 주세요.",
};

export { title, stepOf, steps, done, back, cancel, next, check, later, openPortal, show, hide, copy, copied, language, basics, token, intents, address, login, start, progress, closed, problems };
