// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { SlashCommandBuilder, PermissionFlagsBits, ChannelType } from "discord.js";
import * as guildSettings from "../../store/guild-settings.ts";
import logger from "../../infra/log/logger.ts";
import type { GuildCommand } from "../../app/command-loader.ts";
import type { BotContext } from "../../app/bot-context.ts";
import type { ChatInputCommandInteraction } from "discord.js";
import { messageOf } from "../../rules/error-kind.ts";
import { post } from "../../ui/frame.ts";
import * as screens from "../../ui/settings-screens.ts";
import { noticeSelf } from "../../ui/delivery.ts";
import { privateText, publicText } from "../../ui/language.ts";
import { L } from "../../infra/log/text.ts";
const log = logger.child({ category: "commands" });

// 저장에 실패하면 로그를 남기고 false를 돌려준다(호출부는 실패를 알리고 패널은 옮기지 않는다)
async function saved(interaction: ChatInputCommandInteraction<"cached">, work: () => Promise<unknown>): Promise<boolean> {
  try {
    await work();
    return true;
  } catch (error) {
    log.error(L.commands.setchannelSaveFailed({ name: interaction.guild.name, id: interaction.guild.id, field: guildSettings.FIELD_LABEL.botChannelId, error: messageOf(error) }));
    return false;
  }
}

const movePanel = (interaction: ChatInputCommandInteraction<"cached">, { panels }: BotContext) => panels.onBotChannelChanged(interaction.guild).catch((error) => log.warn(L.commands.panelMoveAfterChannelChangeFailed({ error: messageOf(error) })));

const exported: GuildCommand = {
  help: { section: "channel", tier: "server-manager" },
  name: "setchannel",
  data: (C) =>
    new SlashCommandBuilder()
      .setName("setchannel")
      .setDescription(C.setchannel.description)
      .addChannelOption((option) => option.setName("channel").setDescription(C.setchannel.options.channel.description).addChannelTypes(ChannelType.GuildText).setRequired(false))
      .addStringOption((option) => option.setName("action").setDescription(C.setchannel.options.action.description).addChoices({ name: C.setchannel.options.action.choices.set, value: "set" }, { name: C.setchannel.options.action.choices.remove, value: "remove" }).setRequired(false))
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction, bot) {
    const guildId = interaction.guild.id;
    const action = interaction.options.getString("action") || "set";

    // 안내를 먼저 보내고(패널 옮기기를 기다리지 않고 응답한다) 패널은 그 뒤에 옮긴다. 안내가 실패해도 설정과 패널이 어긋나지 않게 끝까지 옮긴다
    if (action === "remove") {
      if (!(await saved(interaction, () => guildSettings.clearBotChannel(guildId)))) return noticeSelf(interaction, privateText(interaction).errors.notice("channel-set-failed"));
      try {
        await interaction.reply(post(screens.saved(publicText(guildId).settings.channelRemoved())));
      } finally {
        await movePanel(interaction, bot);
      }
      return;
    }

    const channel = interaction.options.getChannel("channel") || interaction.channel;
    if (!channel) return noticeSelf(interaction, privateText(interaction).errors.notice("channel-set-failed")); // 캐시에 없는 채널
    if (!(await saved(interaction, () => guildSettings.setBotChannel(guildId, channel.id)))) return noticeSelf(interaction, privateText(interaction).errors.notice("channel-set-failed"));

    // 안내 뒤에 올려야 패널이 맨 아래에 온다
    try {
      await interaction.reply(post(screens.channelSet(publicText(guildId), guildId, channel.toString())));
    } finally {
      await movePanel(interaction, bot);
    }
  },
};
export default exported;
