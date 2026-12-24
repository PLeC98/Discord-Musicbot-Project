// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 첫 설정을 저장한 뒤 봇이 켜지는 과정을 설정 화면에 알린다. 화면이 마지막 상태를 받아 가면 설정 서버를 닫는다

import { setTimeout as wait } from "node:timers/promises";
import type { Phase } from "../../dashboard/contract/setup.ts";
import type { Draft } from "./draft.ts";

/** 켜졌을 때와 켜지 못했을 때, 화면이 받아 가기를 기다리는 상한(ms). 켜지 못했으면 봇이 곧 끝나야 하므로 짧다 */
const DONE_MAX_MS = 2 * 60_000;
const FAILED_MAX_MS = 5000;
/** 화면이 받아 간 응답이 다 나간 뒤에 닫는다(ms) */
const FLUSH_MS = 1000;

/** why: 켜지 못한 까닭 한 줄. done과 failed는 화면이 마지막 상태를 받아 가고 설정 서버가 닫히면 끝나는 Promise를 반환한다 */
type SetupReport = { phase(phase: Phase): void; done(): Promise<void>; failed(why: string): Promise<void> };

/** 알릴 화면이 없다(첫 설정을 하지 않았거나 터미널에서 했다) */
const SILENT: SetupReport = { phase: () => undefined, done: () => Promise.resolve(), failed: () => Promise.resolve() };

/** close: 설정 서버를 닫는다 */
function reportTo(draft: Draft, close: () => Promise<void>): SetupReport {
  const closeAfter = async (maxMs: number) => {
    await Promise.race([draft.seen, wait(maxMs, undefined, { ref: false })]);
    await wait(FLUSH_MS, undefined, { ref: false });
    await close();
  };
  let closing: Promise<void> | null = null;
  return {
    phase: (phase) => draft.report.phase(phase),
    done() {
      draft.report.done();
      return (closing ??= closeAfter(DONE_MAX_MS));
    },
    failed(why) {
      draft.report.failed(why);
      return (closing ??= closeAfter(FAILED_MAX_MS));
    },
  };
}

export { SILENT, reportTo };
export type { SetupReport };
