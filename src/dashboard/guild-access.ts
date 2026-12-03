// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 대시보드 경로가 서버 하나를 여는 법. 봇 준비, 서버 있음, 실멤버십, 권한 수준 오버라이드.
// 봇 운영자도 참가한 서버만 열고, 그 서버 안에서는 그 서버의 권한대로다

import { RESTJSONErrorCodes, type Guild, type GuildMember } from "discord.js";
import type { Request, Response } from "express";
import logger from "../infra/log/logger.ts";
import { repeatingFailure } from "../infra/repeating-failure.ts";
import { tracksMembers } from "../infra/gateway-intents.ts";
import { codeOf, describeError, messageOf } from "../rules/error-kind.ts";
import type { Actor } from "../usecases/controls.ts";
import { signedIn } from "./middleware/require-auth.ts";
import { shadowMember } from "./view-as.ts";
import { sendProblem } from "./problem.ts";
import { assertSignedIn } from "./session-requests.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "dashboard" });

/** 멤버 조회의 응답: 멤버가 아니다 */
const NOT_MEMBER = new Set<unknown>([RESTJSONErrorCodes.UnknownMember, RESTJSONErrorCodes.UnknownUser]);
// 서버마다 따로 센다(한 서버만 계속 실패하면 다른 서버의 성공이 복구로 잘못 찍힌다). 해소되면 삭제한다
const memberFailures = new Map<string, ReturnType<typeof repeatingFailure>>();
const memberFailureOf = (guildId: string) => {
  let one = memberFailures.get(guildId);
  if (!one) memberFailures.set(guildId, (one = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.dashboard.memberLookup({ guildId }))));
  return one;
};
const memberAnswered = (guildId: string) => {
  memberFailures.get(guildId)?.ok();
  memberFailures.delete(guildId);
};

/** members.fetch의 catch. 멤버가 아니라는 응답은 조용히, 다른 실패는 원인을 남긴다. 어느 쪽이든 null(멤버로 보지 않는다) */
const notMember = (guildId: string, userId: string) => (error: unknown) => {
  const code = codeOf(error);
  if (NOT_MEMBER.has(code)) {
    memberAnswered(guildId);
    return null;
  }
  memberFailureOf(guildId).fail(L.dashboard.memberLookupFailure({ code: code === undefined ? "" : `${code} | `, error: messageOf(error) }));
  log.debug(L.dashboard.memberLookupFailed({ guildId, userId, error: describeError(error) }));
  return null;
};

/** 멤버 판정에 쓰는 서버의 모양(테스트의 가짜는 available이 없으면 사용 가능한 것으로 본다) */
type MemberSource = { id: string; available?: boolean; members: { fetch(options: string | { user: string; force: boolean }): Promise<GuildMember> } };

/**
 * 이 사용자가 지금 이 서버의 멤버인가(보고 조작하는 권한 판정의 진입점 하나). 멤버 캐시 → REST. 결과는 따로 캐시하지 않는다(캐시하면 언제 낡을지 모른다).
 * 재연결 직후 그 서버의 GUILD_CREATE 전에는(사용 불가(unavailable) 서버) 옛 멤버가 캐시에 남아 있으므로 캐시를 건너뛰고 REST로 조회한다
 */
function memberOf(guild: MemberSource, userId: string): Promise<GuildMember | null> {
  const asked = guild.available === false ? guild.members.fetch({ user: userId, force: true }) : guild.members.fetch(userId);
  return asked.then(
    (member) => {
      memberAnswered(guild.id);
      return member;
    },
    notMember(guild.id, userId),
  );
}

/** SSE 연결의 보기 권한 확인(보낼 때 동기로). 멤버 캐시를 보되, 사용 불가 서버는 캐시를 믿지 않는다 */
function seesGuild(guild: { available?: boolean; members: { cache: { has(id: string): boolean } } } | undefined, userId: string) {
  return Boolean(guild && guild.available !== false && guild.members.cache.has(userId));
}

/** 이 요청으로 서버 하나를 연다. 못 열면 응답을 쓰고 null(멤버가 아니면 no-guild-access) */
async function openGuild<P>(req: Request<P>, res: Response, guildId: string) {
  const { bot } = req.app.locals;
  const { client } = bot;
  if (!client.isReady()) {
    sendProblem(res, "bot-not-ready");
    return null;
  }
  // 멤버 갱신, 탈퇴를 받지 않으면(Server Members Intent 꺼짐) 멤버 캐시가 갱신되지 않아 권한을 판정할 수 없다. 서버 화면을 열지 않는다
  if (!tracksMembers()) {
    sendProblem(res, "members-intent-off");
    return null;
  }

  const guild = client.guilds.cache.get(guildId);
  if (!guild) {
    sendProblem(res, "guild-not-found");
    return null;
  }

  // 조회 인가는 세션의 굳은 서버 목록이 아니라 실멤버십으로 판정 (추방 즉시 차단). member는 후속 권한 계산에 재사용.
  const userId = signedIn(req).id;
  const fetched = await memberOf(guild, userId);
  // 조회를 기다리는 사이 세션이 끝났으면 멈춘다(오류 핸들러나 라우트의 catch가 401로 처리한다)
  assertSignedIn(req as Request);
  if (!fetched) {
    sendProblem(res, "no-guild-access");
    return null;
  }

  // 권한 수준 오버라이드가 걸려 있으면 여기서 대역 멤버로 바꾼다. 이 한 곳이면 아래의
  // checkControl/checkAdd/isServerManager가 전부 그 계층으로 판정된다.
  const member = await shadowMember(req, fetched);
  const actor: Actor = { member };
  // realMember: 오버라이드와 상관없는 실제 멤버. 채널 보기 권한처럼 역할 목록이 필요한 판정에 쓴다(대역 멤버는 역할이 없다)
  return { bot, guild, player: bot.players.get(guildId) ?? null, member, realMember: fetched, actor };
}

// 음성 채널 접속 상태. 채널 단위로 본다. "봇과 같은 채널인가"가 조작 가능 여부(checkVoice)의 기준이고,
// botInVoice/userInVoice를 따로 보면 같은 서버 다른 채널을 구분하지 못한다.
function voiceFlags(guild: Guild | null | undefined, userId: string | null | undefined) {
  // channelId가 아니라 channel?.id로 읽는다. permissions.ts의 checkVoice와 같은 경로여야
  // 채널이 캐시에 없을 때 "화면은 조작 가능이라는데 서버는 막는" 어긋남이 생기지 않는다.
  //
  // 멤버가 아니라 voiceStates에서 읽는 이유: 멤버 캐시는 비어 있을 수 있지만 음성 상태는
  // 게이트웨이가 항상 채워둔다(GUILD_CREATE + VOICE_STATE_UPDATE). member.voice도 결국 voiceStates를 본다.
  const botChannelId = guild?.members?.me?.voice?.channel?.id ?? null;
  const userChannelId = (userId && guild?.voiceStates?.cache?.get(userId)?.channel?.id) || null;
  return { botInVoice: !!botChannelId, userInVoice: !!userChannelId, sameVoice: !!botChannelId && botChannelId === userChannelId };
}

export { openGuild, voiceFlags, notMember, memberOf, seesGuild };
