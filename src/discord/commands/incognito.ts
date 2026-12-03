// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /incognito: 비공개 세션. 적은 시간(비우면 6시간) 동안 내 청취 기록(개인 기록)을 남기지 않는다. 답은 본인에게만 보이고 DM에서도 쓴다.
// 시간은 직접 적고(90분, 1시간 30분), 자동완성이 읽은 길이와 자주 쓰는 길이를 보여 준다

import { SlashCommandBuilder, type AutocompleteInteraction } from "discord.js";
import type { AnywhereCommand } from "../../app/command-loader.ts";
import { LIFETIME, noticeSelf, toSelf } from "../../ui/delivery.ts";
import { reply } from "../../ui/frame.ts";
import { privateText } from "../../ui/language.ts";
import { incognitoReply } from "../../ui/privacy-panel.ts";
import { setIncognito } from "../../usecases/listening-settings.ts";
import { INCOGNITO_DEFAULT_MINUTES, INCOGNITO_MINUTES, isIncognitoMinutes } from "../../rules/listening.ts";
import { minutesOf } from "../../rules/duration-input.ts";

/** 적을 수 있는 글자 수 */
const TIME_MAX = 20;

const exported: AnywhereCommand = {
  help: { section: "channel", tier: "everyone" },
  anywhere: true,
  name: "incognito",
  data: (C) =>
    new SlashCommandBuilder()
      .setName("incognito")
      .setDescription(C.incognito.description)
      .addStringOption((option) => option.setName("time").setDescription(C.incognito.options.time.description).setMaxLength(TIME_MAX).setAutocomplete(true).setRequired(false)),

  async execute(interaction) {
    const typed = interaction.options.getString("time");
    // 읽지 못한 글은 0분으로 넘겨 범위 밖으로 거절한다
    const minutes = typed ? (minutesOf(typed) ?? 0) : INCOGNITO_DEFAULT_MINUTES;
    const result = setIncognito(interaction.user.id, minutes);
    if (!result.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(result.code));
    await toSelf(interaction, reply(incognitoReply(privateText(interaction), result.state)), LIFETIME.screen);
  },

  // 적은 글을 읽을 수 있으면 그 길이를 맨 위에, 그 아래 자주 쓰는 길이. 선택지의 값은 분(숫자 글)
  async autocomplete(interaction: AutocompleteInteraction) {
    const t = privateText(interaction).privacy.incognito();
    const typed = minutesOf(interaction.options.getFocused());
    const first = typed !== null && isIncognitoMinutes(typed) ? [typed] : [];
    const all = [...new Set([...first, ...INCOGNITO_MINUTES])];
    await interaction.respond(all.map((minutes) => ({ name: t.length(minutes), value: String(minutes) })));
  },
};
export default exported;
