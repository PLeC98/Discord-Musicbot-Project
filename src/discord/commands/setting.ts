// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { SlashCommandBuilder, PermissionFlagsBits } from "discord.js";
import type { GuildCommand } from "../../app/command-loader.ts";
import { reply } from "../../ui/frame.ts";
import { panel } from "../interactions/settings-panel-handler.ts";
import { LIFETIME, toSelf } from "../../ui/delivery.ts";
import { privateText } from "../../ui/language.ts";

// 서버 설정 한 화면(DJ 역할, SponsorBlock, 연령 제한 콘텐츠). 선택하면 바로 저장한다.
// 처리는 src/discord/interactions/settings-panel-handler.ts (customId: setting:*). 봇 전체에서 끈 기능의 부분은 화면을 그릴 때 빠진다(명령은 늘 있다)
const exported: GuildCommand = {
  help: { section: "channel", tier: "server-manager" },
  // 설명에 부분 이름을 적지 않는다. 운영자가 끈 기능의 부분은 화면에 없어 그때그때 다르다
  name: "setting",
  data: (C) => new SlashCommandBuilder().setName("setting").setDescription(C.setting.description).setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  async execute(interaction) {
    await toSelf(interaction, reply(await panel(privateText(interaction), interaction.guild)), LIFETIME.screen);
  },
};
export default exported;
