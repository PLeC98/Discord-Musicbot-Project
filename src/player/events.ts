// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 플레이어가 화면과 대시보드에 알리는 창구. 플레이어는 화면을 모르고 여기로 알린다.
// 듣는 쪽은 조립(src/app/main.ts)이 건다. 알림을 기다리면(await) 듣는 쪽이 끝날 때까지 기다린다.
//
//   refresh(player)             보이는 상태가 바뀌었다. 패널을 지금 상태로(같은 동기 흐름에서 여러 번 호출하면 한 번)
//   ended(player, reason, cause) 재생이 끝났다. 패널을 끝난 모양으로(reason: queue-end, failures, stop, leave, disconnected, joined).
//                               cause는 플레이어를 버린 원인(dispose의 end: kicked, alone-timeout, voice-lost 등). 없으면 reason(끝난 패널 모양)이 곧 원인
//   started(player)             패널 없이 재생이 시작됐다(자동재생 첫 곡, 세션 복원). 새 패널을 올린다
//   released(player, textChannelId)  플레이어를 버린다. 그 채널에 쥔 패널 도구를 놓는다
//   disposed(player, reason, end) 플레이어를 버렸다(reason: 로그에 남는 원인, end: 끝의 종류 PlayerEnd). 레지스트리가 뺀다(그 서버에 이 플레이어가 아직 있을 때만)
//   notice(player, code, detail)     텍스트 채널에 알릴 일. 문장은 화면이 코드로 만든다(ui/player-notices)
//   touched(guildId)            이 서버의 재생 상태가 바뀌었다. 대시보드가 다시 읽게 한다
//   leaving(player, leavesAt)   곡이 없을 때 음성에서 나갈 시각이 바뀌었다(혼자 남음, 복귀). 끝난 패널의 문구를 고친다
//
// 디스코드 감사 로그에 남길 사유(auditReason)도 여기서 받아 온다. 알림이 아니라 글을 받아 오는 것이라 조립이 writeAuditReason으로 하나만 건다.
// 문장은 화면이 그 서버의 언어로 만든다. 걸지 않았으면 사유 없이 남긴다

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player" });
import { messageOf } from "../rules/error-kind.ts";
import type { Player, PlayerEnd } from "./player.ts";
import { L } from "../infra/log/text.ts";

/** 패널을 새로 올릴 때 요청한 사람. 복원이면 아는 것이 id 뿐이다 */
type Requester = { id: string; username?: string };
/** 텍스트 채널에 알릴 일과 그 세부 */
type Notices = {
  "autoplay-unknown-genre": { genre: string };
  "autoplay-unavailable": Record<string, never>;
  "autoplay-genre-unusable": { genre: string; keys: string };
  "autoplay-gave-up": { genre: string };
  "skipped-after-error": { error: unknown; removed?: number };
  "skipped-more": { count: number };
  parked: { kind: "environment"; error: unknown } | { kind: "failures"; count: number; error?: undefined } | { kind: "dropped"; error?: unknown };
  "live-reconnecting": Record<string, never>;
  "live-lost": Record<string, never>;
  "saved-session-replaced": { count: number };
  "stage-requested": Record<string, never>;
  "stage-cannot-speak": Record<string, never>;
  restored: { title: string | null; atSec: number; paused: boolean };
};
type NoticeCode = keyof Notices;
/** 알림마다 넘기는 것 */
type EventArgs = {
  refresh: [player: Player];
  ended: [player: Player, reason: string, cause?: string];
  started: [player: Player];
  released: [player: Player, textChannelId: string];
  disposed: [player: Player, reason: string, end: PlayerEnd];
  notice: [player: Player, code: NoticeCode, detail: Notices[NoticeCode]];
  touched: [guildId: string];
  leaving: [player: Player, leavesAt: number | null];
};
type Listener<K extends keyof EventArgs> = (...args: EventArgs[K]) => unknown;

const listeners: { [K in keyof EventArgs]: Set<Listener<K>> } = { refresh: new Set(), ended: new Set(), started: new Set(), released: new Set(), disposed: new Set(), notice: new Set(), touched: new Set(), leaving: new Set() };

/** 듣는 쪽을 건다. 떼는 함수를 반환한다 */
function on<K extends keyof EventArgs>(name: K, fn: Listener<K>) {
  const set: Set<Listener<K>> = listeners[name];
  set.add(fn);
  return () => set.delete(fn);
}

// 듣는 쪽을 모두 호출하고 모두 끝날 때까지 기다린다. 듣는 쪽의 실패는 알린 쪽으로 올라간다
async function emit<K extends keyof EventArgs>(name: K, ...args: EventArgs[K]) {
  const set: Set<Listener<K>> = listeners[name];
  await Promise.all([...set].map((fn) => fn(...args)));
}

// 갱신은 호출할 때마다 패널 메시지를 고친다. 같은 동기 흐름에서 여러 곳이 호출하면(멈춤이 바뀜, 옮겨짐, 조작) 한 번으로 묶는다.
// 같은 흐름에서 호출한 쪽은 같은 promise를 받으므로 기다리는 쪽은 그대로 끝을 기다린다
const pendingRefresh = new Map<Player, Promise<void>>();
function refresh(player: Player): Promise<void> {
  const pending = pendingRefresh.get(player);
  if (pending) return pending;
  const next = Promise.resolve().then(() => {
    pendingRefresh.delete(player);
    return emit("refresh", player);
  });
  pendingRefresh.set(player, next);
  return next;
}
const ended = (player: Player, reason: string, cause?: string) => emit("ended", player, reason, cause);
const started = (player: Player) => emit("started", player);
const leaving = (player: Player, leavesAt: number | null) => emit("leaving", player, leavesAt);
const notice = <C extends NoticeCode>(player: Player, code: C, detail: Notices[C]) => emit("notice", player, code, detail);

function released(player: Player, textChannelId: string) {
  for (const fn of listeners.released) fn(player, textChannelId);
}

// 버리는 도중에 호출한다. 듣는 쪽의 실패가 정리를 끊지 않게 한다
function disposed(player: Player, reason: string, end: PlayerEnd) {
  for (const fn of listeners.disposed) {
    try {
      fn(player, reason, end);
    } catch (error) {
      log.warn(L.player.disposeListenerFailed({ error: messageOf(error) }));
    }
  }
}

// 대시보드 알림은 기다리지 않고, 실패해도 알린 쪽을 멈추지 않는다
function touched(guildId: string) {
  for (const fn of listeners.touched) {
    try {
      fn(guildId);
    } catch (error) {
      log.warn(L.player.dashboardNotifyFailed({ error: messageOf(error) }));
    }
  }
}

/** 감사 로그에 사유를 남기는 일(deafen: 서버 헤드셋 끄기) */
type AuditWhy = "deafen";
type AuditWriter = (guildId: string, why: AuditWhy) => string;
let auditWriter: AuditWriter | null = null;
/** 감사 로그 사유를 만드는 쪽을 건다(조립이 한 번). null이면 뗀다 */
const writeAuditReason = (fn: AuditWriter | null) => {
  auditWriter = fn;
};
/** 이 서버의 감사 로그에 남길 사유. 만드는 쪽이 없으면 undefined(사유 없이) */
const auditReason = (guildId: string, why: AuditWhy) => auditWriter?.(guildId, why);

function _reset() {
  for (const set of Object.values(listeners)) set.clear();
  pendingRefresh.clear();
  auditWriter = null;
}

export { on, refresh, ended, started, notice, leaving, released, disposed, touched, writeAuditReason, auditReason, _reset };
export type { Notices, NoticeCode, AuditWhy };
export type { EventArgs, Requester };
