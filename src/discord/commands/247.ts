// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { SlashCommandBuilder, MessageFlags } from "discord.js";
import * as stay from "../../usecases/stay.ts";
import * as replies from "../../ui/control-replies.ts";
import type { GuildCommand } from "../../app/command-loader.ts";
import { LIFETIME, noticeSelf, toAll } from "../../ui/delivery.ts";
import { privateText, publicText } from "../../ui/language.ts";

// 상주 모드(24/7)를 켜거나 끈다. 지금 상태는 재생 패널의 상태 줄, 끝난 패널이 보여 준다
const exported: GuildCommand = {
  help: { section: "channel", tier: "dj" },
  name: "247",
  data: (C) => new SlashCommandBuilder().setName("247").setDescription(C["247"].description),

  async execute(interaction, bot) {
    const { guild, member, channel } = interaction;
    const on = stay.seatChannelOf(guild.id) === null;
    // 켜기는 음성 채널에 연결할 수 있어 몇 초 걸린다. 응답 유예(defer)는 본인에게만 보이게 한다(거절은 그 자리에 안내하고, 켬은 채널에 새로 보낸다)
    if (on) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const r = on ? await stay.turnOn(bot, { guild, member, textChannel: channel }) : await stay.turnOff(bot, { guild, member });
    if (!r.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(r.code));
    if (r.kind === "on") return toAll(interaction, replies.stayOn(publicText(guild.id), r.channelId, r.already, member), LIFETIME.result);
    return toAll(interaction, replies.stayOff(publicText(guild.id), r.already, member), LIFETIME.result);
  },
};
export default exported;
