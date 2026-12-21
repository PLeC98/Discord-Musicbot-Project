// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 공지: 새 기간이 시작되면 서버의 알림 채널에 한 번 올리는 메시지(보내는 것은 usecases/recap-notice). 공지는 그 서버의 언어로 그린다.
// 리캡 보기는 누구나 누를 수 있고, 누른 사람에게만 그 기간의 내 리캡이나 서버 리캡을 연다(discord/interactions/recap-handler의 open). 함께 끝난 기간은 한 메시지에 기간마다 버튼을 하나씩 둔다

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder } from "discord.js";
import { frame } from "./frame.ts";
import { RECAP, customId } from "./custom-ids.ts";
import { commandMention } from "./command-mentions.ts";
import { recapKey, type RecapPeriod } from "../rules/local-clock.ts";
import { publicText } from "./language.ts";

/** guildId: 올릴 서버(그 서버의 언어를 쓰고, 명령이 다른 서버에만 등록돼 있으면 멘션 대신 /이름 글자로 쓴다), periods: 알릴 기간(해, 분기, 달 순서, 하나 이상) */
function recapNoticeView(guildId: string, periods: readonly RecapPeriod[]) {
  const T = publicText(guildId).recap;
  const t = T.notice();
  const container = frame({ icon: "recap", title: T.panel().readyTitle(periods), body: t.body[periods[0]?.kind ?? "month"] });
  const divide = () => container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
  for (const scope of ["me", "guild"] as const) {
    const buttons = periods.map((p, i) =>
      new ButtonBuilder()
        .setCustomId(customId(RECAP, "open", scope, recapKey(p)))
        .setLabel(t.open(p))
        .setStyle(i === 0 ? ButtonStyle.Primary : ButtonStyle.Secondary),
    );
    const name = new TextDisplayBuilder().setContent(t[scope]);
    divide();
    // 버튼이 하나면 이름 옆에 붙여 한 줄로 둔다
    if (buttons.length === 1 && buttons[0]) container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(name).setButtonAccessory(buttons[0]));
    else container.addTextDisplayComponents(name).addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons));
  }
  divide();
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${t.footer(commandMention("setting", guildId))}`));
  return container;
}

export { recapNoticeView };
