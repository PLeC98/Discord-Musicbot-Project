// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 채널 판정. 디스코드 채널 종류 가운데 글을 보낼 수 있는 것만 필터링한다.

import { PermissionFlagsBits, type GuildBasedChannel, type GuildTextBasedChannel } from "discord.js";

/** 글을 보낼 수 있는 채널. 가짜 채널도 같은 필드(send)로 구분한다 */
function canSend<C>(channel: C | null | undefined): channel is Extract<C, { send: unknown }> {
  return typeof (channel as { send?: unknown } | null | undefined)?.send === "function";
}

/** 봇이 이 채널에 메시지를 보낼 수 있나. permissionsFor는 캐시 계산이라 암묵 규칙(보기 권한, 타임아웃)이 빠지므로 게터(sendable, viewable)로 본다 */
function canWrite(channel: GuildBasedChannel | null | undefined): channel is GuildTextBasedChannel {
  if (!channel?.isTextBased() || !canSend(channel)) return false;
  if (channel.isThread()) return channel.sendable;
  const me = channel.guild.members.me;
  return channel.viewable && Boolean(me && channel.permissionsFor(me)?.has(PermissionFlagsBits.SendMessages)) && !me?.isCommunicationDisabled();
}

/** 봇이 이 채널에 재생 패널(첨부가 붙은 메시지)을 올릴 수 있나 */
function canPostPanel(channel: GuildTextBasedChannel): boolean {
  const me = channel.guild.members.me;
  return canWrite(channel) && Boolean(me && channel.permissionsFor(me)?.has(PermissionFlagsBits.AttachFiles));
}

export { canSend, canWrite, canPostPanel };
