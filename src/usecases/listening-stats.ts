// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버 통계와 내 통계를 조회한다. 필터 값(서버 기록 켜짐과 삭제 시각, 본인의 기록 설정, 볼 수 있는 채널)과 시간대, 기간의 [시작, 끝)을 정해 조회 워커에 넘긴다.
// 서버 통계는 서버의 시간대, 내 통계는 본인의 시간대로 낸다. 볼 수 없는 음성 채널에서 들은 재생은 집계하지 않는다(usecases/listening-history와 같은 기준)

import { PermissionFlagsBits, type Guild, type GuildMember } from "discord.js";
import { guildState } from "../store/listening-guilds.ts";
import * as userSettings from "../store/user-settings.ts";
import { queryStats } from "../store/listening-query.ts";
import { aggregate, type Stats } from "../rules/listening-stats.ts";
import { clockOf, periodStart, recapKey, recapRange, type Period, type RecapPeriod } from "../rules/local-clock.ts";
import { codeOf } from "../rules/error-kind.ts";
import type { Code } from "../rules/problems.ts";
import { guildTimeZone, userTimeZone } from "./listening-time-zone.ts";
import { personalState } from "./listening-settings.ts";
import { availableOf } from "./listening-recap.ts";

/**
 * 통계의 기간: 지금에서 거슬러 센 것(이번 주, 최근 4주 등, local-clock의 Period)이나 정해진 월, 분기, 연(리캡과 같은 기간)
 */
type StatsPeriod = Period | RecapPeriod;

/**
 * 조회 결과. period: 기간의 키(Period 이름이나 리캡 기간 키), from, to: 기간의 [시작, 끝)(전체면 from이 null, 지금까지면 to가 null),
 * recording: 기록이 켜져 있다(서버는 서버 기록, 내 통계는 본인의 기록 설정이 있다), guilds: 내 통계에서 들은 기록이 있는 서버(서버 통계는 빈 목록),
 * available: 기록이 있는 월, 분기, 연의 키(기간 고르기)
 */
type StatsResult = { ok: true; period: string; timeZone: string; from: number | null; to: number | null; recording: boolean; stats: Stats; guilds: string[]; available: string[] } | { ok: false; code: Extract<Code, "stats-busy" | "stats-failed"> };

// 기간의 키와 [시작, 끝). 지금에서 거슬러 센 기간은 끝이 없다(지금까지). 정해진 기간의 끝이 지금보다 뒤면 지금까지와 같다
function rangeOf(period: StatsPeriod, now: number, timeZone: string): { key: string; from: number | null; to: number | null } {
  const clock = clockOf(timeZone);
  if (typeof period === "string") return { key: period, from: periodStart(period, now, clock), to: null };
  const [from, to] = recapRange(period, clock);
  return { key: recapKey(period), from, to: to > now ? null : to };
}

type Viewer = Pick<GuildMember, "permissionsIn">;

const empty = (personal: boolean): Stats => aggregate({ plays: [], hours: [], items: new Map(), from: null, clock: clockOf("UTC"), personal });

// 조회 워커의 실패를 문제 코드로 바꾼다
const refusal = (error: unknown): Extract<StatsResult, { ok: false }> => ({ ok: false, code: codeOf(error) === "STATS_BUSY" ? "stats-busy" : "stats-failed" });

/** 서버 통계. 보는 사람이 볼 수 있는 채널의 재생만 집계한다 */
async function guildStats(guild: Pick<Guild, "id" | "channels">, viewer: Viewer, period: StatsPeriod, now = Date.now()): Promise<StatsResult> {
  const timeZone = guildTimeZone(guild.id);
  const { key, from, to } = rangeOf(period, now, timeZone);
  const state = guildState(guild.id);
  // 서버 기록을 끄면 삭제가 끝나기 전에도 보이지 않는다
  if (!state.enabled) return { ok: true, period: key, timeZone, from, to, recording: false, stats: empty(false), guilds: [], available: [] };
  const available = [...availableOf("guild", guild.id, { timeZone, now, since: state.deletedAt })];
  // 기록에 남는 채널은 음성 채널뿐이다. 다른 채널까지 권한을 계산하면 메뉴를 바꿀 때마다 봇 스레드가 서버의 채널 수만큼 돈다
  const existing = [...guild.channels.cache.values()].filter((channel) => channel.isVoiceBased());
  const visible = existing.filter((channel) => viewer.permissionsIn(channel).has(PermissionFlagsBits.ViewChannel));
  try {
    const reply = await queryStats({ kind: "guild", guildId: guild.id, deletedAt: state.deletedAt, visibleChannels: visible.map((c) => c.id), existingChannels: existing.map((c) => c.id), from, to, timeZone });
    return { ok: true, period: key, timeZone, from, to, recording: true, stats: reply.stats, guilds: [], available };
  } catch (error) {
    return refusal(error);
  }
}

/** 내 통계. guildId가 있으면 그 서버에서 들은 것만. 꺼짐(켠 적이 없거나 삭제한 경우)이면 빈 통계이고 recording이 false다(/privacy와 같은 상태) */
async function userStats(userId: string, period: StatsPeriod, guildId: string | null = null, now = Date.now()): Promise<StatsResult> {
  const timeZone = userTimeZone(userId);
  const { key, from, to } = rangeOf(period, now, timeZone);
  const setting = userSettings.listeningOf(userId);
  if (!setting || personalState(userId).kind === "off") return { ok: true, period: key, timeZone, from, to, recording: false, stats: empty(true), guilds: [], available: [] };
  // 기간 고르기는 서버를 거르지 않은 기록으로(서버를 바꿔도 같은 칸)
  const available = [...availableOf("user", userId, { timeZone, now, since: setting.deletedAt })];
  try {
    const reply = await queryStats({ kind: "user", userId, deletedAt: setting.deletedAt, guildId, from, to, timeZone });
    return { ok: true, period: key, timeZone, from, to, recording: true, stats: reply.stats, guilds: reply.guilds, available };
  } catch (error) {
    return refusal(error);
  }
}

export { guildStats, userStats };
export type { StatsPeriod };
export type { StatsResult };
