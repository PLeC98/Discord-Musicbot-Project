// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 새 게이트웨이 세션(identify)의 READY 서버 목록에 없는 서버(끊긴 동안 봇이 나갔다)를 GuildDelete와 같은 길로 정리하고 캐시에서 뺀다.
// discord.js는 READY에서 서버를 지우지 않아 옛 멤버와 함께 캐시에 남는다. READY를 처리하기 전에 오는 원본 패킷으로 본다(늦추면 그동안 옛 캐시를 믿는다)

import { Events, type Client } from "discord.js";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "guild" });

type RawPacket = { t?: string | null; d?: { guilds?: Array<{ id: string }> } | null };
type GoneClient = Pick<Client, "guilds" | "channels" | "emit"> & { on(event: Events.Raw, listener: (packet: RawPacket, shardId: number) => void): unknown };

function watchGoneGuilds(client: GoneClient) {
  client.on(Events.Raw, (packet, shardId) => {
    if (packet.t !== "READY" || !packet.d?.guilds) return;
    const present = new Set(packet.d.guilds.map((g) => g.id));
    // 그 샤드의 서버만 본다(다른 샤드의 서버는 그 샤드의 READY가 본다)
    const gone = [...client.guilds.cache.values()].filter((guild) => guild.shardId === shardId && !present.has(guild.id));
    for (const guild of gone) {
      log.info(L.guild.goneGuildCleaned({ name: guild.name, id: guild.id }));
      client.emit(Events.GuildDelete, guild);
      for (const id of guild.channels.cache.keys()) client.channels.cache.delete(id);
      client.guilds.cache.delete(guild.id);
    }
  });
}

export { watchGoneGuilds };
