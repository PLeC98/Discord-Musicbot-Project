// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 새 리캡 알림을 서버마다 계산해 둔다(ui/recap-announce가 가지고 있고, 재생 중 패널과 대시보드가 읽는다). 알리는 때(rules/recap-announce)에만, 그 기간의 리캡이 열렸을 때만.
// 열렸는지는 봇이 볼 수 있는 모든 음성 채널로 집계한다: 알림은 리캡이 열렸다는 것만 말하고 곡이나 시간을 보여 주지 않는다.
// 같은 서버, 같은 기간은 RECHECK_MS 동안 다시 계산하지 않는다(기동 때와 한 시간마다 호출한다)

import type { Guild } from "discord.js";
import { announcePeriod } from "../rules/recap-announce.ts";
import { clockOf, recapKey, recapRange, type RecapPeriod } from "../rules/local-clock.ts";
import { messageOf } from "../rules/error-kind.ts";
import { guildRecap, userRecap } from "./listening-recap.ts";
import { onHistoryDeleted } from "../store/listening.ts";
import { guildTimeZone, userTimeZone } from "./listening-time-zone.ts";
import { guildAnnounceOf, setGuildAnnounce } from "../ui/recap-announce.ts";
import { personalHeardByGuild } from "../store/listening-personal.ts";
import * as userSettings from "../store/user-settings.ts";
import { sendRecapNotice, type NoticeChannelOf } from "./recap-notice.ts";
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
  // 계산하지 못한 것은 기억하지 않는다(다음 차례에 다시 계산한다)
  if (!r.ok) {
    log.warn(L.player.recapAnnounceFailed({ guildId: guild.id, error: r.code }));
    return false;
  }
  const opened = r.recording && r.recap.opened;
  checked.set(key, { at: now, opened });
  return opened;
}

async function refreshGuild(guild: Guild, now: number, channelOf: NoticeChannelOf | null) {
  const period = announcePeriod(guildTimeZone(guild.id), now);
  const opened = period && (await openedOf(guild, period, now)) ? period : null;
  setGuildAnnounce(guild.id, opened);
  if (opened && channelOf) await sendRecapNotice(guild, opened, channelOf);
}

/** 서버들의 알림을 다시 계산한다. channelOf를 주면 연간 리캡 공지도 보낸다. 한 서버가 실패해도 나머지는 계속한다 */
async function refreshAnnounces(guilds: Iterable<Guild>, now = Date.now(), channelOf: NoticeChannelOf | null = null) {
  for (const guild of guilds) {
    try {
      await refreshGuild(guild, now, channelOf);
    } catch (error) {
      log.warn(L.player.recapAnnounceFailed({ guildId: guild.id, error: messageOf(error) }));
    }
  }
  for (const [key, one] of checked) if (now - one.at >= RECHECK_MS) checked.delete(key);
}

/** 그 서버에 지금 알릴 새 리캡의 기간 키(계산해 둔 것을 읽기만 한다) */
const guildAnnounceReply = (guildId: string) => {
  const period = guildAnnounceOf(guildId);
  return { ready: period ? recapKey(period) : null };
};

// 그 기간의 내 리캡이 열렸는지(같은 사람, 같은 기간은 RECHECK_MS 동안 기억한다)
async function myOpened(userId: string, period: RecapPeriod, now: number): Promise<boolean> {
  const key = `user:${userId}|${recapKey(period)}`;
  const known = checked.get(key);
  if (known && now - known.at < RECHECK_MS) return known.opened;
  const r = await userRecap(userId, period, now);
  if (!r.ok) return false;
  const opened = r.recording && r.recap.opened;
  checked.set(key, { at: now, opened });
  return opened;
}

/** 나에게 지금 알릴 새 리캡의 기간 키(대시보드가 물을 때 계산한다). 날짜는 내 시간대로 센다 */
async function myAnnounceReply(userId: string, now = Date.now()) {
  const period = announcePeriod(userTimeZone(userId), now);
  return { ready: period && (await myOpened(userId, period, now)) ? recapKey(period) : null };
}

/**
 * 서버 목록 위 배너에 올릴 것: 지금 알릴 기간(내 시간대), 내 리캡이 열렸나, 그 기간의 서버 리캡이 열렸고 내가 들은 서버(들은 시간이 많은 차례).
 * isMember: 지금 그 서버의 멤버인가(나간 서버는 빼고 알린다). 알릴 것이 없으면 period가 null
 */
async function myRecapBanner(userId: string, isMember: (guildId: string) => Promise<boolean>, now = Date.now()) {
  const timeZone = userTimeZone(userId);
  const period = announcePeriod(timeZone, now);
  if (!period) return { period: null, me: false, guilds: [] };
  const key = recapKey(period);
  const [from, to] = recapRange(period, clockOf(timeZone));
  // 내 리캡과 같은 기록만: 기록 설정이 없으면 없고, 지운 뒤의 것만(지운 기록은 정리가 돌기 전까지 남아 있다)
  const setting = userSettings.listeningOf(userId);
  const heard = setting ? [...personalHeardByGuild(userId, Math.max(from, setting.deletedAt ?? 0), to)].sort((a, b) => b[1] - a[1]) : [];
  const guilds: string[] = [];
  for (const [guildId] of heard) {
    const opened = guildAnnounceOf(guildId);
    if (opened && recapKey(opened) === key && (await isMember(guildId))) guilds.push(guildId);
  }
  const me = await myOpened(userId, period, now);
  return me || guilds.length ? { period: key, me, guilds } : { period: null, me: false, guilds: [] };
}

let timer: NodeJS.Timeout | null = null;
// 계산 중이면 다음 차례를 건너뛴다(서버가 많아 한 시간을 넘겨도 공지 계산이 겹치지 않게)
let refreshing = false;
async function refreshOnce(guilds: Iterable<Guild>, channelOf: NoticeChannelOf) {
  if (refreshing) return;
  refreshing = true;
  try {
    await refreshAnnounces(guilds, Date.now(), channelOf);
  } finally {
    refreshing = false;
  }
}

/** 기동: 한 번 계산하고 한 시간마다 다시 한다. channelOf: 연간 리캡 공지를 올릴 그 서버의 알림 채널 */
function startAnnounces(guilds: () => Iterable<Guild>, channelOf: NoticeChannelOf) {
  void refreshOnce(guilds(), channelOf);
  if (timer) return;
  timer = setInterval(() => void refreshOnce(guilds(), channelOf), REFRESH_MS);
  timer.unref();
}

export { refreshAnnounces, startAnnounces, guildAnnounceReply, myAnnounceReply, myRecapBanner };
