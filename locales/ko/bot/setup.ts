// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 터미널에서 하는 첫 설정과 설정 명령(pnpm run setup:bot)의 문구. 로그가 아니라 묻는 글이라 진행 언어로 나온다. 화면의 문구는 screen/setup에 있다

import type { Reason } from "../../../src/dashboard/contract/setup.ts";

const title = "첫 설정";
/** 설정을 시작하는 까닭 */
const why = {
  token: "디스코드 봇 토큰이 없어 첫 설정을 시작합니다.",
  rejected: "디스코드가 저장된 봇 토큰을 거절했습니다. 새 토큰을 입력해야 합니다.",
  secret: "대시보드 로그인에 필요한 클라이언트 시크릿이 없습니다.",
};
const where = "어디에서 설정할지 고르세요.";
const ways = { here: "이 기기의 브라우저에서", away: "휴대폰이나 다른 기기의 브라우저에서 (QR 코드)", terminal: "이 터미널에서" };
const number = "번호";
const numberBad = (max: number) => `1~${max} 중에서 입력하세요.`;
const yes = "[Y/n]";
const no = "[y/N]";
const yesBad = "y 또는 n을 입력하세요.";

const screen = {
  building: "설정 화면 준비 중",
  notBuilt: "설정 화면을 준비하지 못해 이 터미널에서 계속합니다.",
  open: "브라우저에서 설정을 계속합니다. 브라우저가 열리지 않으면 아래 주소를 여세요.",
  waiting: "설정이 끝나기를 기다리는 중 (취소: Ctrl+C)",
};
const tunnel = {
  download: "cloudflared 다운로드 중",
  verified: (signer: string) => `서명 확인됨: ${signer}`,
  opening: "터널 여는 중",
  naming: "주소가 등록되기를 기다리는 중, 몇 분 걸릴 수 있음 (돌아가기: Enter)",
  open: "휴대폰이나 다른 기기에서 아래 주소를 여세요.",
  warning: "이 주소를 아는 사람은 누구나 봇을 설정할 수 있습니다. 공유하지 마세요.",
  closes: (minutes: number) => `설정이 끝나거나 ${minutes}분이 지나면 주소가 만료됩니다.`,
  /** error: 원인 한 줄(로그 언어) */
  failed: (error: string) => `터널을 열지 못했습니다: ${error}`,
  expired: "시간이 지나 주소가 만료되었습니다.",
  abused: "코드가 틀린 요청이 반복되어 주소를 닫았습니다.",
  lost: "터널 연결이 끊어졌습니다.",
};

/** 설정을 바꾸는 명령(pnpm run setup:bot) */
const command = {
  title: "봇 설정",
  now: { bot: (name: string) => `봇: ${name}`, rejected: "봇: 디스코드가 저장된 토큰을 거절했습니다.", address: (url: string) => `대시보드 주소: ${url}` },
  pick: "무엇을 바꿀지 고르세요.",
  items: { token: "봇 토큰", secret: "클라이언트 시크릿", address: "대시보드 주소", bot: "다른 봇으로 바꾸기", none: "그대로 두고 끝내기" },
  preset: (names: string) => `환경 변수나 .env로 정한 값은 여기에서 바꿀 수 없습니다: ${names}`,
  otherBot: "새 봇의 소유자가 이 봇에 저장된 설정과 데이터의 운영자가 됩니다. 클라이언트 시크릿도 새로 입력해야 합니다.",
  keep: "바꾼 값이 없습니다.",
  keyLost: "저장된 값을 암호화한 비밀 키가 없거나 손상되었습니다. 새 키를 만들면 대시보드에 저장한 API 키와 쿠키를 다시 입력해야 하고, 로그인도 모두 풀립니다.",
  connectionLost: "저장된 봇 토큰과 클라이언트 시크릿, 대시보드 주소를 읽을 수 없습니다. 모두 다시 입력해야 합니다.",
  renamed: (name: string) => `기존 파일은 ${name} 이름으로 남겨 둡니다.`,
  confirm: "계속하시겠습니까?",
};

const steps = { token: "봇 토큰", intents: "봇 권한", address: "대시보드 주소", login: "대시보드 로그인", basics: "기본 설정" };
const language = {
  bot: { label: "봇 기본 언어", help: "디스코드와 대시보드에 표시되는 언어입니다. 서버와 사용자마다 다른 언어를 고를 수 있습니다." },
  log: { label: "로그 언어", help: "터미널과 로그 파일에 표시되는 언어입니다." },
};
const basics = {
  lead: "나중에 대시보드의 운영자 패널에서 바꿀 수 있습니다.",
  sponsorblock: { title: "SponsorBlock 자동 스킵", body: "뮤직비디오의 인트로나 음악이 아닌 구간을 건너뜁니다. 비상업용으로만 쓸 수 있는 외부 데이터를 사용합니다.", ask: "사용하시겠습니까?" },
  invite: { title: "/invite 명령어", body: "누구나 이 명령어로 봇 초대 링크를 볼 수 있습니다. 내 서버에서만 쓸 봇이면 끄세요.", ask: "사용하시겠습니까?" },
};
const checking = "디스코드에서 확인 중";
const token = {
  how: ["개발자 포털에서 신규 애플리케이션을 만들거나, 이미 만든 봇의 애플리케이션을 엽니다.", "좌측에서 봇 메뉴로 들어갑니다.", "토큰을 초기화하고, 발급받은 토큰을 복사합니다. 이미 발급받아 둔 토큰이 있으면 그것을 써도 됩니다."],
  ask: "봇 토큰",
  found: (name: string, operator: string | null, team: string | null) => {
    const about = [team && `${team} 팀`, operator && `봇 운영자: ${operator}`].filter(Boolean).join(", ");
    return about ? `${name} (${about})` : name;
  },
  confirm: "이 봇으로 설정하시겠습니까?",
};
const intents = {
  lead: "꺼져 있으면 일부 기능을 쓸 수 없습니다.",
  userInstall: "이 봇은 서버에서만 쓸 수 있으므로 꺼 두는 것을 권장합니다.",
  on: "켜짐",
  off: "꺼짐",
  names: { messageContent: "Message Content Intent", guildMembers: "Server Members Intent", userInstall: "사용자 설치" },
  does: { messageContent: "전용 채널에서 채팅으로 곡 추가", guildMembers: "대시보드에서 서버 화면 열기", userInstall: "서버 대신 개인 계정에 봇 추가" },
  confirm: "권장 설정을 모두 적용하시겠습니까?",
  applied: "모두 적용했습니다.",
  skipped: "지금 설정대로 계속합니다. 인텐트는 나중에 대시보드의 운영자 패널에서 켤 수 있습니다.",
  approval: "봇이 서버 100곳 이상에 있어 디스코드의 승인이 필요합니다. 승인은 개발자 포털에서 신청하세요.",
  unknown: "디스코드가 상태를 알려 주지 않았습니다. 개발자 포털의 봇 메뉴에서 두 인텐트가 켜져 있는지 확인하세요.",
};
const address = {
  where: "대시보드를 어디에서 열지 고르세요.",
  local: (url: string) => `이 기기에서만 (${url})`,
  other: "다른 기기에서도",
  ask: "브라우저에 입력할 주소",
  port: "다른 포트",
  checking: "주소 확인 중",
  https: (port: number) => `리버스 프록시가 이 기기의 ${port} 포트로 연결되어 있어야 합니다.`,
  lanOnly: "같은 네트워크의 기기에서만 열립니다. 암호화되지 않으므로 신뢰할 수 있는 네트워크에서만 사용하세요.",
};
const login = {
  redirect: "OAuth2 메뉴의 리디렉션에 아래 주소를 추가하고 저장합니다.",
  secret: "같은 메뉴에서 클라이언트 시크릿을 초기화하고, 나온 값을 복사합니다.",
  ask: "클라이언트 시크릿",
  ok: "클라이언트 시크릿 확인됨",
  redirectOk: "리디렉션 주소 등록 확인됨",
  redirectMissing: "리디렉션에 이 주소가 없습니다. 추가한 뒤 변경 사항을 저장했는지 확인하세요.",
  redirectUnknown: "리디렉션 주소는 디스코드에서 확인할 수 없습니다. 추가하고 저장했는지 확인하세요.",
  recheck: "다시 확인하시겠습니까? (n: 확인 없이 계속)",
};
const saved = { starts: "설정을 저장했습니다. 봇을 시작합니다.", only: "설정을 저장했습니다. 이제 봇을 실행하세요." };
const saveFailed = "설정을 저장하지 못했습니다. 아래 로그에서 원인을 확인하세요.";
const cancelled = "설정을 취소했습니다. 저장된 값이 없습니다.";

const problems: Readonly<Record<Reason, string>> = {
  empty: "값을 입력하세요.",
  "looks-secret": "봇 토큰이 아니라 클라이언트 시크릿으로 보입니다. 봇 메뉴에서 토큰을 복사하세요.",
  "looks-id": "봇 토큰이 아니라 애플리케이션 ID로 보입니다. 봇 메뉴에서 토큰을 복사하세요.",
  "looks-token": "클라이언트 시크릿이 아니라 봇 토큰으로 보입니다. OAuth2 메뉴에서 시크릿을 복사하세요.",
  "token-wrong": "디스코드가 토큰을 거절했습니다. 마지막으로 초기화한 토큰인지 확인하세요.",
  "other-app": "다른 봇의 토큰입니다. 지금 쓰는 봇의 토큰만 입력할 수 있습니다.",
  "secret-wrong": "디스코드가 시크릿을 거절했습니다. 마지막으로 초기화한 시크릿인지 확인하세요.",
  "address-bad": "http:// 또는 https://로 시작하는 주소를 입력하세요.",
  "address-path": "도메인 뒤의 경로는 빼고 입력하세요.",
  "address-public-http": "외부에서 접속하는 주소는 https여야 합니다.",
  "address-needs-https": "userdata/certs 폴더에 인증서가 있어 https 주소만 쓸 수 있습니다.",
  "port-bad": "포트는 1~65535 사이의 숫자여야 합니다.",
  "port-used": "다른 프로그램이 이 포트를 사용 중입니다.",
  "port-denied": "운영체제가 이 포트를 열지 못하게 막고 있습니다.",
  incomplete: "앞 단계가 끝나지 않았습니다.",
  discord: "디스코드에서 응답을 받지 못했습니다. 잠시 뒤 다시 시도하세요.",
  code: "설정 주소의 코드가 맞지 않습니다.",
  network: "설정 서버에 연결하지 못했습니다.",
};

export { title, why, where, ways, number, numberBad, yes, no, yesBad, screen, tunnel, command, steps, language, basics, checking, token, intents, address, login, saved, saveFailed, cancelled, problems };
