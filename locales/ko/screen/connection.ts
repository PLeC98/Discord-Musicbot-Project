// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널 일반 탭의 접속 정보 카드(봇 토큰, 클라이언트 시크릿, 대시보드 주소). 첫 설정과 같은 말은 setup에서 쓴다

import type { BundleReason } from "../../../src/dashboard/contract/connection.ts";

const title = "접속 정보";
const desc = "봇이 디스코드에 접속하고 대시보드를 여는 데 쓰는 값이에요.";
const loadFailed = "접속 정보를 불러오지 못했어요";
const reloginNeeded = "바꾸려면 다시 로그인해 주세요.";
/** 봇이 스스로 다시 시작하지 못하면(실행기 없이 켬) saveOnly와 savedLater를 쓴다 */
const token = { label: "봇 토큰", tip: "토큰을 바꾸면 봇을 다시 시작해야 적용돼요.", save: "저장하고 다시 시작", saveOnly: "저장", savedLater: "봇 토큰을 저장했어요", waiting: "새 토큰은 봇을 다시 시작하면 적용돼요." };
const secret = { label: "클라이언트 시크릿", tip: "저장하면 바로 적용돼요.", save: "저장", saved: "클라이언트 시크릿을 저장했어요" };
const kept = (last4: string) => `저장됨 (••••${last4})`;
const savedAt = (at: string) => `${at}에 저장`;
const newValue = (label: string) => `새 ${label}`;
const change = "바꾸기";
const cancel = "취소";
const presetTag = "환경 변수로 설정됨";
const presetTip = "환경 변수나 .env 파일에서 설정한 값이라 여기서는 바꿀 수 없어요.";
const insecure = "암호화되지 않은 http로 접속해 있어서 토큰과 시크릿을 바꿀 수 없어요. https로 접속하거나 봇을 실행하는 기기에서 열어 주세요.";
const rejected = "디스코드가 봇 토큰을 거절해서 봇의 연결이 끊겼어요. 개발자 포털에서 토큰을 초기화했다면 새 토큰을 입력해 주세요.";
const rejectedPreset = "디스코드가 봇 토큰을 거절해서 봇의 연결이 끊겼어요. 환경 변수나 .env 파일의 DISCORD_TOKEN을 새 토큰으로 바꾸고 봇을 다시 시작해 주세요.";
const address = {
  title: "대시보드 주소",
  url: "브라우저에 입력하는 주소",
  port: "포트",
  host: "접속을 받을 IP 주소",
  hostTip: "비워 두면 대시보드 주소에 맞춰 자동으로 정해요.",
  hostAuto: "자동",
  trust: "추가로 신뢰할 프록시 IP",
  trustTip: "봇과 다른 네트워크에 있는 리버스 프록시의 공인 IP예요.",
  trustNone: "없음",
  redirect: "개발자 포털의 리디렉션에 이 주소를 먼저 추가하세요",
  save: "바꾸고 다시 시작",
  saveOnly: "바꾸기",
  confirmTitle: "대시보드 주소를 바꿀까요?",
  confirmBody: (url: string, restarts: boolean) => `${restarts ? "봇이 다시 시작돼요. " : "봇을 직접 다시 시작해야 해요. 다시 시작한 뒤 "}10분 안에 ${url}에 접속해 로그인하면 확정되고, 로그인하지 않으면 원래 주소로 돌아가요.`,
  failed: "대시보드 주소를 바꾸지 못했어요",
};
const trial = {
  waitingTitle: "봇이 다시 켜지면 새 주소로 로그인해 주세요",
  waitingBody: "봇이 켜진 뒤 10분 안에 로그인하면 확정돼요. 로그인하지 않으면 원래 주소로 돌아가요.",
  title: "새 주소를 확인하고 있어요",
  body: (minutes: number, seconds: number) => `${minutes}분 ${seconds}초 안에 새 주소로 로그인하면 확정돼요. 로그인하지 않으면 원래 주소로 돌아가요.`,
  overTitle: "원래 주소로 되돌렸어요",
  overBody: "봇을 다시 시작하면 원래 주소로 열려요.",
  open: "새 주소로 로그인",
  revert: "원래 주소로 되돌리기",
  reverted: "원래 주소로 되돌렸어요",
  revertFailed: "원래 주소로 되돌리지 못했어요",
};
const problems: Readonly<Record<BundleReason, string>> = {
  "host-bad": "IP 주소나 localhost를 입력해 주세요.",
  "proxy-bad": "IP 주소 또는 CIDR 형식으로 입력해 주세요. 여러 개면 쉼표로 나눠요.",
  "redirect-missing": "디스코드 개발자 포털의 리디렉션에 이 주소가 없어요. 추가한 뒤 변경 사항을 저장해 주세요.",
};
/** 언어 카드의 로그 언어 */
const logLanguage = { tip: "터미널과 로그 파일에 표시되는 언어예요. 봇을 다시 시작하면 적용돼요.", saveFailed: "로그 언어를 바꾸지 못했어요" };

export { title, desc, loadFailed, reloginNeeded, token, secret, kept, savedAt, newValue, change, cancel, presetTag, presetTip, insecure, rejected, rejectedPreset, address, trial, problems, logLanguage };
