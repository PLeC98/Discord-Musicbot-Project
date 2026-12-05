// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 연간 리캡 공지를 보낸다. 새해의 알리는 기간에 지난해 서버 리캡이 열렸고 서버 설정이 켜져 있으면 알림 채널에 한 번(recap-announce 의 계산이 매시간 부른다).
// 한 번만: 채널을 찾은 뒤 맡기(store/recap-notices)를 먼저 적고, 적었을 때만 보낸다. 보내지 못하면 맡기를 풀어 다음 계산 때 다시 보낸다.
// 맡기를 쓰지 못하면 보내지 않는다(보내고 나서 적지 못하면 매시간 다시 올라간다)

import type { Guild, GuildTextBasedChannel } from "discord.js";
import type { RecapPeriod } from "../rules/local-clock.ts";
import { messageOf } from "../rules/error-kind.ts";
import * as guildSettings from "../store/guild-settings.ts";
import { claimRecapNotice, releaseRecapNotice } from "../store/recap-notices.ts";
import { recapNoticeView } from "../ui/recap-notice.ts";
import { post } from "../ui/frame.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "player", sub: "listening" });

/** 그 서버의 알림 채널(봇이 글을 쓸 수 있는 곳, 없으면 null) */
type NoticeChannelOf = (guild: Guild) => Promise<GuildTextBasedChannel | null>;

const labelOf = (guild: Guild) => `${guild.name} (${guild.id})`;

/** period: 그 서버에 지금 알리는 리캡(열린 것). 연간 리캡이 아니면 아무것도 하지 않는다 */
async function sendRecapNotice(guild: Guild, period: RecapPeriod, channelOf: NoticeChannelOf) {
  if (period.kind !== "year" || !guildSettings.resolveRecapNotice(guild.id)) return;
  // 보낼 곳이 없으면 맡지 않는다(채널이 생기면 다음 계산 때 보낸다)
  const channel = await channelOf(guild);
  if (!channel) return;
  try {
    if (!claimRecapNotice(guild.id, period.y)) return;
  } catch (error) {
    log.warn(L.player.recapNoticeClaimFailed({ guild: labelOf(guild), error: messageOf(error) }));
    return;
  }
  try {
    await channel.send(post(recapNoticeView(guild.id, period.y)));
    log.info(L.player.recapNoticeSent({ guild: labelOf(guild), channel: channel.id, year: period.y }));
  } catch (error) {
    log.warn(L.player.recapNoticeFailed({ guild: labelOf(guild), error: messageOf(error) }));
    try {
      releaseRecapNotice(guild.id, period.y);
    } catch (released) {
      log.warn(L.player.recapNoticeReleaseFailed({ guild: labelOf(guild), error: messageOf(released) }));
    }
  }
}

export { sendRecapNotice };
export type { NoticeChannelOf };
