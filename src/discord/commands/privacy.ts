// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /privacy: 내 청취 기록(개인 기록)을 켜고, 사용 중지하고, 삭제하고, 개인 데이터를 받고, 계정을 삭제하는 패널을 본인에게만 보여 준다. DM에서도 쓴다.

import { SlashCommandBuilder, type ButtonInteraction, type ChatInputCommandInteraction, type StringSelectMenuInteraction } from "discord.js";
import type { AnywhereCommand } from "../../app/command-loader.ts";
import { LIFETIME, toSelf } from "../../ui/delivery.ts";
import { reply } from "../../ui/frame.ts";
import { privateText } from "../../ui/language.ts";
import { privacyPanel, type PrivacyConfirm } from "../../ui/privacy-panel.ts";
import { personalState } from "../../usecases/listening-settings.ts";
import * as userSettings from "../../store/user-settings.ts";
import type { Retention } from "../../rules/listening.ts";

/** 패널을 연 상호작용(명령, 패널의 버튼) */
type Opener = ChatInputCommandInteraction | ButtonInteraction | StringSelectMenuInteraction;

/** confirm이 있으면 그 확인 화면을, shrinkTo가 있으면 보관 기간 줄이기 확인 화면을 그린다. cancelTo는 켜기 확인의 취소 버튼 custom_id */
const panelView = (interaction: Opener, confirm: PrivacyConfirm | null = null, shrinkTo: Retention | null = null, cancelTo: string | null = null) => privacyPanel(privateText(interaction), { state: personalState(interaction.user.id), confirm, retention: userSettings.retentionOf(interaction.user.id), shrinkTo, guildId: interaction.guildId, cancelTo });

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
