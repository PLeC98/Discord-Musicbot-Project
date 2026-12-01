// /incognito: 비공개 세션. 고른 시간(비우면 6시간) 동안 내 청취 기록(개인 기록)을 남기지 않는다. 답은 본인에게만 보이고 DM에서도 쓴다

import { SlashCommandBuilder } from "discord.js";
import type { AnywhereCommand } from "../../app/command-loader.ts";
import { LIFETIME, noticeSelf, toSelf } from "../../ui/delivery.ts";
import { reply } from "../../ui/frame.ts";
import { privateText } from "../../ui/language.ts";
import { incognitoReply } from "../../ui/privacy-panel.ts";
import { setIncognito } from "../../usecases/listening-settings.ts";
import { INCOGNITO_DEFAULT_MINUTES, INCOGNITO_MINUTES } from "../../rules/listening.ts";

const exported: AnywhereCommand = {
  help: { section: "channel", tier: "everyone" },
  anywhere: true,
  name: "incognito",
  data: (C) =>
    new SlashCommandBuilder()
      .setName("incognito")
      .setDescription(C.incognito.description)
      .addIntegerOption((option) =>
        option
          .setName("time")
          .setDescription(C.incognito.options.time.description)
          .addChoices(...INCOGNITO_MINUTES.map((minutes) => ({ name: C.incognito.options.time.choices[`${minutes}`], value: minutes })))
          .setRequired(false),
      ),

  async execute(interaction) {
    const result = setIncognito(interaction.user.id, interaction.options.getInteger("time") ?? INCOGNITO_DEFAULT_MINUTES);
    if (!result.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(result.code));
    await toSelf(interaction, reply(incognitoReply(privateText(interaction), result.state)), LIFETIME.screen);
  },
};
export default exported;
