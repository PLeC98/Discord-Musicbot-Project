// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버마다 지금 알릴 새 리캡(정리 작업 usecases/recap-announce가 한 시간마다 계산해 둔다)과 재생 중 패널에 붙이는 한 줄.
// 패널을 그릴 때 계산하지 않고 여기서 읽기만 한다. 봇이 켜져 있는 동안만 기억한다(기동 직후 첫 계산 전에는 줄이 없다)

import { commandMention } from "./command-mentions.ts";
import type { BotText } from "./text/index.ts";
import type { RecapPeriod } from "../rules/local-clock.ts";

// 서버마다 알리는 리캡의 기간. 리캡이 열린 것만 담는다
const announces = new Map<string, RecapPeriod>();

function setGuildAnnounce(guildId: string, period: RecapPeriod | null) {
  if (period) announces.set(guildId, period);
  else announces.delete(guildId);
}

/** 그 서버에 지금 알리는 리캡의 기간(없으면 null) */
const guildAnnounceOf = (guildId: string): RecapPeriod | null => announces.get(guildId) ?? null;

/** 재생 중 패널의 맨 아래 작은 줄(없으면 null) */
function announceLine(T: BotText, guildId: string): string | null {
  const p = announces.get(guildId);
  if (!p) return null;
  const t = T.recap.panel();
  const name = p.kind === "month" ? t.month(p.y, p.m) : p.kind === "quarter" ? t.quarter(p.y, p.q) : t.year(p.y);
  return `-# ${t.ready(name, commandMention("recap", guildId))}`;
}

export { setGuildAnnounce, guildAnnounceOf, announceLine };
