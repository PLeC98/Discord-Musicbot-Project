// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버 기록과 개인 기록의 켜기, 끄기, 삭제와 청취 기록의 정리. 설정을 먼저 바꾸고(이때부터 쓰기와 조회가 막힌다) 행은 나눠서 삭제한다.
// 봇이 나간 서버는 LEFT_KEEP_MS가 지나면 같은 방식으로 삭제하고(그 안에 돌아오면 그대로 둔다), 봇이 꺼진 동안 나간 서버는 기동할 때 찾는다

import * as accountErasures from "../store/account-erasures.ts";
import type { Guild, GuildMember } from "discord.js";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player", sub: "listening" });
import * as listeningGuilds from "../store/listening-guilds.ts";
import * as snapshots from "../store/snapshots.ts";
import * as listeningPersonal from "../store/listening-personal.ts";
import { expireOld } from "./listening-retention.ts";
import { expireOffers } from "./listening-offer.ts";
import * as userSettings from "../store/user-settings.ts";
import type { UserListening } from "../store/user-settings.ts";
import { isIncognitoMinutes, recordsNow, type PersonalState } from "../rules/listening.ts";
import { messageOf } from "../rules/error-kind.ts";
import type { Code } from "../rules/problems.ts";
import { isServerManager } from "./permissions.ts";
import { L } from "../infra/log/text.ts";

/** 봇이 나간 서버의 기록을 남겨 두는 기간 */
const LEFT_KEEP_MS = 30 * 24 * 3_600_000;
/** 나간 서버를 확인하는 주기 */
const UPKEEP_MS = 3_600_000;

type ListeningRefusal = Extract<Code, "must-server-manager" | "settings-save-failed">;
/** on: 바꾼 뒤의 상태, already: 이미 그 상태였다 */
type ListeningResult = { ok: true; on: boolean; already: boolean } | { ok: false; code: ListeningRefusal };
type Recorders = { get(guildId: string): { recorder: { discard(): void; restart(): void } } | null | undefined };

const listeningOn = (guildId: string) => listeningGuilds.guildState(guildId).enabled;

/** 멤버가 서버 기록을 바꿀 수 없는 이유. 바꿀 수 있으면 null */
const listeningRefusal = (member: GuildMember): ListeningRefusal | null => (isServerManager(member) ? null : "must-server-manager");

function setListening({ guild, member, players }: { guild: Pick<Guild, "id" | "name">; member: GuildMember; players: Recorders }, on: boolean): ListeningResult {
  const denied = listeningRefusal(member);
  if (denied) return { ok: false, code: denied };
  let changed: boolean;
  try {
    changed = listeningGuilds.setEnabled(guild.id, on);
  } catch (error) {
    log.error(L.player.listeningSaveFailed({ name: guild.name, id: guild.id, error: messageOf(error) }));
    return { ok: false, code: "settings-save-failed" };
  }
  if (!changed) return { ok: true, on, already: true };
  const recorder = players.get(guild.id)?.recorder;
  if (on) recorder?.restart();
  else {
    recorder?.discard();
    void purge();
  }
  log.info(L.player.listeningChanged({ on, guild: guild.name, by: member.id }));
  return { ok: true, on, already: false };
}

/** 개인 기록에 할 일. on: 켜기, pause: 사용 중지(지난 기록은 둔다), delete: 사용 중지하고 지금까지의 개인 기록을 모두 삭제 */
type PersonalAction = "on" | "pause" | "delete";
/** setting: 바꾼 뒤의 설정(켜거나 끈 적이 없으면 null), already: 이미 그 상태였다 */
type PersonalResult = { ok: true; setting: UserListening | null; already: boolean } | { ok: false; code: Extract<Code, "settings-save-failed" | "age-confirm-required"> };

// 할 일을 적용한 설정. 삭제 시각은 삭제할 때만 바꾼다
function nextPersonal(now: UserListening | null, action: PersonalAction, at: number, erasedAt: number | null = null): UserListening | null {
  const deletedAt = now?.deletedAt ?? null;
  // 계정을 지운 뒤 다시 켜면 삭제 전에 시작한 기록(기록기에 남은 것 포함)을 들이지 않는다
  if (action === "on") return { on: true, deletedAt: erasedAt !== null && (deletedAt === null || deletedAt < erasedAt) ? erasedAt : deletedAt };
  // 켜거나 끈 적이 없으면 지울 것도 없다. 설정을 만들지 않는다(사용자 id를 남기지 않게)
  if (!now) return null;
  if (action === "pause") return { on: false, deletedAt };
  return { on: false, deletedAt: at };
}

/**
 * 해당 사용자의 개인 청취 기록 설정을 바꾼다. 행 삭제는 설정이 바뀐 뒤 watchPersonal이 건 정리가 한다.
 * agreed: 켜는 진입점에서 만 14세 이상 확인을 받았다(그 시각을 남긴다). 확인한 적이 없는데 agreed 없이 켜려 하면 age-confirm-required
 */
function setPersonalListening(userId: string, action: PersonalAction, at = Date.now(), { agreed = false }: { agreed?: boolean } = {}): PersonalResult {
  if (action === "on" && !agreed && userSettings.agreedAtOf(userId) === null) return { ok: false, code: "age-confirm-required" };
  let before: UserListening | null;
  let next: UserListening | null;
  let changed: boolean;
  try {
    before = userSettings.listeningOf(userId);
    next = nextPersonal(before, action, at, action === "on" ? accountErasures.erasedAtNow(userId) : null);
    // 켜면 안내 기록은 쓸 일이 없어 지운다
    const extra = action === "on" ? { listeningOffer: null, ...(agreed ? { listeningAgreedAt: at } : {}) } : {};
    changed = next !== null && userSettings.update(userId, { listening: next, ...extra }).includes("listening");
  } catch (error) {
    log.error(L.player.personalListeningSaveFailed({ userId, error: messageOf(error) }));
    return { ok: false, code: "settings-save-failed" };
  }
  return { ok: true, setting: changed ? next : before, already: !changed };
}

/** 해당 사용자의 개인 기록 상태. 사용 중지라도 남은 기록이 없으면(삭제했다) 꺼짐이다 */
function personalState(userId: string, at = Date.now()): PersonalState {
  const setting = userSettings.listeningOf(userId);
  if (setting?.on) return recordsNow(setting, at) ? { kind: "on" } : { kind: "incognito", until: setting.incognitoUntil ?? at };
  return setting && listeningPersonal.recentPersonal(userId, { limit: 1 }).length > 0 ? { kind: "paused" } : { kind: "off" };
}

type IncognitoResult = { ok: true; state: PersonalState } | { ok: false; code: Extract<Code, "personal-listening-off" | "incognito-time-invalid" | "settings-save-failed"> };

/**
 * 비공개 세션을 켜거나(minutes분 동안, 1분 ~ 24시간, 이미 켜져 있으면 지금부터 다시 센다) 끈다(null). 개인 기록이 켜져 있을 때만 켠다.
 * 열린 재생의 정리(지금 곡부터 남기지 않는다)는 설정이 바뀌었다는 알림을 받은 기록기가 한다
 */
function setIncognito(userId: string, minutes: number | null, at = Date.now()): IncognitoResult {
  if (minutes !== null && !isIncognitoMinutes(minutes)) return { ok: false, code: "incognito-time-invalid" };
  try {
    const now = userSettings.listeningOf(userId);
    if (minutes === null) {
      if (now?.incognitoUntil !== undefined) userSettings.setListening(userId, { on: now.on, deletedAt: now.deletedAt });
    } else {
      if (!now?.on) return { ok: false, code: "personal-listening-off" };
      userSettings.setListening(userId, { on: true, deletedAt: now.deletedAt, incognitoUntil: at + minutes * 60_000 });
    }
  } catch (error) {
    log.error(L.player.personalListeningSaveFailed({ userId, error: messageOf(error) }));
    return { ok: false, code: "settings-save-failed" };
  }
  armIncognito(at);
  return { ok: true, state: personalState(userId, at) };
}

// 가장 먼저 끝나는 비공개 세션에 맞춘 타이머. 끝난 것은 설정에서 지워 기록기가 그때부터 다시 쌓게 한다(봇이 꺼진 동안 끝난 것은 기동 때)
let incognitoTimer: NodeJS.Timeout | null = null;
function armIncognito(at = Date.now()) {
  if (incognitoTimer) clearTimeout(incognitoTimer);
  incognitoTimer = null;
  let next = Infinity;
  try {
    for (const [userId, setting] of userSettings.listeningUsers()) {
      if (setting.incognitoUntil === undefined) continue;
      if (setting.incognitoUntil > at) next = Math.min(next, setting.incognitoUntil);
      else userSettings.setListening(userId, { on: setting.on, deletedAt: setting.deletedAt });
    }
  } catch (error) {
    log.warn(L.player.incognitoEndFailed({ error: messageOf(error) }));
  }
  if (next === Infinity) return;
  // 설정이 바뀌어 끝날 때가 당겨져도 그 호출이 다시 맞춘다. 끝나는 때를 조금 넘겨 깨어나 아직 남았다고 보지 않게 한다
  incognitoTimer = setTimeout(() => armIncognito(), next - at + 50);
  incognitoTimer.unref();
}

/** 기동: 개인 청취 기록 설정이 바뀌면 어긋난 개인 기록을 정리하고, 비공개 세션이 끝날 때를 맞춘다 */
function watchPersonal() {
  armIncognito();
  return userSettings.onChanged((_userId, fields) => {
    if (fields.includes("listening")) void purge();
  });
}

// 삭제할 행이 남아 있는 동안 나눠서 삭제한다. 한 번에 하나만 돌고, 도는 중에 호출하면 그 작업이 한 번 더 돈다.
// 첫 단계도 다음 틱에 시작하고 끝낼 때는 같은 틱에서 비워, 지울 것이 없어 바로 끝난 작업에 붙은 요청을 버리지 않는다
let purging: Promise<void> | null = null;
let again = false;
function purge(): Promise<void> {
  again = true;
  if (purging) return purging;
  purging = (async () => {
    await new Promise((done) => setImmediate(done));
    let total = 0;
    try {
      while (again) {
        again = false;
        // 개인 기록을 먼저, 그다음 서버 기록과 쓰이지 않는 항목을 지운다. 설정은 정리 한 번에 users.db를 한 번만 읽는다
        const people = userSettings.listeningUsers();
        const pass = { after: "" };
        for (let step = listeningPersonal.purgePersonalStep(people, pass); ; step = listeningPersonal.purgePersonalStep(people, pass)) {
          total += step.removed;
          if (step.done) break;
          await new Promise((done) => setImmediate(done));
        }
        for (let step = listeningGuilds.purgeStep(); !step.done; step = listeningGuilds.purgeStep()) {
          total += step.removed;
          await new Promise((done) => setImmediate(done));
        }
      }
    } catch (error) {
      log.warn(L.player.listeningPurgeFailed({ error: messageOf(error) }));
    } finally {
      purging = null;
      again = false;
    }
    if (total) log.info(L.player.listeningPurged({ rows: total }));
    // 지금 DB에서 지운 것을 스냅샷 사본에서도 지운다
    snapshots.eraseSoon();
  })();
  return purging;
}

/** 모든 서버의 청취 기록을 삭제한다(운영자의 초기화). 켜짐 설정은 그대로이고, 재생 중인 곡은 지금 위치부터 새로 기록한다. 지운 재생 수를 반환한다 */
function resetAll(players: { values(): Iterable<{ recorder: { discard(): void; restart(): void } }> }): number {
  const plays = listeningGuilds.playCount();
  listeningGuilds.markAllDeleted();
  for (const player of players.values()) {
    player.recorder.discard();
    player.recorder.restart();
  }
  void purge();
  return plays;
}

/** 봇이 서버에서 나갔다(돌아오면 joined). 적지 못해도 다음 정리(upkeep)가 기록과 서버 목록을 대조해 다시 적는다 */
function left(guildId: string, at = Date.now()) {
  try {
    listeningGuilds.setLeftAt(guildId, at);
  } catch (error) {
    log.warn(L.player.listeningPurgeFailed({ error: messageOf(error) }));
  }
}
function joined(guildId: string) {
  try {
    listeningGuilds.setLeftAt(guildId, null);
  } catch (error) {
    log.warn(L.player.listeningPurgeFailed({ error: messageOf(error) }));
  }
}

/**
 * 나간 서버를 정리한다. 기록이 있는데 봇이 없는 서버는 나간 때를 적고(봇이 꺼진 동안 나갔다), 나간 지 LEFT_KEEP_MS가 지난 서버는 봇이 정말 없는지 다시 보고 기록을 삭제한다.
 * isMember: 봇이 지금 그 서버에 있나(디스코드 캐시)
 */
function upkeep(isMember: (guildId: string) => boolean, at = Date.now()) {
  try {
    for (const guildId of listeningGuilds.recordedGuilds()) {
      if (isMember(guildId)) joined(guildId);
      else left(guildId, at);
    }
    let removed = 0;
    for (const state of listeningGuilds.leftBefore(at - LEFT_KEEP_MS)) {
      if (isMember(state.guildId)) {
        joined(state.guildId);
        continue;
      }
      listeningGuilds.markDeleted(state.guildId, at);
      listeningGuilds.setLeftAt(state.guildId, null);
      removed++;
    }
    if (removed) log.info(L.player.listeningLeftGuildsRemoved({ count: removed }));
  } catch (error) {
    log.warn(L.player.listeningPurgeFailed({ error: messageOf(error) }));
  }
  void purge();
  // 보관 기간이 지난 원본을 지운다
  void expireOld(at);
  expireOffers(at);
}

let upkeepTimer: NodeJS.Timeout | null = null;
/** 기동: 한 번 정리하고 한 시간마다 다시 한다 */
function startUpkeep(isMember: (guildId: string) => boolean) {
  upkeep(isMember);
  if (upkeepTimer) return;
  upkeepTimer = setInterval(() => upkeep(isMember), UPKEEP_MS);
  upkeepTimer.unref();
}

export { listeningOn, listeningRefusal, setListening, setPersonalListening, setIncognito, personalState, watchPersonal, resetAll, purge, left, joined, upkeep, startUpkeep, LEFT_KEEP_MS };
export type { ListeningResult, ListeningRefusal, PersonalAction, PersonalResult };
