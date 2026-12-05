// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 음성 채널 상태의 현재 값과 그게 우리가 쓴 것인지를 추적한다.
 *
 * REST로는 알 수 없다. 채널 객체에 `status`가 담겨 오지 않아서, 읽어 비교하려 하면 언제나
 * 빈 문자열을 받고 사람이 적어 둔 상태를 덮어쓰게 된다.
 *
 * 값은 게이트웨이로만 온다. 기동 시 `GUILD_CREATE`의 채널 목록에 담겨 오고(없으면 `null`),
 * 이후 바뀔 때마다 `VOICE_CHANNEL_STATUS_UPDATE`가 온다(우리가 쓴 것도 되돌아온다).
 *
 * 우리가 쓴 값은 저장소에도 남긴다(keepIn). 안 남기면 재시작 뒤 채널에 남아 있는 우리 글을
 * 남의 것으로 보고 다시는 고치지 않는다.
 */

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "voice" });
import { messageOf } from "../rules/error-kind.ts";
import { ChannelType } from "discord.js";
import { L } from "../infra/log/text.ts";

/** 우리가 쓴 값을 남겨 두는 곳 */
type Keeper = { load(): Array<[string, string]>; save(channelId: string, status: string): void };

const current = new Map<string, string>(); // channelId -> 현재 상태 문자열 ("" = 비어 있음)
const ours = new Map<string, string>(); // channelId -> 우리가 마지막으로 쓴 값

const text = (v: unknown) => (typeof v === "string" ? v : "");
let keeper: Keeper | null = null;

/** 저장소에 남긴 우리 값을 읽어 오고, 앞으로 쓰는 값도 거기 남긴다. 기동 시 한 번 */
function keepIn(next: Keeper) {
  for (const [channelId, status] of next.load()) ours.set(channelId, status);
  keeper = next;
}

/** 게이트웨이가 알려 준 현재 값. 누가 바꿨든 그대로 기록한다. */
function observe(channelId: string | null | undefined, status: unknown) {
  if (!channelId) return;
  current.set(channelId, text(status));
}

/** 우리가 쓴 값. 되돌아오는 이벤트가 "남이 바꾼 것"으로 보이지 않게 해 준다. */
function mark(channelId: string | null | undefined, status: unknown) {
  if (!channelId) return;
  const value = text(status);
  ours.set(channelId, value);
  current.set(channelId, value);
  try {
    keeper?.save(channelId, value);
  } catch (error) {
    log.warn(L.voice.channelStatusSaveFailed({ error: messageOf(error) }));
  }
}

/**
 * 지금 이 채널의 상태를 우리가 써도 되는가.
 *
 * 비어 있거나, 마지막으로 우리가 쓴 값 그대로면 우리 것이다.
 * 사람이 적어 둔 것이 올라와 있으면 건드리지 않는다.
 */
function canWrite(channelId: string | null | undefined) {
  if (!channelId) return false;
  const now = current.get(channelId);
  if (now === undefined) return true; // 아직 아무 소식도 못 들은 채널. 기동 시 GUILD_CREATE가 채운다
  return now === "" || now === ours.get(channelId);
}

// 게이트웨이 패킷에서 여기서 읽는 필드만
type Packet = { t?: unknown; d?: { id?: string; status?: unknown; channels?: Array<{ id?: string; type?: number; status?: unknown } | null> } | null };

/** 봇이 받는 모든 게이트웨이 패킷에서 상태 정보만 필터링해 담는다. */
function consumePacket(packet: Packet | null | undefined) {
  if (!packet || typeof packet.t !== "string") return;

  if (packet.t === "VOICE_CHANNEL_STATUS_UPDATE") {
    observe(packet.d?.id, packet.d?.status);
    return;
  }
  if (packet.t === "GUILD_CREATE") {
    for (const channel of packet.d?.channels ?? []) {
      if (channel?.type === ChannelType.GuildVoice) observe(channel.id, channel.status);
    }
  }
}

/** 테스트용. 기록 비우기 */
function _reset() {
  current.clear();
  ours.clear();
  keeper = null;
}

export { observe, mark, canWrite, consumePacket, keepIn };
export const _internals = { current, ours, _reset };
