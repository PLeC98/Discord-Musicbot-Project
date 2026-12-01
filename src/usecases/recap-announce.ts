// 새 리캡 알림을 서버마다 계산해 둔다(ui/recap-announce가 가지고 있고, 재생 중 패널과 대시보드가 읽는다). 알리는 때(rules/recap-announce)에만, 그 기간의 리캡이 열렸을 때만.
// 열렸는지는 봇이 볼 수 있는 모든 음성 채널로 집계한다: 알림은 리캡이 열렸다는 것만 말하고 곡이나 시간을 보여 주지 않는다.
// 같은 서버, 같은 기간은 RECHECK_MS 동안 다시 계산하지 않는다(기동 때와 한 시간마다 호출한다)

import type { Guild } from "discord.js";
import { announceWindow } from "../rules/recap-announce.ts";
import { recapKey, type RecapPeriod } from "../rules/local-clock.ts";
import { messageOf } from "../rules/error-kind.ts";
import { guildRecap, userRecap } from "./listening-recap.ts";
import { onHistoryDeleted } from "../store/listening.ts";
import { guildTimeZone, userTimeZone } from "./listening-time-zone.ts";
import { guildAnnounceOf, setGuildAnnounce, type GuildAnnounce } from "../ui/recap-announce.ts";
import type { Announce } from "../rules/recap-announce.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "player", sub: "listening" });

/** 같은 서버, 같은 기간이 열렸는지 다시 확인하지 않는 시간(ms) */
const RECHECK_MS = 6 * 3_600_000;
/** 다시 계산하는 간격(ms) */
const REFRESH_MS = 3_600_000;

const checked = new Map<string, { at: number; opened: boolean }>();
// 청취 기록을 지우면 열렸던 리캡이 닫힐 수 있어 다시 확인한다
onHistoryDeleted(() => checked.clear());

// 그 기간의 서버 리캡이 열렸는지(기록이 켜져 있고 청취 시간이 임계값을 넘었다)
async function openedOf(guild: Guild, period: RecapPeriod, now: number): Promise<boolean> {
  const key = `${guild.id}|${recapKey(period)}`;
  const known = checked.get(key);
  if (known && now - known.at < RECHECK_MS) return known.opened;
  const me = guild.members.me;
  if (!me) return false;
  const r = await guildRecap(guild, me, period, { now });
  const opened = r.ok && r.recording && r.recap.opened;
  checked.set(key, { at: now, opened });
  return opened;
}

async function refreshGuild(guild: Guild, now: number) {
  const w = announceWindow(guildTimeZone(guild.id), now);
  const target = w.panel?.kind === "ready" ? w.panel.period : w.panel ? ({ kind: "year", y: w.panel.year } as const) : null;
  const panel = w.panel && target && (await openedOf(guild, target, now)) ? w.panel : null;
  const month = w.month && (await openedOf(guild, w.month, now)) ? w.month : null;
  setGuildAnnounce(guild.id, { panel, month });
}

/** 서버들의 알림을 다시 계산한다. 한 서버가 실패해도 나머지는 계속한다 */
async function refreshAnnounces(guilds: Iterable<Guild>, now = Date.now()) {
  for (const guild of guilds) {
    try {
      await refreshGuild(guild, now);
    } catch (error) {
      log.debug(L.player.recapAnnounceFailed({ guildId: guild.id, error: messageOf(error) }));
    }
  }
  for (const [key, one] of checked) if (now - one.at >= RECHECK_MS) checked.delete(key);
}

// 알림을 대시보드에 주는 모양: ready, month는 기간 키, teaser는 해
const replyOf = ({ panel, month }: GuildAnnounce) => ({ ready: panel?.kind === "ready" ? recapKey(panel.period) : null, teaser: panel?.kind === "teaser" ? panel.year : null, month: month ? recapKey(month) : null });

/** 그 서버에 지금 알릴 새 리캡(계산해 둔 것을 읽기만 한다) */
const guildAnnounceReply = (guildId: string) => replyOf(guildAnnounceOf(guildId));

// 그 기간의 내 리캡이 열렸는지(같은 사람, 같은 기간은 RECHECK_MS 동안 기억한다)
async function myOpened(userId: string, period: RecapPeriod, now: number): Promise<boolean> {
  const key = `user:${userId}|${recapKey(period)}`;
  const known = checked.get(key);
  if (known && now - known.at < RECHECK_MS) return known.opened;
  const r = await userRecap(userId, period, null, now);
  const opened = r.ok && r.recording && r.recap.opened;
  checked.set(key, { at: now, opened });
  return opened;
}

/** 나에게 지금 알릴 새 리캡(대시보드가 물을 때 계산한다). 날짜는 내 시간대로 센다 */
async function myAnnounceReply(userId: string, now = Date.now()) {
  const w = announceWindow(userTimeZone(userId), now);
  const target: RecapPeriod | null = w.panel?.kind === "ready" ? w.panel.period : w.panel ? { kind: "year", y: w.panel.year } : null;
  const panel: Announce | null = w.panel && target && (await myOpened(userId, target, now)) ? w.panel : null;
  const month = w.month && (await myOpened(userId, w.month, now)) ? w.month : null;
  return replyOf({ panel, month });
}

let timer: NodeJS.Timeout | null = null;
/** 기동: 한 번 계산하고 한 시간마다 다시 한다 */
function startAnnounces(guilds: () => Iterable<Guild>) {
  void refreshAnnounces(guilds());
  if (timer) return;
  timer = setInterval(() => void refreshAnnounces(guilds()), REFRESH_MS);
  timer.unref();
}

export { refreshAnnounces, startAnnounces, guildAnnounceReply, myAnnounceReply };
