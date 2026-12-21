// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 새 리캡 알림을 서버마다 계산해 둔다(ui/recap-announce가 가지고 있고, 재생 중 패널, 채널 공지, 대시보드가 읽는다). 알리는 때(rules/recap-announce)에 그 기간의 리캡이 열렸을 때만 담는다.
// 서버 쪽 알림(패널 줄, 채널 공지)은 서버의 공지 주기를, 대시보드의 점과 배너는 보는 사람의 주기를 따른다.
// 열렸는지는 봇이 볼 수 있는 모든 음성 채널로 집계한다: 알림은 리캡이 열렸다는 것만 말하고 곡이나 시간을 보여 주지 않는다.
// 같은 서버, 같은 기간은 RECHECK_MS 동안 다시 계산하지 않는다(기동 때와 한 시간마다 호출한다)

import type { Guild } from "discord.js";
import { announcePeriods, inCadence, ofCadence } from "../rules/recap-announce.ts";
import { clockOf, recapKey, recapRange, type RecapPeriod } from "../rules/local-clock.ts";
import { messageOf } from "../rules/error-kind.ts";
import { guildRecapOpened, userRecapOpened } from "./listening-recap.ts";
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
  const r = await guildRecapOpened(guild, me, period, now);
  // 계산하지 못한 것은 기억하지 않는다(다음 차례에 다시 계산한다)
  if (!r.ok) {
    log.warn(L.player.recapAnnounceFailed({ guildId: guild.id, error: r.code }));
    return false;
  }
  const opened = r.recording && r.opened;
  checked.set(key, { at: now, opened });
  return opened;
}

async function refreshGuild(guild: Guild, now: number, channelOf: NoticeChannelOf | null) {
  const opened: RecapPeriod[] = [];
  for (const period of announcePeriods(guildTimeZone(guild.id), now)) if (await openedOf(guild, period, now)) opened.push(period);
  setGuildAnnounce(guild.id, opened);
  if (opened.length && channelOf) await sendRecapNotice(guild, opened, channelOf);
}

/** 서버들의 알림을 다시 계산한다. channelOf를 주면 리캡 공지도 보낸다. 한 서버가 실패해도 나머지 서버는 계속 계산한다 */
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

/** 그 서버에 지금 알릴 새 리캡의 기간 키(계산해 둔 것을 보는 사람의 주기로 거른다) */
const guildAnnounceReply = (guildId: string, userId: string) => ({ ready: ofCadence(guildAnnounceOf(guildId), userSettings.recapAnnounceOf(userId)).map(recapKey) });

// 그 기간의 내 리캡이 열렸는지(같은 사람, 같은 기간은 RECHECK_MS 동안 기억한다)
async function myOpened(userId: string, period: RecapPeriod, now: number): Promise<boolean> {
  const key = `user:${userId}|${recapKey(period)}`;
  const known = checked.get(key);
  if (known && now - known.at < RECHECK_MS) return known.opened;
  const r = await userRecapOpened(userId, period, now);
  if (!r.ok) return false;
  const opened = r.recording && r.opened;
  checked.set(key, { at: now, opened });
  return opened;
}

// 나에게 알릴 때인 기간(내 시간대, 내 주기)
const myPeriods = (userId: string, now: number) => ofCadence(announcePeriods(userTimeZone(userId), now), userSettings.recapAnnounceOf(userId));

/** 나에게 지금 알릴 새 리캡의 기간 키(대시보드가 조회할 때 계산한다) */
async function myAnnounceReply(userId: string, now = Date.now()) {
  const ready: string[] = [];
  for (const period of myPeriods(userId, now)) if (await myOpened(userId, period, now)) ready.push(recapKey(period));
  return { ready };
}

/**
 * 서버 목록 위 배너에 올릴 것: 알릴 기간(내 시간대, 내 주기에 해당하는 종류) 중 열린 것이 있는 기간, 내 리캡이 열린 가장 짧은 기간,
 * 그 기간들의 서버 리캡이 열렸고 내가 들은 서버와 그 서버에서 열린 가장 짧은 기간(들은 시간이 긴 순서).
 * isMember: 지금 그 서버의 멤버인가(나간 서버는 빼고 알린다). 알릴 것이 없으면 periods가 빈 배열
 */
async function myRecapBanner(userId: string, isMember: (guildId: string) => Promise<boolean>, now = Date.now()) {
  const none = { periods: [], me: null, guilds: [] };
  const timeZone = userTimeZone(userId);
  const periods = inCadence(myPeriods(userId, now), userSettings.recapAnnounceOf(userId));
  if (!periods.length) return none;
  const keys = periods.map(recapKey);
  // 함께 끝난 기간이라 가장 긴 기간의 범위가 나머지를 덮는다
  const [from, to] = recapRange(periods[0] as RecapPeriod, clockOf(timeZone));
  // 내 리캡과 같은 기록만: 기록 설정이 없으면 없고, 지운 뒤의 것만(지운 기록은 정리가 돌기 전까지 남아 있다)
  const setting = userSettings.listeningOf(userId);
  const heard = setting ? [...personalHeardByGuild(userId, Math.max(from, setting.deletedAt ?? 0), to)].sort((a, b) => b[1] - a[1]) : [];
  const guilds: Array<{ id: string; period: string }> = [];
  // 제목에 쓸 기간: 모든 버튼의 열린 기간을 합친다(버튼은 그중 가장 짧은 기간을 연다)
  const shown = new Set<string>();
  for (const [guildId] of heard) {
    const announced = new Set(guildAnnounceOf(guildId).map(recapKey));
    const opened = keys.filter((key) => announced.has(key));
    const period = opened.at(-1);
    if (!period || !(await isMember(guildId))) continue;
    guilds.push({ id: guildId, period });
    for (const key of opened) shown.add(key);
  }
  let me: string | null = null;
  for (const period of periods) {
    if (!(await myOpened(userId, period, now))) continue;
    me = recapKey(period);
    shown.add(recapKey(period));
  }
  return me || guilds.length ? { periods: keys.filter((key) => shown.has(key)), me, guilds } : none;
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

/** 기동: 한 번 계산하고 한 시간마다 다시 한다. channelOf: 리캡 공지를 올릴 그 서버의 알림 채널 */
function startAnnounces(guilds: () => Iterable<Guild>, channelOf: NoticeChannelOf) {
  void refreshOnce(guilds(), channelOf);
  if (timer) return;
  timer = setInterval(() => void refreshOnce(guilds(), channelOf), REFRESH_MS);
  timer.unref();
}

export { refreshAnnounces, startAnnounces, guildAnnounceReply, myAnnounceReply, myRecapBanner };
