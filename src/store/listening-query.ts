// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 청취 기록 통계와 청취 기록 표의 읽기를 조회 워커에 맡긴다. 워커는 조회할 때 띄우고, 한동안 요청이 없으면 끝낸다.
// 조회 하나가 제한 시간을 넘기면 워커를 끝낸다(읽기가 길게 이어지면 WAL 파일이 줄지 못한다)

import { Worker } from "node:worker_threads";
import logger from "../infra/log/logger.ts";
import { repeatingFailure } from "../infra/repeating-failure.ts";
import { codedError, messageOf } from "../rules/error-kind.ts";
import { listeningDb } from "./listening-db.ts";
import type { Stats } from "../rules/listening-stats.ts";
import type { Recap, Totals } from "../rules/listening-recap.ts";
import type { RecapExtras, ServerFacts } from "../rules/recap-extras.ts";
import type { RecapPeriod } from "../rules/local-clock.ts";
import type { GridQuery, GridRefusal } from "../rules/grid-query.ts";
import type { ListeningRow, ListeningTable } from "../rules/listening-grid.ts";
import type { ExportPlaysReply } from "./personal-export-rows.ts";
import { L } from "../infra/log/text.ts";

const log = logger.child({ category: "player", sub: "listening" });
const failure = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.player.statsWorkerLabel());

/** 조회 하나의 제한 시간(ms). 앞 조회를 기다린 시간은 넣지 않는다. 처음 조회는 워커를 띄우고 모듈을 불러오는 시간이 더해진다 */
const QUERY_TIMEOUT_MS = 15_000;
/** 마지막 조회 뒤 이 시간 동안 요청이 없으면 워커를 끝낸다 */
const IDLE_MS = 60_000;
/** 한 번에 기다릴 수 있는 조회 수. 넘으면 STATS_BUSY 예외로 거절한다 */
const MAX_WAITING = 8;
/** 끝내라고 한 워커가 이 시간 안에 끝나지 않으면 강제로 끝낸다 */
const CLOSE_GRACE_MS = 5_000;

/**
 * 조회 하나. from, to: 기간의 [시작, 끝)(UTC 밀리초, 전체면 from이 null, 지금까지면 to가 없다), timeZone: 날짜와 분포를 낼 시간대, deletedAt: 이보다 앞서 기록을 시작한 행은 집계하지 않는다.
 * 서버: visibleChannels는 보는 사람이 볼 수 있는 그 서버의 채널, existingChannels는 지금 있는 채널.
 * 사람: guildId가 있으면 그 서버에서 들은 것만
 */
type StatsQuery = { kind: "guild"; guildId: string; deletedAt: number | null; visibleChannels: string[]; existingChannels: string[]; from: number | null; to?: number | null; timeZone: string } | { kind: "user"; userId: string; deletedAt: number | null; guildId: string | null; from: number | null; to?: number | null; timeZone: string };
/** 워커에 보내는 것. file: listening.db의 경로 */
type StatsJob = { file: string; query: StatsQuery };
/** 워커의 답. guilds: 내 통계에서 해당 사용자가 들은 서버(서버별 필터) */
type StatsReply = { stats: Stats; guilds: string[] };
/**
 * 리캡 조회. 통계 조회에 더해 to: 기간의 끝(제외), period: 리캡 기간,
 * channels: 서버 리캡이 집계하는 채널(RecapChannels), previous: 이전 같은 기간(지난달, 지난 분기, 작년)의 [시작, 끝),
 * previousSaved: 지난 기간의 저장된 연간 리캡의 합계(작년 원본이 지워졌을 때 작년 비교에 쓴다),
 * keptSince: 보관 기간 정리가 그 앞을 지운 경계(이때부터의 기록은 온전하다, 없으면 남은 기록으로만 판정한다),
 * previousMonths: 작년에 저장된 연간 리캡의 달별 합계(진행 중인 올해의 작년 비교에서 원본이 지워진 달에 쓴다), withMonths: 연간 리캡에 달별 합계를 넣는다(저장할 때),
 * extras: 리캡 이야기 화면의 더한 집계도 낸다, servers: 서버 안의 나의 후보 서버(내 리캡만, 채널은 내가 볼 수 있는 것)
 */
/**
 * 서버 리캡이 집계하는 채널. viewer: 조회하는 사람이 볼 수 있는 채널(삭제된 채널은 기록 당시 @everyone이 볼 수 있었으면 집계한다), audience: visibleChannels만(채널에 올리는 리캡, 삭제된 채널은 집계하지 않는다),
 * public: 기록 당시 @everyone이 볼 수 있던 채널만(특정 조회자 없이 저장하는 연간 리캡). 내 리캡에는 쓰지 않는다
 */
type RecapChannels = "viewer" | "audience" | "public";
type RecapQuery = StatsQuery & { from: number; to: number; period: RecapPeriod; channels: RecapChannels; previous: [number, number] | null; previousSaved?: Totals | null; keptSince?: number | null; previousMonths?: Totals[] | null; withMonths?: boolean; extras?: boolean; servers?: RecapServer[] };
/** 서버 안의 나의 후보 서버 하나. deletedAt: 그 서버 기록의 마지막 삭제, visibleChannels, existingChannels: 서버 리캡과 같은 뜻 */
type RecapServer = { guildId: string; deletedAt: number | null; visibleChannels: string[]; existingChannels: string[] };
type RecapJob = { file: string; query: RecapQuery };
/** 워커가 낸 더한 집계. 서버 안의 나는 이름 대신 서버 id다(이름은 부른 쪽이 채운다) */
type WorkerExtras = Omit<RecapExtras, "server"> & { server: (Omit<ServerFacts, "name"> & { guildId: string }) | null };
/** 리캡 조회의 응답. extras: 더한 집계(묻지 않았거나 리캡이 열리지 않았으면 null), songKeys: 더한 집계가 가리키는 곡 줄마다 그 재생 항목 키(소리 구간 표) */
type RecapReply = { recap: Recap; extras: WorkerExtras | null; songKeys?: Record<string, string[]> };
/** 청취 기록 표의 읽기. locale: 문자열을 정렬할 로케일(봇 언어) */
type GridJob = { file: string; table: ListeningTable; query: GridQuery; locale: string };
/** 청취 기록 표의 답. total: 그 표의 전부, matched: 필터에 맞는 것. 필터 식이 틀렸거나 오래 걸리면 거절 */
type GridReply = { ok: true; rows: ListeningRow[]; matched: number; total: number } | GridRefusal;
/** 개인 데이터 받기에 넣을 개인 기록 */
type ExportJob = { file: string; userId: string };

// timer: 그 조회의 제한 시간(워커가 시작한 뒤부터, 시작 전이면 undefined), arm: 제한 시간을 건다
type Waiting = { resolve: (reply: never) => void; reject: (error: Error) => void; timer: NodeJS.Timeout | undefined; arm: () => NodeJS.Timeout };
let thread: Worker | null = null;
const waiting = new Map<number, Waiting>();
let lastId = 0;
let idle: NodeJS.Timeout | null = null;

function spawn() {
  const one = new Worker(new URL("./listening-query-worker.ts", import.meta.url));
  one.on("message", ({ id, reply, error, started }: { id: number; reply?: never; error?: string; started?: true }) => {
    const job = waiting.get(id);
    if (!job) return;
    if (started) {
      job.timer ??= job.arm();
      return;
    }
    waiting.delete(id);
    clearTimeout(job.timer);
    if (reply) {
      failure.ok();
      job.resolve(reply);
    } else {
      failure.fail(error ?? "");
      job.reject(codedError("STATS_FAILED", L.player.statsQueryFailed({ error: error ?? "" })));
    }
  });
  one.on("error", (error) => {
    failure.fail(messageOf(error));
    stop(one, error);
  });
  one.on("exit", (code) => stop(one, codedError("STATS_FAILED", L.player.statsWorkerExited({ code }))));
  one.unref();
  return one;
}

// 워커를 끝내고 기다리던 조회를 모두 실패로 반환한다
function stop(one: Worker, error: Error) {
  if (thread !== one) return;
  thread = null;
  clearIdle();
  for (const job of waiting.values()) {
    clearTimeout(job.timer);
    job.reject(error);
  }
  waiting.clear();
  void one.terminate();
}

function clearIdle() {
  if (idle) clearTimeout(idle);
  idle = null;
}

function closeWhenIdle(idleMs: number) {
  clearIdle();
  if (waiting.size || !thread) return;
  const one = thread;
  idle = setTimeout(() => {
    idle = null;
    if (thread !== one || waiting.size) return;
    thread = null;
    one.postMessage({ close: true });
    setTimeout(() => void one.terminate(), CLOSE_GRACE_MS).unref();
  }, idleMs);
  idle.unref();
}

type Limits = { timeoutMs?: number; idleMs?: number };

// message: 조회 번호를 뺀 메시지를 만드는 함수(file: 지금 연 listening.db의 경로)
function send<R>(message: (file: string) => Record<string, unknown>, { timeoutMs = QUERY_TIMEOUT_MS, idleMs = IDLE_MS }: Limits): Promise<R> {
  if (waiting.size >= MAX_WAITING) return Promise.reject(codedError("STATS_BUSY", L.player.statsBusy()));
  const file = listeningDb.get().name;
  clearIdle();
  const worker = (thread ??= spawn());
  const id = ++lastId;
  const done = new Promise<R>((resolve, reject) => {
    const arm = () =>
      setTimeout(() => {
        failure.fail(L.player.statsQueryTimedOut({ seconds: timeoutMs / 1000 }));
        stop(worker, codedError("STATS_FAILED", L.player.statsQueryTimedOut({ seconds: timeoutMs / 1000 })));
      }, timeoutMs);
    // 기다리는 조회가 없으면 바로 시작하니 즉시 건다(워커를 띄우는 시간까지 잰다). 아니면 워커가 시작을 알릴 때 건다
    waiting.set(id, { resolve: resolve as (reply: never) => void, reject, timer: waiting.size ? undefined : arm(), arm });
    worker.postMessage({ id, ...message(file) });
  });
  return done.finally(() => closeWhenIdle(idleMs));
}

/** 통계 하나를 워커에서 계산한다. 기다리는 조회가 많으면 STATS_BUSY, 제한 시간을 넘기거나 워커가 죽으면 STATS_FAILED 예외 */
function queryStats(query: StatsQuery, limits: Limits = {}): Promise<StatsReply> {
  return send<StatsReply>((file) => ({ job: { file, query } satisfies StatsJob }), limits);
}

/** 리캡 하나를 워커에서 계산한다. 예외는 queryStats와 같다 */
function queryRecap(query: RecapQuery, limits: Limits = {}): Promise<RecapReply> {
  return send<RecapReply>((file) => ({ recap: { file, query } satisfies RecapJob }), limits);
}

/** 청취 기록 표 하나의 구간을 워커에서 읽는다. 예외는 queryStats와 같다 */
function queryGrid(table: ListeningTable, query: GridQuery, locale: string, limits: Limits = {}): Promise<GridReply> {
  return send<GridReply>((file) => ({ grid: { file, table, query, locale } satisfies GridJob }), limits);
}

/** 해당 사용자의 개인 기록을 개인 데이터 받기에 넣을 문자열로 워커에서 만든다. 예외는 queryStats와 같다 */
function queryExportPlays(userId: string, limits: Limits = {}): Promise<ExportPlaysReply> {
  return send<ExportPlaysReply>((file) => ({ exportPlays: { file, userId } satisfies ExportJob }), limits);
}

/** 워커를 끝낸다(기다리던 조회는 실패). DB 파일을 닫기 전에 호출한다 */
async function closeStatsWorker() {
  const one = thread;
  if (!one) return;
  stop(one, codedError("STATS_FAILED", L.player.statsWorkerExited({ code: 0 })));
  await one.terminate();
}

/** 지금 워커가 떠 있는지(테스트용) */
const _running = () => thread !== null;

export { queryStats, queryRecap, queryGrid, queryExportPlays, closeStatsWorker, _running, MAX_WAITING };
export type { StatsQuery, StatsJob, StatsReply, RecapQuery, RecapServer, RecapJob, RecapReply, WorkerExtras, GridJob, GridReply, ExportJob };
