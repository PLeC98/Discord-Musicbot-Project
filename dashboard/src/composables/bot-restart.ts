// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 봇 다시 시작. 대시보드에서 누르는 다시 시작은 모두 확인 창(BotRestartDialog)에서 묻는다.
// asking: 묻는 중, starting: 보내는 중(다시 로그인을 기다릴 수 있다), waiting: 다시 뜨기를 기다리는 중(새 프로세스가 응답하면 새로고침한다).
// bgutil 설치 후 다시 시작은 예약해 두고 창을 닫은 채 가볍게 확인하다가, 설치가 끝나 봇이 내려가면 waiting으로 간다

import { ref } from "vue";
import axios from "axios";
import { notify, notifyProblem } from "./toasts.ts";
import { COUNTS_ONLY, statusParams, type AdminStatus, type BgutilRestartReply, type RestartReply, type VendorReply } from "../../../src/dashboard/contract/admin.ts";
import type { BgutilCardStatus } from "../../../src/sources/bgutil/status-types.ts";
import type { Job } from "../../../src/infra/process-job.ts";
import { text } from "../text/index.ts";
import { ruleLine } from "../utils/rule-line.ts";
import { failureKind, statusOf } from "../utils/request.ts";
const T = text.restart;

// 다시 뜨기를 기다리는 상한과 확인 간격. 기동은 보통 몇 초, POToken 서버가 늦으면 30초 남짓
const WAIT_MS = 120_000;
const POLL_MS = 1500;
// 설치 후 다시 시작을 예약한 뒤 확인하는 상한과 간격(설치 스크립트의 시간 상한 30분보다 조금 길게)
const RESERVED_MS = 35 * 60_000;
const RESERVED_POLL_MS = 3000;

type Phase = "idle" | "asking" | "starting" | "waiting";
const phase = ref<Phase>("idle");
/** 물을 때 표시할 이유: save(저장한 값 중 다시 시작해야 적용되는 것), snapshot(스냅샷 복원을 예약함), bgutil(POToken 서버 사용을 켰는데 bgutil이 없다). 없으면 null */
type RestartReason = "save" | "snapshot" | "bgutil" | null;
const reason = ref<RestartReason>(null);
/** 이유가 bgutil일 때 그 상태(설치 중이면 설치 후 다시 시작을, 아니면 없는 프로그램이나 실패를 보여 준다) */
const bgutil = ref<BgutilCardStatus | null>(null);
/** 창을 열 때의 재생 중, 일시정지한 서버 수와 진행 중인 설치 작업(다시 시작하면 중단된다). 읽는 중이거나 읽지 못했으면 null */
type PlayerCounts = { playing: number; paused: number; installJob: Job | null };
const counts = ref<PlayerCounts | null>(null);

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
// 개수만 읽는다(목록 행은 받지 않는다)
const countsNow = async () => (await axios.get<AdminStatus>("/api/admin/status", { params: statusParams(COUNTS_ONLY), timeout: 3000 })).data;
const pidNow = async () => (await countsNow()).env.pid;

// 새 프로세스가 응답하면 true. 내려가 있는 동안의 실패는 기다린다
async function cameBack(before: number) {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    await sleep(POLL_MS);
    try {
      if ((await pidNow()) !== before) return true;
    } catch {
      // 아직 내려가 있다
    }
  }
  return false;
}

/** 확인 창을 연다. why: 창에 표시할 이유, status: 이유가 bgutil일 때 그 상태 */
function askRestart(why: RestartReason = null, status: BgutilCardStatus | null = null) {
  if (phase.value !== "idle") return;
  reason.value = why;
  bgutil.value = status;
  counts.value = null;
  phase.value = "asking";
  countsNow().then(
    (status) => void (counts.value = { playing: status.players.counts.playing, paused: status.players.counts.paused, installJob: status.env.installJob ?? null }),
    () => undefined,
  );
}

// 다른 프로세스가 응답할 때까지 기다려 새로고침한다(빌드를 바꾼 뒤면 새 봇이 새 화면을 준다). 응답이 오지 않으면 알리고 끝낸다
async function waitFor(before: number) {
  phase.value = "waiting";
  if (await cameBack(before)) {
    location.reload();
    return;
  }
  notify({ title: T.timeoutTitle, body: T.timeoutBody });
  phase.value = "idle";
}

/** 다시 시작한다(확인 창에서 고른 뒤). announce: 재생 중인 서버에 다시 시작한다고 알린다 */
async function restartNow(announce = false) {
  phase.value = "starting";
  try {
    const before = await pidNow();
    await axios.post<RestartReply>("/api/admin/restart", { announce });
    await waitFor(before);
  } catch (err) {
    notifyProblem(err, T.failed);
    phase.value = "idle";
  }
}

const vendorNow = async () => (await axios.get<VendorReply>("/api/admin/vendor", { timeout: 3000 })).data.status.bgutil;

// 예약한 뒤: 설치가 끝나 봇이 내려가면 다시 뜨기를 기다리고(waiting), 설치가 실패해 예약이 풀리면 알리고 끝낸다
async function followReserved(before: number) {
  const deadline = Date.now() + RESERVED_MS;
  while (Date.now() < deadline) {
    await sleep(RESERVED_POLL_MS);
    let now: BgutilCardStatus;
    try {
      now = await vendorNow();
    } catch (err) {
      // 응답이 오지 않는다: 봇이 내려갔다(설치가 끝나 다시 시작하는 중). 봇이 거절한 경우(요청 한도, 서버 오류)는 살아 있으므로 계속 확인한다
      if (failureKind(err) === null) {
        // 로그인이 풀렸거나 운영자 권한이 없어졌다. 더 확인할 수 없다
        if (statusOf(err) === 401 || statusOf(err) === 403) return;
        continue;
      }
      return void (await waitFor(before));
    }
    if (now.restartReserved) continue;
    if (now.job === null && now.failure) return notify({ title: T.bgutilFailedTitle, body: ruleLine(now.failure.reason) });
    // 예약이 풀렸는데 실패가 없다: 다시 시작이 시작됐거나 운영자가 취소했다. 취소면 봇이 그대로라 기다리지 않는다
    if (now.job === null) {
      try {
        if ((await pidNow()) === before) return;
      } catch {
        // 내려가는 중이다
      }
      return void (await waitFor(before));
    }
  }
}

/** 설치가 끝나면 다시 시작한다(확인 창에서 고른 뒤). 이미 설치됐으면 곧바로 다시 시작한다. announce: 재생 중인 서버에 다시 시작한다고 알린다 */
async function restartAfterInstall(announce = false) {
  phase.value = "starting";
  try {
    const before = await pidNow();
    const { data } = await axios.post<BgutilRestartReply>("/api/admin/vendor/bgutil/restart-after-install", { announce });
    if (data.restarting) return void (await waitFor(before));
    phase.value = "idle";
    notify({ title: T.bgutilReservedTitle, body: T.bgutilReservedBody, severity: "info" });
    void followReserved(before);
  } catch (err) {
    notifyProblem(err, T.failed);
    phase.value = "idle";
  }
}

/** 지금 봇 프로세스(봇이 자체적으로 다시 시작하는 일을 보내기 전에 받아 둔다) */
const currentPid = pidNow;

/** 봇이 자체적으로 다시 시작한다(봇 전체 초기화). 보내지 않고, before(보내기 전의 프로세스)와 다른 봇이 응답할 때까지 기다린다 */
const waitRestart = (before: number) => waitFor(before);

/** 확인 창을 닫는다. 기다리는 중에는 닫지 않는다 */
function cancelRestart() {
  if (phase.value === "asking") phase.value = "idle";
}

export { phase as restartPhase, reason as restartReason, counts as restartCounts, bgutil as restartBgutil, askRestart, restartNow, restartAfterInstall, currentPid, waitRestart, cancelRestart };
export type { RestartReason, PlayerCounts };
