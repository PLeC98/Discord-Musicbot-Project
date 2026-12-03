// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { SlashCommandBuilder } from "discord.js";
import * as normalize from "../../usecases/normalize.ts";
import * as replies from "../../ui/control-replies.ts";
import * as screens from "../../ui/settings-screens.ts";
import { reply } from "../../ui/frame.ts";
import type { GuildCommand } from "../../app/command-loader.ts";
import { LIFETIME, noticeSelf, toAll, toSelf } from "../../ui/delivery.ts";
import { privateText, publicText } from "../../ui/language.ts";

// 볼륨 정규화: 서버 설정이라 봇이 음성 채널에 없어도 바꿀 수 있다. 그냥 실행하면 켜거나 끄고, 동작에서 상태 보기를 고르면 현재 상태를 본인에게만 보여 준다(누구나)
const exported: GuildCommand = {
  help: { section: "mode", tier: "dj" },
  name: "normalize",
  data: (C) =>
    new SlashCommandBuilder()
      .setName("normalize")
      .setDescription(C.normalize.description)
      .addStringOption((option) => option.setName("action").setDescription(C.normalize.options.action.description).addChoices({ name: C.normalize.options.action.choices.status, value: "status" }).setRequired(false)),

  async execute(interaction) {
    const { guild, member } = interaction;
    const on = normalize.normalizeOn(guild.id);
    if (interaction.options.getString("action") === "status") return toSelf(interaction, reply(screens.shown(privateText(interaction).settings.normalizeNow(on))), LIFETIME.glance);
    const r = await normalize.setNormalize({ guild, member }, !on);
    if (!r.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(r.code));
    return toAll(interaction, replies.normalizeSet(publicText(interaction.guildId), r.on, r.already, member), LIFETIME.result);
  },
};
export default exported;
