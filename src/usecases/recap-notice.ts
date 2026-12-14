// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 공지를 보낸다. 알릴 때인 서버 리캡 중 열렸고 서버의 공지 주기에 드는 것을 알림 채널에 한 번(recap-announce의 계산이 매시간 부른다).
// 한 번만: 채널을 찾은 뒤 기간마다 맡기(store/recap-notices)를 먼저 적고, 새로 적은 기간만 한 메시지로 보낸다. 보내지 못하면 맡기를 풀어 다음 계산 때 다시 보낸다.
// 맡기를 쓰지 못하면 보내지 않는다(보내고 나서 적지 못하면 매시간 다시 올라간다)

import type { Guild, GuildTextBasedChannel } from "discord.js";
import { recapKey, type RecapPeriod } from "../rules/local-clock.ts";
import { ofCadence } from "../rules/recap-announce.ts";
import { messageOf } from "../rules/error-kind.ts";
import * as guildSettings from "../store/guild-settings.ts";
import { claimRecapNotices, releaseRecapNotices } from "../store/recap-notices.ts";
import { recapNoticeView } from "../ui/recap-notice.ts";
import { post } from "../ui/frame.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "player", sub: "listening" });

/** 그 서버의 알림 채널(봇이 글을 쓸 수 있는 곳, 없으면 null) */
type NoticeChannelOf = (guild: Guild) => Promise<GuildTextBasedChannel | null>;

const labelOf = (guild: Guild) => `${guild.name} (${guild.id})`;

/** opened: 그 서버에 알릴 때인 리캡 중 열린 것(해, 분기, 달 차례). 공지 주기에 드는 것이 없으면 아무것도 하지 않는다 */
async function sendRecapNotice(guild: Guild, opened: readonly RecapPeriod[], channelOf: NoticeChannelOf) {
  const cadence = guildSettings.resolveRecapAnnounce(guild.id);
  if (cadence === "off") return;
  const wanted = ofCadence(opened, cadence);
  if (!wanted.length) return;
  // 보낼 곳이 없으면 맡지 않는다(채널이 생기면 다음 계산 때 보낸다)
  const channel = await channelOf(guild);
  if (!channel) return;
  let claimed: string[];
  try {
    claimed = claimRecapNotices(guild.id, wanted.map(recapKey));
  } catch (error) {
    log.warn(L.player.recapNoticeClaimFailed({ guild: labelOf(guild), error: messageOf(error) }));
    return;
  }
  if (!claimed.length) return;
  const periods = wanted.filter((p) => claimed.includes(recapKey(p)));
  try {
    await channel.send(post(recapNoticeView(guild.id, periods, cadence)));
    log.info(L.player.recapNoticeSent({ guild: labelOf(guild), channel: channel.id, periods: claimed.join(", ") }));
  } catch (error) {
    log.warn(L.player.recapNoticeFailed({ guild: labelOf(guild), error: messageOf(error) }));
    try {
      releaseRecapNotices(guild.id, claimed);
    } catch (released) {
      log.warn(L.player.recapNoticeReleaseFailed({ guild: labelOf(guild), error: messageOf(released) }));
    }
  }
}

export { sendRecapNotice };
export type { NoticeChannelOf };
