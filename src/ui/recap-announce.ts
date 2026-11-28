// 서버마다 지금 알릴 새 리캡(정리 작업 usecases/recap-announce가 한 시간마다 계산해 둔다)과 재생 중 패널에 붙이는 한 줄.
// 패널을 그릴 때 계산하지 않고 여기서 읽기만 한다. 봇이 켜져 있는 동안만 기억한다(기동 직후 첫 계산 전에는 줄이 없다)

import { commandMention } from "./command-mentions.ts";
import type { BotText } from "./text/index.ts";
import type { Announce } from "../rules/recap-announce.ts";
import type { RecapPeriod } from "../rules/local-clock.ts";

/** 서버마다: panel은 재생 중 패널과 대시보드 알림, month는 대시보드 점만. 리캡이 열린 것만 담는다 */
type GuildAnnounce = { panel: Announce | null; month: RecapPeriod | null };

const announces = new Map<string, GuildAnnounce>();

function setGuildAnnounce(guildId: string, value: GuildAnnounce) {
  if (value.panel || value.month) announces.set(guildId, value);
  else announces.delete(guildId);
}

/** 그 서버에 지금 알릴 것(없으면 둘 다 null) */
const guildAnnounceOf = (guildId: string): GuildAnnounce => announces.get(guildId) ?? { panel: null, month: null };

/** 재생 중 패널의 맨 아래 작은 줄(없으면 null) */
function announceLine(T: BotText, guildId: string): string | null {
  const panel = announces.get(guildId)?.panel;
  if (!panel) return null;
  const t = T.recap.panel();
  if (panel.kind === "teaser") return `-# ${t.teaser(panel.year)}`;
  const p = panel.period;
  const name = p.kind === "month" ? t.month(p.y, p.m) : p.kind === "quarter" ? t.quarter(p.y, p.q) : t.year(p.y);
  return `-# ${t.ready(name, commandMention("recap", guildId))}`;
}

export { setGuildAnnounce, guildAnnounceOf, announceLine };
export type { GuildAnnounce };
