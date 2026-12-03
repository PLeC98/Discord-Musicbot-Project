// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 연간 리캡 공지: 새해 첫날 서버의 알림 채널에 한 번 올리는 메시지(보내는 것은 usecases/recap-notice). 공지는 그 서버의 언어로 그린다.
// 리캡 보기는 누구나 누를 수 있고, 누른 사람에게만 그 해의 서버 리캡을 연다(discord/interactions/recap-handler 의 open)

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder } from "discord.js";
import { frame } from "./frame.ts";
import { RECAP, customId } from "./custom-ids.ts";
import { commandMention } from "./command-mentions.ts";
import { recapKey } from "../rules/local-clock.ts";
import { publicText } from "./language.ts";

/** guildId: 올릴 서버(그 서버의 언어, 명령 멘션이 그 서버의 명령인지), year: 리캡의 해(지난해) */
function recapNoticeView(guildId: string, year: number) {
  const t = publicText(guildId).recap.notice();
  const container = frame({ icon: "recap_notice", title: t.title(year), body: t.body });
  const open = new ButtonBuilder()
    .setCustomId(customId(RECAP, "open", "guild", recapKey({ kind: "year", y: year })))
    .setLabel(t.open)
    .setStyle(ButtonStyle.Primary);
  container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(open));
  container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)).addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${t.footer(commandMention("setting", guildId))}`));
  return container;
}

export { recapNoticeView };
