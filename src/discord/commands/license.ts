// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /license: 봇의 라이선스(AGPL-3.0)와 운영 소스 코드를 본인에게만 보여 준다. AGPL은 이 봇을 쓰는 사람에게 지금 돌고 있는 버전의 소스를 받을 길을 열어 두게 한다

import { SlashCommandBuilder } from "discord.js";
import config from "../../config/index.ts";
import type { AnywhereCommand } from "../../app/command-loader.ts";
import { LIFETIME, toSelf } from "../../ui/delivery.ts";
import { reply } from "../../ui/frame.ts";
import { licenseView } from "../../ui/license-view.ts";
import { privateText } from "../../ui/language.ts";

const exported: AnywhereCommand = {
  help: { section: "info", tier: "everyone" },
  anywhere: true,
  name: "license",
  data: (C) => new SlashCommandBuilder().setName("license").setDescription(C.license.description),

  async execute(interaction) {
    await toSelf(interaction, reply(licenseView(privateText(interaction), { sourceRepo: config.bot.sourceRepo, projectRepo: config.bot.projectRepo })), LIFETIME.screen);
  },
};
export default exported;
