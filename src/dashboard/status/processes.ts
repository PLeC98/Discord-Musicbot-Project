// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 봇 상태 탭의 자식 프로세스(ffmpeg, yt-dlp, 헬퍼): 어느 서버의 무슨 일인지와 메모리. 정렬하고 쿼리의 구간만 행으로 낸다.
// 메모리는 프로그램을 실행해 읽으므로 15초 구간마다 한 번 재 둔다

import type { Client } from "discord.js";
import * as procRegistry from "../../infra/process-registry.ts";
import { ytdlpLoad } from "../../sources/ytdlp-spawn.ts";
import { reuseLoad } from "../../sources/youtube/recent-info.ts";
import { processMemory } from "../../infra/process-memory.ts";
import { onWindow } from "../../infra/vitals.ts";
import { STRAY_SHOWN, type AdminStatus, type ProcessRow, type StatusQuery } from "../contract/admin.ts";
import { cut } from "../list-window.ts";
import { oldestFirst, sortProcesses } from "./process-order.ts";
import { botCompare } from "../../ui/language.ts";

let memory = new Map<number, number>();
let measuring = false;

async function measure() {
  if (measuring) return;
  measuring = true;
  try {
    // 못 읽었으면 stale 값을 그대로 쓴다(그사이 끝난 pid의 값은 목록에 나오지 않는다)
    memory = (await processMemory(procRegistry.list().map((p) => p.pid))) ?? memory;
  } finally {
    measuring = false;
  }
}

/** 구간마다 메모리를 잰다. 끊는 함수를 돌려준다 */
function watchProcesses() {
  return onWindow(() => void measure());
}

// 재생, 다음 곡 작업인데 그 서버에 플레이어가 없으면 잔류로 의심한다
const STRAY_JOBS = new Set(["play", "prefetch"]);

/** 정렬한 구간의 행. byLabel은 프로그램마다의 수, memMb는 잰 메모리의 합, stray는 잔류 의심 프로세스의 앞(오래된 것부터), ytdlp는 yt-dlp 줄과 추출 수 */
function processSummary(client: Client, players: { has(guildId: string): boolean }, query: Pick<StatusQuery, "procs" | "sort" | "desc">): AdminStatus["processes"] {
  const all: ProcessRow[] = procRegistry.list().map((p) => ({
    pid: p.pid,
    label: p.program,
    ageMs: p.ageMs,
    memMb: memory.get(p.pid) ?? null,
    guildId: p.guildId,
    guildName: (p.guildId && client.guilds.cache.get(p.guildId)?.name) || null,
    job: p.job,
    stray: Boolean(p.guildId && p.job && STRAY_JOBS.has(p.job) && !players.has(p.guildId)),
  }));
  const byLabel = new Map<string, number>();
  for (const p of all) byLabel.set(p.label, (byLabel.get(p.label) ?? 0) + 1);
  const stray = all.filter((p) => p.stray).sort(oldestFirst);
  const { from, rows } = cut(sortProcesses(all, query.sort, query.desc, botCompare), query.procs);
  return {
    total: all.length,
    byLabel: [...byLabel].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    memMb: all.reduce((n, p) => n + (p.memMb ?? 0), 0),
    stray: stray.slice(0, STRAY_SHOWN),
    strayMore: Math.max(0, stray.length - STRAY_SHOWN),
    from,
    rows,
    ytdlp: { ...ytdlpLoad(), ...reuseLoad() },
  };
}

/** 테스트: 잰 값을 바로 채운다 */
const _measure = measure;

export { watchProcesses, processSummary, _measure };
