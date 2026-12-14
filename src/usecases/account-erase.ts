// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 계정 삭제. 진입점(디스코드 /privacy, 대시보드)이 같은 길로 부른다. 지금의 "내 기록 삭제" 길을 그대로 탄다:
// 설정을 지우면 변경 알림이 기록기(열린 재생과 쓰지 못한 행에서 해당 사용자를 버린다)와 정리(설정이 없는 사람의 개인 기록, 리캡)를 부른다.
// 단계마다 작업 큐(store/account-erasures)에 적어 꺼졌다 켜져도 남은 단계부터 잇는다. 모든 시각 경계는 삭제 요청 시각 하나다.
// 사본(스냅샷)에서 지우기는 기다리지 않는다. 사본까지 끝나면 누구인지 알 수 없는 파기 기록을 남기고 큐에서 뺀다

import logger from "../infra/log/logger.ts";
import * as audit from "../infra/log/audit.ts";
import * as accountErasures from "../store/account-erasures.ts";
import * as userSettings from "../store/user-settings.ts";
import * as listeningPersonal from "../store/listening-personal.ts";
import * as listening from "../store/listening.ts";
import * as trackEdits from "../store/track-edits.ts";
import { savedYears } from "../store/listening-recaps.ts";
import { purge } from "./listening-settings.ts";
import { forgetExport } from "./account-export.ts";
import * as playerSessions from "../store/player-sessions.ts";
import * as snapshots from "../store/snapshots.ts";
import { messageOf } from "../rules/error-kind.ts";
import type { QueuedTrack } from "../player/track.ts";
import { L } from "../infra/log/text.ts";

const log = logger.child({ category: "user" });

/** 넣은 사람을 비울 곡을 든 플레이어(대기열, 지금 곡, 최근 곡) */
type TrackHolder = { queue: QueuedTrack[]; currentTrack: QueuedTrack | null; previousTracks: QueuedTrack[] };
/** 바깥에서 받는 것. players: 메모리의 플레이어, endSessions: 대시보드의 세션 끝내기(대시보드를 띄우기 전이면 null, 그 단계는 다음에) */
type AccountDeps = { players: () => Iterable<TrackHolder>; endSessions: (() => ((userId: string) => number) | null) | null };
/** 지운 개수. sessions 는 끝낸 로그인 세션 수 */
type ErasedCounts = { personalPlays: number; savedRecaps: number; queueRows: number; sessions: number };
type EraseAccountResult = { ok: true; at: number; counts: ErasedCounts } | { ok: false; code: "account-erase-failed" };
/** 삭제 전에 남은 데이터. settings: 설정 행이 있는지, pending: 해당 사용자의 삭제가 처리 중인지(스냅샷 사본 정리가 남았다) */
type AccountSummary = { settings: boolean; personalPlays: number; savedRecaps: number; queueRows: number; pending: boolean };

// 단계 이름(작업 큐에 적는다). 사본은 snapshots.onErased 가 마무리한다
const STEPS = ["count", "settings", "requester", "edits", "sessions"] as const;
type Step = (typeof STEPS)[number];

// 해당 사용자가 넣은 곡에서 넣은 사람 칸을 메모리에서 비운다(다음 저장이 되살리지 않게 저장된 대기열보다 먼저). 다시 읽어 온 곡은 requesterId 로 가져온다
function clearHeld(players: Iterable<TrackHolder>, userId: string) {
  for (const player of players) {
    for (const track of [player.currentTrack, ...player.queue, ...player.previousTracks]) {
      if (!track) continue;
      const held = track as QueuedTrack & { requesterId?: string | null };
      if (held.requestedBy?.id === userId) held.requestedBy = null;
      if (held.requesterId === userId) held.requesterId = null;
    }
  }
}

// 단계 하나. 끝냈으면 true(대시보드가 아직이면 세션 단계는 false)
async function runStep(step: Step, entry: accountErasures.PendingErasure, deps: AccountDeps): Promise<boolean> {
  const { userId } = entry;
  const dir = accountErasures.liveDir();
  if (step === "count") {
    const counts = { personalPlays: listeningPersonal.personalCount(userId), savedRecaps: savedYears("user", userId).length, queueRows: playerSessions.requestedBy(userId) };
    accountErasures.markDone(dir, userId, step, counts);
    return true;
  }
  if (step === "settings") {
    // 문서가 비면 행을 지운다. 변경 알림이 기록기와 정리를 부른다(store/user-settings, usecases/listening-settings)
    userSettings.removeUser(userId);
    userSettings.forgetWarnings(userId);
    // 설정이 없는 사람의 개인 기록과 리캡을 지금 지운다(변경 알림이 건 정리와 같은 것. 끝까지 기다려 결과에 담는 개수와 맞춘다)
    await purge();
    // /recap 과 대시보드 리캡의 캐시
    listening.historyDeleted();
  } else if (step === "requester") {
    clearHeld(deps.players(), userId);
    playerSessions.clearRequester(userId);
  } else if (step === "edits") {
    // 곡 정보를 고친 사람(운영자)이면 수정 내역의 id 를 표식 값으로 바꾼다
    trackEdits.forgetEditor(userId);
  } else {
    const end = deps.endSessions?.();
    if (!end) return false;
    accountErasures.markDone(dir, userId, step, { sessions: end(userId) });
    return true;
  }
  accountErasures.markDone(dir, userId, step);
  return true;
}

// 남은 단계를 돈다. 한 단계가 실패하면 거기서 멈추고 다음 확인에서 다시 한다. 모두 끝났으면 true
async function advance(entry: accountErasures.PendingErasure, deps: AccountDeps): Promise<boolean> {
  for (const step of STEPS) {
    if (entry.done.includes(step)) continue;
    try {
      if (!(await runStep(step, entry, deps))) return false;
    } catch (error) {
      log.warn(L.user.accountEraseStepFailed({ step, error: messageOf(error) }));
      return false;
    }
  }
  return true;
}

/**
 * 해당 사용자의 계정을 지운다(via: 진입점). 봇이 가진 데이터를 지우고 로그인 세션을 끝낸 뒤 사본 지우기를 차례 줄에 넣는다.
 * 작업 큐에 적지 못하면 아무것도 하지 않고 account-erase-failed. 뒤의 단계가 실패하면 기록을 남기고 다음 확인에서 잇는다(결과는 ok)
 */
async function eraseAccount(userId: string, via: accountErasures.PendingErasure["via"], deps: AccountDeps): Promise<EraseAccountResult> {
  let entry: accountErasures.PendingErasure;
  try {
    entry = accountErasures.enqueue(accountErasures.liveDir(), userId, via, Date.now());
  } catch (error) {
    log.error(L.user.accountEraseFailed({ error: messageOf(error) }));
    return { ok: false, code: "account-erase-failed" };
  }
  await advance(entry, deps);
  forgetExport(userId);
  snapshots.eraseSoon(0);
  const now = accountErasures.pending(accountErasures.liveDir()).find((one) => one.userId === userId) ?? entry;
  const counts: ErasedCounts = { personalPlays: now.counts.personalPlays ?? 0, savedRecaps: now.counts.savedRecaps ?? 0, queueRows: now.counts.queueRows ?? 0, sessions: now.counts.sessions ?? 0 };
  log.info(L.user.accountErased({ via, ...counts }));
  return { ok: true, at: entry.requestedAt, counts };
}

/** 해당 사용자가 지금 DB 에 남긴 데이터(운영자 대행 삭제의 미리 보기). 삭제의 count 단계와 같은 항목을 센다. 스냅샷 사본은 세지 않는다 */
function accountSummary(userId: string): AccountSummary {
  return {
    settings: userSettings.hasSettings(userId),
    personalPlays: listeningPersonal.personalCount(userId),
    savedRecaps: savedYears("user", userId).length,
    queueRows: playerSessions.requestedBy(userId),
    pending: accountErasures.isPending(accountErasures.liveDir(), userId),
  };
}

// 사본 지우기가 끝난 계정(그 회차에 담긴 것)을 마무리한다: 모든 단계를 끝냈으면 파기 기록을 남기고 큐에서 뺀다(기록을 먼저 남긴다)
function finishCopied(included: readonly string[]) {
  const dir = accountErasures.liveDir();
  for (const entry of accountErasures.pending(dir)) {
    if (!included.includes(entry.userId) || !STEPS.every((step) => entry.done.includes(step))) continue;
    audit.recordErasure({ via: entry.via, requestedAt: entry.requestedAt, counts: entry.counts, copies: "rewritten", brokenCopies: snapshots.brokenCopies(dir).length, result: "done" });
    accountErasures.finish(dir, entry.userId);
  }
}

/** 기동 때(차례 줄을 켠 뒤) 한 번: 남은 삭제를 잇고, 사본 지우기의 마무리를 등록하고, 한 시간마다 남은 단계와 묘비 만료를 본다. 끄는 함수를 반환한다 */
function startAccountErasures(deps: AccountDeps, everyMs = 60 * 60_000): () => void {
  const off = snapshots.onErased(finishCopied);
  const tick = async () => {
    try {
      const dir = accountErasures.liveDir();
      const left = accountErasures.pending(dir);
      for (const entry of left) await advance(entry, deps);
      if (left.length) snapshots.eraseSoon(0);
      accountErasures.expireTombstones(dir);
    } catch (error) {
      log.warn(L.user.accountEraseResumeFailed({ error: messageOf(error) }));
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), everyMs);
  timer.unref();
  return () => {
    clearInterval(timer);
    off();
  };
}

export { eraseAccount, accountSummary, startAccountErasures, finishCopied };
export type { AccountDeps, AccountSummary, ErasedCounts, EraseAccountResult, TrackHolder };
