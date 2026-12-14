// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버마다 지금 알릴 새 리캡(정리 작업 usecases/recap-announce가 한 시간마다 계산해 둔다)과 재생 중 패널에 붙이는 한 줄.
// 패널을 그릴 때 계산하지 않고 여기서 읽기만 한다. 봇이 켜져 있는 동안만 기억한다(기동 직후 첫 계산 전에는 줄이 없다)

import { commandMention } from "./command-mentions.ts";
import type { BotText } from "./text/index.ts";
import type { RecapPeriod } from "../rules/local-clock.ts";
import { ofCadence } from "../rules/recap-announce.ts";
import * as guildSettings from "../store/guild-settings.ts";

// 서버마다 알릴 때인 리캡 중 열린 것(해, 분기, 달 차례). 주기와 상관없이 모두 담고, 읽는 쪽이 주기로 거른다
const announces = new Map<string, RecapPeriod[]>();

function setGuildAnnounce(guildId: string, periods: readonly RecapPeriod[]) {
  if (periods.length) announces.set(guildId, [...periods]);
  else announces.delete(guildId);
}

/** 그 서버에 알릴 때인 리캡 중 열린 것(주기로 거르지 않았다) */
const guildAnnounceOf = (guildId: string): RecapPeriod[] => announces.get(guildId) ?? [];

/** 재생 중 패널의 맨 아래 작은 줄. 서버의 공지 주기를 따른다(없으면 null) */
function announceLine(T: BotText, guildId: string): string | null {
  const opened = guildAnnounceOf(guildId);
  const periods = opened.length ? ofCadence(opened, guildSettings.resolveRecapAnnounce(guildId)) : [];
  if (!periods.length) return null;
  const t = T.recap.panel();
  return `-# ${t.ready(t.periods(periods), commandMention("recap", guildId))}`;
}

export { setGuildAnnounce, guildAnnounceOf, announceLine };
