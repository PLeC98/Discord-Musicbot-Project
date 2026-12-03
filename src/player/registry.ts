// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Collection } from "discord.js";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "registry" });
import type { Player } from "./player.ts";
import * as playerEvents from "./events.ts";
import { L } from "../infra/log/text.ts";

/**
 * 서버마다 플레이어 하나. 조립(app/main)이 하나 만들어 넘긴다. 등록, 해제를 기록한다.
 * 빼는 길은 플레이어를 버릴 때 오는 알림 하나다(followDisposals → forget). 그 서버에 새 플레이어가
 * 이미 들어와 있으면 늦게 버려진 옛 플레이어가 새것을 빼지 않는다.
 */

const label = (player: Player | undefined, guildId: string) => `${player?.guild?.name ?? "?"} (${guildId})`;

class PlayerRegistry extends Collection<string, Player> {
  override set(guildId: string, player: Player) {
    log.debug(L.registry.playerRegistered({ guild: label(player, guildId), replaced: this.has(guildId) }));
    return super.set(guildId, player);
  }

  /** 버려진 플레이어를 뺀다(reason: 버린 원인, 로그용). 그 서버에 이미 다른(새) 플레이어가 있으면 건드리지 않는다 */
  forget(player: Player, reason = "?") {
    const guildId = player.guild?.id;
    if (!guildId || this.get(guildId) !== player) return;
    log.debug(L.registry.playerForgotten({ guild: label(player, guildId), reason }));
    super.delete(guildId);
  }

  /** 플레이어가 버려지면 알아서 뺀다. 떼는 함수를 돌려준다 */
  followDisposals() {
    return playerEvents.on("disposed", (player, reason) => this.forget(player, reason));
  }
}

/** 레지스트리를 읽거나 올리기만 하는 쪽이 받는 모양. 조립은 레지스트리를, 테스트는 Map을 넘긴다 */
type PlayerSeats = { get(guildId: string): Player | undefined; has(guildId: string): boolean; set(guildId: string, player: Player): unknown };

export { PlayerRegistry };
export type { PlayerSeats };
