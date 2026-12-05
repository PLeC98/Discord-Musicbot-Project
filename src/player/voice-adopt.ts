// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 세션 없이 음성 채널에 남은 봇을 이어받는다(기동 시 세션 복원 뒤).
// 프로세스가 죽어 게이트웨이를 닫지 못하면 그 세션이 끝날 때까지 봇이 음성 채널에 남는다. 곡이 없었으면 세션도 없어 아무도 그 봇을 모른다.
// 세션이 없는 서버는 그 채널에 플레이어를 붙이고 틀 게 없음 퇴장을, 사람이 없으면 혼자 남음 퇴장을 건다.
// 세션이 있는데 이번 기동이 복원하지 않은 서버는 세션을 남기고 음성 채널에서 나간다(/join이 이어 튼다)

import type { Client } from "discord.js";
import logger from "../infra/log/logger.ts";
import { messageOf } from "../rules/error-kind.ts";
import type { Player } from "./player.ts";
import type { PlayerSeats } from "./registry.ts";
import { sessions } from "../store/player-sessions.ts";
import { isShuttingDown } from "../infra/shutdown-state.ts";
import { leaveLingeringVoice, LEFT_BY } from "./voice-leave.ts";
import { L } from "../infra/log/text.ts";

const log = logger.child({ category: "voice" });

// 플레이어는 호출부가 준 생성자로 만든다(player.ts를 불러오지 않게)
type PlayerClass = typeof Player;

/** touched: 이번 기동에 세션 복원이 손댄 서버(복원했거나 못 해서 세션을 삭제하고 나갔다). 건드리지 않는다 */
async function adoptLingeringVoice(client: Client<true>, players: Pick<PlayerSeats, "get" | "has" | "set">, PlayerCtor: PlayerClass, { touched = [] as string[] } = {}) {
  for (const guild of client.guilds.cache.values()) {
    // 종료가 시작됐으면 더 이어받지 않는다(대기 뒤에도 본다)
    if (isShuttingDown()) return;
    const channel = guild.voiceStates.cache.get(client.user.id)?.channel;
    if (!channel?.isVoiceBased() || players.has(guild.id) || touched.includes(guild.id)) continue;
    // 세션이 있으면 이어받지 않는다(붙들면 /join이 막히고 퇴장 때 세션을 삭제한다). 나가기만 하고 세션은 남긴다
    if (sessions().load(guild.id)) {
      const how = await leaveLingeringVoice(guild, players, "adopt");
      if (how === "superseded") log.info(L.voice.lingeringLeaveSuperseded({ channel: channel.name, guild: guild.name }));
      else if (how !== "failed") log.info(L.voice.lingeringLeftSessionKept({ leftBy: LEFT_BY[how], channel: channel.name, guild: guild.name }));
      continue;
    }

    const player = new PlayerCtor(guild, null, channel);
    players.set(guild.id, player);
    try {
      await player.voice.connect();
    } catch (error) {
      log.warn(L.voice.lingeringAdoptFailed({ channel: channel.name, guild: guild.name, error: messageOf(error) }));
      await player.dispose({ reason: L.voice.adoptFailed(), session: "keep", end: "adopt-failed" });
      continue;
    }
    log.info(L.voice.lingeringAdopted({ channel: channel.name, guild: guild.name }));
    player.showIdleVoiceStatus();
    player.idle.scheduleEmpty(L.voice.idleWithoutTrack());
    // 혼자 남음은 붙을 때(connect) 억제 사유를 맞추며 이미 걸었다. 그때의 안내는 틀 게 없음 타이머 전이라 한 번 더 알린다
    player.idle.announce();
  }
}

export { adoptLingeringVoice };
