// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 청취 기록(서버의 최근 재생, 내 개인 기록)을 찾고 지운다.
// 볼 수 없는 음성 채널에서 무엇을 들었는지 드러나지 않게, 서버 기록은 재생된 채널을 모두 볼 수 있을 때만 보여 주고 지운다(채널을 모르는 재생은 보이지 않는다).
// 지금 있는 채널은 보는 사람의 실제 권한(권한 수준 오버라이드의 대역 멤버가 아니다)으로, 삭제된 채널은 기록 당시 모두에게 공개였는지로 판정한다

import { PermissionFlagsBits, type Guild, type GuildMember } from "discord.js";
import * as listening from "../store/listening.ts";
import type { RecentPlay } from "../store/listening.ts";
import * as listeningPersonal from "../store/listening-personal.ts";
import type { RecentPersonal } from "../store/listening-personal.ts";
import { guildState, mayKeep } from "../store/listening-guilds.ts";
import { heardItem, saveRecap, savedRecap, savedYears, type RecapScope } from "../store/listening-recaps.ts";
import type { HistoryCursor, HistoryFilter } from "../store/history-filter.ts";
import * as userSettings from "../store/user-settings.ts";
import { forgetDeleted } from "../player/listening-recorder.ts";
import { withoutItems } from "../rules/listening-recap.ts";
import { clockOf, historyStart, recapRange, type HistoryRange } from "../rules/local-clock.ts";
import { messageOf } from "../rules/error-kind.ts";
import type { Code } from "../rules/problems.ts";
import { isServerManager } from "./permissions.ts";
import { purge } from "./listening-settings.ts";
import { guildTimeZone, userTimeZone } from "./listening-time-zone.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "player", sub: "listening" });

/** 한 번에 보여 줄 재생 수 */
const PAGE = 30;
// 볼 수 없는 재생을 빼고 모자라면 더 읽을 때의 상한(재생 수). 볼 수 없는 재생만 이어지는 서버에서 끝없이 읽지 않게 한다
const SCAN_MAX = 600;
// 찾기 결과를 모두 지울 때 한 번에 읽고 지우는 재생 수. 단계 사이에 이벤트 루프를 놓아 음성 패킷이 밀리지 않게 한다
const STEP = 500;

type Viewer = Pick<GuildMember, "permissionsIn">;

function seesChannel(guild: Pick<Guild, "channels">, viewer: Viewer, channel: { id: string; public: boolean }) {
  const now = guild.channels.cache.get(channel.id);
  if (!now) return channel.public;
  return viewer.permissionsIn(now).has(PermissionFlagsBits.ViewChannel);
}

/** 찾기 요청. q: 찾을 글(없으면 null), range: 기간(없으면 전체) */
type HistoryQuery = { q: string | null; range: HistoryRange | null };
const ALL: HistoryQuery = { q: null, range: null };

// 찾기 요청을 그 기록의 시간대로 시각 조건으로 바꾼다
const filterOf = ({ q, range }: HistoryQuery, timeZone: string, now: number): HistoryFilter => ({ q: q?.trim() || null, from: range ? historyStart(range, now, clockOf(timeZone)) : null, to: null });

const tick = () => new Promise((done) => setImmediate(done));

// 보는 사람이 볼 수 있는 서버 재생인가(서버 기록에 남아 있고, 재생된 채널을 모두 볼 수 있다)
const visible = (guild: Pick<Guild, "channels">, viewer: Viewer, row: Pick<RecentPlay, "guildId" | "recordedFrom" | "channels">) => mayKeep(row.guildId, row.recordedFrom) && row.channels.length > 0 && row.channels.every((c) => seesChannel(guild, viewer, c));

/**
 * 그 서버의 최근 재생 중 보는 사람이 볼 수 있는 것(최근에 시작한 것부터). before: 이 자리 뒤의 것만(더 보기), query: 찾기 요청.
 * more: 뒤에 더 읽을 재생이 남았다. next: 더 볼 때 넘길 before
 */
function recentPlaysFor(guild: Pick<Guild, "id" | "channels">, viewer: Viewer, { before = null, limit = PAGE, query = ALL, now = Date.now() }: { before?: HistoryCursor | null; limit?: number; query?: HistoryQuery; now?: number } = {}) {
  // 서버 기록을 끄면 삭제가 끝나기 전에도 보이지 않는다
  if (!guildState(guild.id).enabled) return { plays: [], more: false, next: null };
  const filter = filterOf(query, guildTimeZone(guild.id), now);
  const batch = limit * 2;
  const shown: RecentPlay[] = [];
  let cursor = before;
  let scanned = 0;
  // 기록을 끝까지 다 읽었다
  let exhausted = false;
  while (!exhausted && shown.length < limit && scanned < SCAN_MAX) {
    const rows = listening.recent(guild.id, { limit: batch, before: cursor, filter });
    scanned += rows.length;
    let read = 0;
    for (const row of rows) {
      read++;
      cursor = { at: row.startedAt, id: row.id };
      if (visible(guild, viewer, row)) shown.push(row);
      if (shown.length === limit) break;
    }
    exhausted = rows.length < batch && read === rows.length;
  }
  return { plays: shown, more: !exhausted, next: cursor };
}

/** 내 개인 기록(최근에 시작한 것부터). guildId: 그 서버에서 들은 것만. more, next는 recentPlaysFor와 같다 */
function myPlaysFor(userId: string, { before = null, limit = PAGE, query = ALL, guildId = null, now = Date.now() }: { before?: HistoryCursor | null; limit?: number; query?: HistoryQuery; guildId?: string | null; now?: number } = {}) {
  const rows = listeningPersonal.recentPersonal(userId, { limit: limit + 1, before, guildId, filter: filterOf(query, userTimeZone(userId), now) });
  const plays: RecentPersonal[] = rows.slice(0, limit);
  const last = plays.at(-1);
  return { plays, more: rows.length > limit, next: last ? { at: last.startedAt, id: last.playId } : null };
}

/** 내 기록이 있는 서버(청취 기록의 서버 거르기) */
const myGuildsOf = (userId: string) => listeningPersonal.personalGuilds(userId);

/** 지울 것. ids: 고른 재생(서버 재생 id, 개인 기록의 재생 id), query: 찾기 요청에 맞는 것 모두(guildId: 내 기록을 그 서버의 것만) */
type HistoryTarget = { ids: string[] } | { query: HistoryQuery; guildId?: string | null };
type Deleted = { id: string; itemKey: string; startedAt: number };
type DeleteResult = { ok: true; deleted: number } | { ok: false; code: Extract<Code, "must-server-manager" | "history-delete-failed"> };

// 찾기 요청에 맞는 끝난 서버 재생 중 보는 사람이 볼 수 있는 것 모두
async function guildMatches(guild: Pick<Guild, "id" | "channels">, viewer: Viewer, filter: HistoryFilter): Promise<Deleted[]> {
  const out: Deleted[] = [];
  for (let before: HistoryCursor | null = null; ; await tick()) {
    const rows = listening.recent(guild.id, { limit: STEP, before, filter });
    for (const row of rows) if (row.endedAt !== null && visible(guild, viewer, row)) out.push({ id: row.id, itemKey: row.itemKey, startedAt: row.startedAt });
    if (rows.length < STEP) return out;
    const last = rows[rows.length - 1];
    before = { at: last.startedAt, id: last.id };
  }
}

// 찾기 요청에 맞는 끝난 개인 기록 모두
async function myMatches(userId: string, filter: HistoryFilter, guildId: string | null): Promise<Deleted[]> {
  const out: Deleted[] = [];
  for (let before: HistoryCursor | null = null; ; await tick()) {
    const rows = listeningPersonal.recentPersonal(userId, { limit: STEP, before, filter, guildId });
    for (const row of rows) if (row.endedAt !== null) out.push({ id: row.playId, itemKey: row.itemKey, startedAt: row.startedAt });
    if (rows.length < STEP) return out;
    const last = rows[rows.length - 1];
    before = { at: last.startedAt, id: last.playId };
  }
}

// 저장된 연간 리캡에서 그 해에 남은 재생이 없게 된 재생 항목의 줄을 뺀다(원본이 지워진 해는 다시 계산할 수 없다)
function scrubSaved(scope: RecapScope, owner: string, rows: Deleted[], timeZone: string) {
  const clock = clockOf(timeZone);
  for (const y of savedYears(scope, owner)) {
    const [from, to] = recapRange({ kind: "year", y }, clock);
    const keys = new Set(rows.filter((r) => r.startedAt >= from && r.startedAt < to).map((r) => r.itemKey));
    const gone = new Set([...keys].filter((key) => !heardItem(scope, owner, key, from, to)));
    const recap = gone.size ? savedRecap(scope, owner, y) : null;
    if (recap) saveRecap(scope, owner, y, withoutItems(recap, gone));
  }
}

// 나눠 지우고 지운 재생을 정리한다: 기록기의 쓰지 못한 행, 저장된 리캡, 계산해 둔 리캡, 쓰이지 않게 된 재생 항목
async function remove(scope: RecapScope, owner: string, rows: Deleted[], drop: (ids: string[]) => number): Promise<number> {
  let deleted = 0;
  for (let at = 0; at < rows.length; at += STEP) {
    if (at) await tick();
    deleted += drop(rows.slice(at, at + STEP).map((r) => r.id));
  }
  forgetDeleted(new Set(rows.map((r) => r.id)), scope === "user" ? owner : null);
  scrubSaved(scope, owner, rows, scope === "guild" ? guildTimeZone(owner) : userTimeZone(owner));
  listening.historyDeleted();
  void purge();
  return deleted;
}

/**
 * 서버 기록에서 재생을 지운다. 서버 관리자(member, 권한 수준 오버라이드를 따른다)만, 보는 사람(viewer, 실제 권한)이 볼 수 있는 끝난 재생만 지운다.
 * 개인 기록은 그대로다(각자의 것이다)
 */
async function deleteGuildHistory({ guild, member, viewer }: { guild: Pick<Guild, "id" | "name" | "channels">; member: GuildMember; viewer: Viewer }, target: HistoryTarget, now = Date.now()): Promise<DeleteResult> {
  if (!isServerManager(member)) return { ok: false, code: "must-server-manager" };
  if (!guildState(guild.id).enabled) return { ok: true, deleted: 0 };
  try {
    const rows = "ids" in target ? listening.playsByIds(guild.id, target.ids).filter((r) => r.endedAt !== null && visible(guild, viewer, { ...r, guildId: guild.id })) : await guildMatches(guild, viewer, filterOf(target.query, guildTimeZone(guild.id), now));
    const deleted = await remove("guild", guild.id, rows, (ids) => listening.deletePlays(guild.id, ids));
    log.info(L.player.historyDeleted({ guild: guild.name, rows: deleted, tag: member.user.tag }));
    return { ok: true, deleted };
  } catch (error) {
    log.error(L.player.historyDeleteFailed({ guild: guild.name, error: messageOf(error) }));
    return { ok: false, code: "history-delete-failed" };
  }
}

/** 내 개인 기록에서 끝난 재생을 지운다 */
async function deleteMyHistory(userId: string, target: HistoryTarget, now = Date.now()): Promise<DeleteResult> {
  if (!userSettings.listeningOf(userId)) return { ok: true, deleted: 0 };
  try {
    const rows = "ids" in target ? listeningPersonal.personalByIds(userId, target.ids).map((r) => ({ id: r.playId, itemKey: r.itemKey, startedAt: r.startedAt })) : await myMatches(userId, filterOf(target.query, userTimeZone(userId), now), target.guildId ?? null);
    const deleted = await remove("user", userId, rows, (ids) => listeningPersonal.deletePersonalPlays(userId, ids));
    log.info(L.player.personalHistoryDeleted({ rows: deleted }));
    return { ok: true, deleted };
  } catch (error) {
    log.error(L.player.historyDeleteFailed({ guild: null, error: messageOf(error) }));
    return { ok: false, code: "history-delete-failed" };
  }
}

/** 찾기 요청에 맞아 지울 수 있는 재생 수(지우기 확인 창). 서버 기록은 보는 사람이 볼 수 있는 것만 */
async function countGuildHistory(guild: Pick<Guild, "id" | "channels">, viewer: Viewer, query: HistoryQuery, now = Date.now()): Promise<number> {
  if (!guildState(guild.id).enabled) return 0;
  return (await guildMatches(guild, viewer, filterOf(query, guildTimeZone(guild.id), now))).length;
}
async function countMyHistory(userId: string, query: HistoryQuery, guildId: string | null, now = Date.now()): Promise<number> {
  return (await myMatches(userId, filterOf(query, userTimeZone(userId), now), guildId)).length;
}

export { recentPlaysFor, myPlaysFor, myGuildsOf, deleteGuildHistory, deleteMyHistory, countGuildHistory, countMyHistory };
export type { HistoryQuery, HistoryTarget, DeleteResult };
