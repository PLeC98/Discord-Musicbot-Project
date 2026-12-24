// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 첫 설정 화면과 첫 설정 서버(app/setup)가 주고받는 모양. 터미널에서 묻는 첫 설정도 같은 모양을 쓴다.
// 토큰과 시크릿은 요청에만 있고 응답에는 없다

import type { Language } from "../../rules/languages.ts";

/** hello: 그 언어의 인사말(첫 화면) */
type LanguageChoice = { tag: Language; name: string; hello: string };
/**
 * start: 첫 설정을 진행할 언어(터미널에서 골랐으면 그 언어, 아니면 브라우저 언어). 화면에서 바꿔도 서버는 모른다.
 * asked: 터미널에서 이미 골랐다(첫 화면이 다시 묻지 않는다).
 * choices: 진행 언어와 봇 기본 언어로 고를 언어, logChoices: 로그 언어로 고를 언어(로그 번역을 다 마친 언어만이라 더 적을 수 있다)
 */
type LanguageView = { start: Language; asked: boolean; choices: readonly LanguageChoice[]; logChoices: readonly LanguageChoice[] };
/** 기본 설정 단계의 값. bot, log: 봇 기본 언어와 로그 언어, invite: /invite 명령어를 둔다 */
type Basics = { bot: Language; log: Language; sponsorblock: boolean; invite: boolean };

/** 특권 인텐트의 상태. approval: 서버가 많아 디스코드 승인을 받아야 켤 수 있다 */
type IntentsView = { messageContent: boolean; guildMembers: boolean; approval: boolean };
/** 봇 권한 단계에서 바꾸는 앱 설정. userInstall: 봇을 개인 계정에 추가할 수 있다(사용자 설치) */
type Permissions = { messageContent: boolean; guildMembers: boolean; userInstall: boolean };
/** 권장하는 상태 */
const RECOMMENDED: Permissions = { messageContent: true, guildMembers: true, userInstall: false };
/** 토큰으로 확인한 앱. operator: 봇 운영자가 될 사람(디스코드가 알려 주지 않으면 null), team: 팀 앱이면 팀 이름 */
type AppView = { id: string; name: string; iconUrl: string | null; operator: string | null; team: string | null };
/** local: 이 기기에서만, lan: 같은 네트워크(http), https: https 주소 */
type AddressKind = "local" | "lan" | "https";
type AddressView = { url: string; port: number; kind: AddressKind };
/** 디스코드에 등록된 돌아올 주소. unknown: 디스코드가 목록을 알려 주지 않는다 */
type RedirectState = "ok" | "missing" | "unknown";

/** 켜는 과정의 차례 */
const PHASES = ["save", "tools", "dashboard", "discord"] as const;
type Phase = (typeof PHASES)[number];
/** failed: 켜지 못한 까닭(로그에 남는 한 줄). 다른 기기의 화면에는 빈 문자열로 보낸다 */
type Progress = { phase: Phase; done: boolean; failed: string | null };

type SetupView = {
  /** 다른 기기에서 열었다(터널) */
  remote: boolean;
  /** 저장한 뒤 봇이 이어서 켜진다. false: 설정만 하고 끝나는 명령(pnpm run setup:bot)으로 열었다 */
  starts: boolean;
  /** 이미 정해져 있어 묻지 않는 것: 환경 변수나 .env에 있는 값, 앞서 저장한 값 */
  settled: { token: boolean; address: boolean; secret: boolean; basics: boolean; logLanguage: boolean };
  language: LanguageView;
  app: AppView | null;
  /** 앱을 확인하기 전이거나 디스코드가 알려 주지 않으면 null */
  intents: IntentsView | null;
  /** 사용자 설치가 켜져 있는지. 모르면 null */
  userInstall: boolean | null;
  address: AddressView | null;
  defaultPort: number;
  redirect: RedirectState | null;
  secret: boolean;
  /** 정하기 전이면 null */
  basics: Basics | null;
  /** 저장한 뒤에만 있다. 그 뒤에는 아무것도 바뀌지 않는다 */
  progress: Progress | null;
};

type TokenProblem = "empty" | "looks-secret" | "looks-id" | "token-wrong" | "other-app";
/** address-needs-https: 인증서 파일이 있어 https 주소여야 한다, port-used: 다른 프로그램이 쓴다, port-denied: 운영체제가 열지 못하게 막는다 */
type AddressProblem = "address-bad" | "address-path" | "address-public-http" | "address-needs-https" | "port-bad" | "port-used" | "port-denied";
type SecretProblem = "empty" | "secret-wrong" | "looks-token";
/** discord: 디스코드가 답하지 않거나 다른 오류(status), code: 링크의 일회용 코드가 맞지 않는다, network: 봇에 닿지 않는다, incomplete: 앞 단계가 끝나지 않았다 */
type Reason = TokenProblem | AddressProblem | SecretProblem | "discord" | "code" | "network" | "incomplete";
type Refusal = { reason: Reason; status?: number; detail?: string };

export { PHASES, RECOMMENDED };
export type { Basics, LanguageChoice, LanguageView, IntentsView, Permissions, AppView, AddressKind, AddressView, RedirectState, Phase, Progress, SetupView, Reason, Refusal };
