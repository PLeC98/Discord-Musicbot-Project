// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 특권 인텐트: 앱 설정으로 개발자 포털에서 켜진 것만 요청하고, 꺼진 것에 기대는 기능만 끈다.
// 거절돼도 인텐트를 줄여 다시 로그인하지 않는다. discord.js는 로그인에 실패하면 클라이언트를 스스로 destroy()하는데, 대시보드와 패널이 이미 그 클라이언트를 쓴다.
// 그래서 앱 설정에 인텐트 플래그가 없으면 특권 인텐트를 모두 요청하고, 그래도 거절되면(4014) 무엇을 켜면 되는지 알리고 멈춘다

import { GatewayIntentBits } from "discord.js";
import logger from "../infra/log/logger.ts";
import { APPROVAL_SERVERS, INTENT_NAMES as NAMES, needsApproval, switchesOf, useLoggedIn, type AppFlags, type Privileged, type Switches } from "../infra/gateway-intents.ts";
import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";

const log = logger.child({ category: "core" });

const PORTAL = L.core.intentsPortalPath();
const TURNED_OFF: Record<Privileged, LogText> = { messageContent: L.core.messageContentFeature(), guildMembers: L.core.guildMembersFeature() };
const ALL_ON: Switches = { messageContent: true, guildMembers: true };

// 마지막으로 읽은 앱 설정. 로그인이 거절됐을 때 승인이 필요한 규모인지 안내에 쓴다
let lastApp: AppFlags | null = null;

// 꺼진 스위치를 켜는 법의 안내. 승인이 필요한 규모면 스위치가 아니라 신청이다
const howToEnable = (app: AppFlags | null) => (needsApproval(app) ? L.core.intentsApprovalNeeded({ servers: APPROVAL_SERVERS, portal: PORTAL }) : L.core.intentsEnableHowTo({ portal: PORTAL }));

/**
 * 요청할 인텐트를 고르고 이 프로세스의 인텐트로 적는다. 앱 설정에 flags가 없으면 다 요청한다(모르는 것은 꺼짐이 아니다)
 */
function choosePrivilegedIntents(app: AppFlags): GatewayIntentBits[] {
  lastApp = app;
  const switches = switchesOf(app);
  if (!switches) log.warn(L.core.intentFlagsMissing());
  const chosen = switches ?? ALL_ON;
  for (const name of ["messageContent", "guildMembers"] as const) {
    if (!chosen[name]) log.warn(L.core.privilegedIntentOff({ intent: NAMES[name], feature: TURNED_OFF[name], howTo: howToEnable(app) }));
  }
  useLoggedIn(chosen);
  return intentsFor(chosen);
}

/** 요청할 인텐트. 특권 둘은 켜진 것만 넣는다 */
function intentsFor(switches: Switches): GatewayIntentBits[] {
  return [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildVoiceStates, ...(switches.messageContent ? [GatewayIntentBits.MessageContent] : []), ...(switches.guildMembers ? [GatewayIntentBits.GuildMembers] : [])];
}

/** 로그인이 특권 인텐트 거절(4014)로 실패했을 때의 안내. 어느 스위치인지 몰라 둘 다 적는다 */
function refusedAtLogin() {
  return L.core.intentsRejectedAtLogin({ membersIntent: NAMES.guildMembers, contentIntent: NAMES.messageContent, howTo: howToEnable(lastApp) });
}

/**
 * 실행 중에 게이트웨이가 특권 인텐트 거절(4014)로 닫았다(포털에서 스위치를 끔). 다시 붙지 않는다.
 * restart: 다시 실행해 줄 실행기가 있으면 세션을 저장하고 다시 시작한다(다음 기동이 켜진 것만 요청한다). 없으면 알리고 남는다
 */
function onRefusedWhileRunning(restart: ((why: LogText) => void) | null) {
  if (restart) {
    log.error(L.core.intentsRejectedRestarting());
    restart(L.core.intentsRejectedReason());
    return;
  }
  log.error(L.core.intentsRejectedStopped({ portal: PORTAL }));
}

/** 테스트: 마지막으로 읽은 앱 설정을 비운다 */
function _resetPrivilegedIntents() {
  lastApp = null;
}

export { choosePrivilegedIntents, intentsFor, refusedAtLogin, onRefusedWhileRunning, _resetPrivilegedIntents };
