<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- DB 스냅샷. 묶음에서 DB를 골라 예약하고 다시 시작해 교체한다(실행기 없이 실행했으면 다음에 시작할 때). 복원은 최근 로그인만 -->
  <!-- 루트 하나(받은 class가 카드 쪽에 붙게) -->
  <div>
    <BaseCard icon="history" :title="T.title" data-search="snapshots">
      <p class="mb-3 flex items-center gap-1 text-sm text-on-surface-variant">{{ T.desc }}<Icon name="info" :size="16" class="cursor-help" v-tooltip="T.descTip" /></p>
      <NoticeBox v-if="loadError" variant="note" tone="error" icon="cancel" class="mt-0!">{{ loadError }}</NoticeBox>
      <NoticeBox v-if="failedChecks" variant="note" tone="error" icon="error" class="mt-0! mb-3">{{ T.checkFailed(failedChecks) }}</NoticeBox>
      <NoticeBox v-if="view?.broken.length" variant="note" tone="notice" icon="info" class="mt-0! mb-3"
        ><span class="break-all">{{ T.brokenLeft(view.broken.join(", ")) }}</span></NoticeBox
      >
      <NoticeBox v-if="view?.staged" variant="note" tone="info" icon="history" class="mt-0! mb-3">
        <span class="flex-1 min-w-0 flex items-center gap-3 flex-wrap"
          ><span class="flex-1 min-w-0 break-all">{{ T.staged(namesOf(view.staged.dbs), view.staged.key) }}</span
          ><BaseButton variant="ghost" size="sm" class="-my-1.5" :disabled="busy" @click="unstage">{{ T.unstage }}</BaseButton></span
        >
      </NoticeBox>
      <SkeletonBlock v-if="skeletonShown" shape="lines" :count="3" />
      <p v-else-if="view && !view.rows.length" class="text-sm text-on-surface-variant">{{ T.empty }}</p>
      <ul v-else-if="view" class="flex flex-col">
        <li v-for="row in view.rows" :key="row.key" class="flex items-center gap-3 min-h-12 px-2">
          <span class="flex-1 min-w-0">
            <span class="block text-body font-medium">{{ formatDateTime(row.at) }}</span>
            <span class="block text-label text-on-surface-variant">{{ rowInfo(row) }}</span>
          </span>
          <BaseButton variant="ghost" size="sm" :disabled="busy" @click="void ask(row)"><Icon name="undo" :size="18" />{{ T.restore }}</BaseButton>
        </li>
      </ul>
    </BaseCard>

    <!-- ConfirmDialog와 같은 모양에 복원할 DB 고르기를 더한 창(초기화 카드의 확인 창과 같은 줄) -->
    <BaseDialog :open="asking !== null" width="md" role="alertdialog" :aria-labelledby="titleId" @close="close"
      ><template v-if="asking">
        <span class="size-12 rounded-full flex items-center justify-center mx-auto mb-4 bg-error-container text-on-error-container"><Icon name="history" :size="24" /></span>
        <h3 :id="titleId" class="text-xl font-round font-semibold text-center mb-4">{{ T.confirmTitle }}</h3>
        <p class="text-sm text-on-surface-variant text-center whitespace-pre-line mb-4">{{ T.confirmBody(formatDateTime(asking.at), canRestart) }}</p>
        <div class="flex flex-col gap-1 mb-4">
          <label v-for="db in SNAPSHOT_DBS" :key="db" class="flex items-center gap-3 min-h-12 px-2 rounded-(--r-row)" :class="asking.bytes[db] === undefined ? 'opacity-38' : 'cursor-pointer state-layer'">
            <BaseSwitch v-model="picked[db]" :label="T.dbs[db].label" :disabled="asking.bytes[db] === undefined" />
            <span class="flex-1 min-w-0">
              <span class="block text-body font-medium">{{ T.dbs[db].label }}</span>
              <span class="block text-label text-on-surface-variant">{{ T.dbs[db].desc }}</span>
            </span>
          </label>
        </div>
        <div class="flex gap-2 justify-end">
          <BaseButton variant="ghost" :disabled="busy" @click="close">{{ text.common.cancel }}</BaseButton>
          <BaseButton variant="danger" :disabled="busy || !chosen.length" @click="restore">{{ T.confirm }}</BaseButton>
        </div>
      </template>
    </BaseDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, useId } from "vue";
import axios from "axios";
import BaseCard from "./BaseCard.vue";
import BaseButton from "./BaseButton.vue";
import BaseDialog from "./BaseDialog.vue";
import BaseSwitch from "./BaseSwitch.vue";
import NoticeBox from "./NoticeBox.vue";
import SkeletonBlock from "./SkeletonBlock.vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import Icon from "./BaseIcon.vue";
import { formatDateTime } from "../utils/locale.ts";
import { formatBytes } from "../../../src/ui/format.ts";
import { problemText } from "../utils/problem.ts";
import { notifyDone, notifyProblem } from "../composables/toasts.ts";
import { askRestart } from "../composables/bot-restart.ts";
import { ensureRecentLogin } from "../composables/session.ts";
import { SNAPSHOT_DBS, type SnapshotDb, type SnapshotSet, type SnapshotsView } from "../../../src/rules/snapshots.ts";
import { text } from "../text/index.ts";
const T = text.snapshots;

/** canRestart: 실행기로 시작했는가(봇 상태의 env.launcher). 아니면 예약만 한다 */
const props = defineProps<{ canRestart: boolean }>();

const BASE = "/api/admin/snapshots";
const view = ref<SnapshotsView | null>(null);
const loadError = ref("");
const { shown: skeletonShown } = useDelayedBusy(() => !view.value && !loadError.value);
const busy = ref(false);
const asking = ref<SnapshotSet | null>(null);
const titleId = useId();
// 창을 열 때마다 설정만 고른 채로 시작한다(이후의 청취 기록을 잃는 복원은 운영자가 직접 고르게 한다)
const picked = reactive<Record<SnapshotDb, boolean>>({ settings: true, users: false, listening: false });
const chosen = computed(() => SNAPSHOT_DBS.filter((db) => picked[db] && asking.value?.bytes[db] !== undefined));

const namesOf = (dbs: readonly SnapshotDb[]) => dbs.map((db) => T.dbs[db].label).join(", ");
const failedChecks = computed(() => namesOf((view.value?.checks ?? []).filter((one) => !one.ok).map((one) => one.db)));

// 종류, 묶음 크기, 설정만 있는 옛 스냅샷이면 그 표시
function rowInfo(row: SnapshotSet) {
  const total = Object.values(row.bytes).reduce((sum, n) => sum + n, 0);
  const only = Object.keys(row.bytes).length === 1 && row.bytes.settings !== undefined;
  return [T.kinds[row.kind], formatBytes(total), ...(only ? [T.settingsOnly] : [])].join(" · ");
}

// 로그인한 지 오래됐으면 로그인 창을 먼저(그만두면 확인 창을 열지 않는다)
async function ask(row: SnapshotSet) {
  if (!(await ensureRecentLogin())) return;
  Object.assign(picked, { settings: row.bytes.settings !== undefined, users: false, listening: false });
  asking.value = row;
}

function close() {
  if (!busy.value) asking.value = null;
}

async function load() {
  try {
    view.value = (await axios.get<SnapshotsView>(BASE)).data;
    loadError.value = "";
  } catch (err) {
    loadError.value = problemText(err, T.loadFailed);
  }
}

async function restore() {
  if (!asking.value || !chosen.value.length) return;
  busy.value = true;
  try {
    view.value = (await axios.post<SnapshotsView>(`${BASE}/restore`, { key: asking.value.key, dbs: chosen.value })).data;
    asking.value = null;
    // 실행기가 있으면 다시 시작할지 묻는다(나중에를 선택하면 예약된 채로 남는다)
    if (props.canRestart) askRestart("snapshot");
    else notifyDone(T.stagedDone, T.stagedDoneBody);
  } catch (err) {
    notifyProblem(err, T.failed);
  } finally {
    busy.value = false;
  }
}

async function unstage() {
  busy.value = true;
  try {
    view.value = (await axios.delete<SnapshotsView>(`${BASE}/restore`)).data;
  } catch (err) {
    notifyProblem(err, T.failed);
  } finally {
    busy.value = false;
  }
}

onMounted(load);
</script>
