// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 지금 쓸 수 있는 메모리(바이트). Linux, Windows는 os.freemem()이 이미 쓸 수 있는 양이다(MemAvailable, 사용 가능한 물리 메모리).
// macOS의 os.freemem()은 비어 있는 페이지만 세어 캐시로 쥔 페이지(inactive)가 빠져 실제보다 훨씬 작다.
// macOS는 vm_stat의 free + inactive로 잰다(purgeable은 다른 항목과 겹쳐 더하지 않는다)

import os from "node:os";
import { spawnSync } from "node:child_process";

/** 다시 재기 전에 이전 값을 그대로 쓰는 시간(ms) */
const CACHE_MS = 2_000;

/** vm_stat의 출력 → free + inactive 바이트. 모양이 다르면 null */
function parseVmStat(text: string): number | null {
  const page = /page size of (\d+) bytes/.exec(text)?.[1];
  const free = /^Pages free:\s+(\d+)\.?$/m.exec(text)?.[1];
  const inactive = /^Pages inactive:\s+(\d+)\.?$/m.exec(text)?.[1];
  if (!page || !free || !inactive) return null;
  return (Number(free) + Number(inactive)) * Number(page);
}

/** macOS에서 vm_stat을 실행해 잰다. 실패하면 null(호출부가 os.freemem으로 물러선다) */
function vmStatNow(): number | null {
  const ran = spawnSync("vm_stat", { encoding: "utf8", timeout: 2_000, windowsHide: true });
  return ran.status === 0 ? parseVmStat(ran.stdout) : null;
}

let cached: { at: number; bytes: number } | null = null;

/** 지금 쓸 수 있는 메모리(바이트). platform, measure, now는 테스트가 바꾼다 */
function availableMemory({ platform = process.platform, measure = vmStatNow, now = Date.now() }: { platform?: NodeJS.Platform; measure?: () => number | null; now?: number } = {}): number {
  if (platform !== "darwin") return os.freemem();
  if (cached && now - cached.at < CACHE_MS) return cached.bytes;
  const bytes = measure() ?? os.freemem();
  cached = { at: now, bytes };
  return bytes;
}

/** 테스트가 앞의 값을 비운다 */
function _resetCache() {
  cached = null;
}

export { availableMemory, parseVmStat, _resetCache };
