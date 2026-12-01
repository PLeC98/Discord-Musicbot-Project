// /privacy: 내 청취 기록(개인 기록)을 켜고, 사용 중지하고, 삭제하는 패널을 본인에게만 보여 준다. DM에서도 쓴다.

import { SlashCommandBuilder, type ButtonInteraction, type ChatInputCommandInteraction, type StringSelectMenuInteraction } from "discord.js";
import type { AnywhereCommand } from "../../app/command-loader.ts";
import { LIFETIME, toSelf } from "../../ui/delivery.ts";
import { reply } from "../../ui/frame.ts";
import { privateText } from "../../ui/language.ts";
import { privacyPanel } from "../../ui/privacy-panel.ts";
import { personalState } from "../../usecases/listening-settings.ts";
import * as userSettings from "../../store/user-settings.ts";
import type { Retention } from "../../rules/listening.ts";

/** 패널을 연 상호작용(명령, 패널의 버튼) */
type Opener = ChatInputCommandInteraction | ButtonInteraction | StringSelectMenuInteraction;

/** confirming이면 삭제 확인 화면을, shrinkTo가 있으면 보관 기간 줄이기 확인을 그린다 */
const panelView = (interaction: Opener, confirming = false, shrinkTo: Retention | null = null) => privacyPanel(privateText(interaction), { state: personalState(interaction.user.id), confirming, retention: userSettings.retentionOf(interaction.user.id), shrinkTo, guildId: interaction.guildId });

const exported: AnywhereCommand = {
  help: { section: "channel", tier: "everyone" },
  anywhere: true,
  name: "privacy",
  data: (C) => new SlashCommandBuilder().setName("privacy").setDescription(C.privacy.description),

  async execute(interaction) {
    await toSelf(interaction, reply(panelView(interaction)), LIFETIME.screen);
  },
};
export default exported;
export { panelView };
