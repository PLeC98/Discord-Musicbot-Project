// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { SlashCommandBuilder } from "discord.js";
import { answerAutoplay } from "../interactions/autoplay.ts";
import type { GuildCommand } from "../../app/command-loader.ts";
import { autoplayReady } from "../../config/genres.ts";

// 장르는 옵션으로 받지 않는다. 자동재생 버튼과 같은 선택 화면을 표시한다.
// 옵션으로 받으면 목록이 기동 시점에 굳어(choices) 장르를 고쳐도 재배포 전까지 반영되지 않는다.

const exported: GuildCommand = {
  help: { section: "mode", tier: "dj" },
  // 운영자가 자동재생을 껐거나 장르가 없으면 등록하지 않는다
  enabled: autoplayReady,
  name: "autoplay",
  data: (C) => new SlashCommandBuilder().setName("autoplay").setDescription(C.autoplay.description),

  execute(interaction, bot) {
    return answerAutoplay(interaction, bot.players.get(interaction.guild.id), bot.appEmojis);
  },
};
export default exported;
