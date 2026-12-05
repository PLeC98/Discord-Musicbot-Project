// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 전용 채널에 메시지가 올라오면 끝난 패널을 맨 아래로. 재생 중인 패널은 5초 갱신이 맡는다.

import { Events } from "discord.js";
import type { ClientEvent } from "../../app/main.ts";

const exported: ClientEvent<Events.MessageCreate> = {
  name: Events.MessageCreate,
  async execute({ panels }, message) {
    if (!message.guild) return;
    await panels.scheduleIdleRepin(message.guild, message.channel.id);
  },
};
export default exported;
