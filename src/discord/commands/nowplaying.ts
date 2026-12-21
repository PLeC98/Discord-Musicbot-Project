// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { SlashCommandBuilder } from "discord.js";
import type { GuildCommand } from "../../app/command-loader.ts";
import { reply } from "../../ui/frame.ts";
import { nowPlayingView } from "../../ui/now-playing-info.ts";
import * as discordArt from "../../ui/discord-art.ts";
import { LIFETIME, noticeSelf, toSelf } from "../../ui/delivery.ts";
import { privateText } from "../../ui/language.ts";

const exported: GuildCommand = {
  help: { section: "explore", tier: "everyone" },
  name: "nowplaying",
  data: (C) => new SlashCommandBuilder().setName("nowplaying").setDescription(C.nowplaying.description),

  async execute(interaction, bot) {
    const player = bot.players.get(interaction.guild.id);
    if (!player) return await noticeSelf(interaction, privateText(interaction).errors.notice("no-song"));
    if (!player.currentTrack) return await noticeSelf(interaction, privateText(interaction).errors.notice("no-song"));
    // 직접 링크 곡은 파일 태그의 앨범 아트를 첨부한다(ui/discord-art). 유튜브 큰 썸네일 확인은 기다리지 않는다(3초 안에 응답하게. 재생 패널이 보통 이미 확인해 둔다)
    const art = await discordArt.artFor(player.currentTrack, { wait: false });
    await toSelf(interaction, reply(nowPlayingView(privateText(interaction), player, player.currentTrack, art), art?.file && [art.file]), LIFETIME.screen);
  },
};
export default exported;
