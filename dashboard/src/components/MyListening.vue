<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 설정 페이지의 내 청취 기록(디스코드 /privacy와 같은 값). 구글 활동 기록처럼 오른쪽의 상태 버튼이 메뉴를 열고, 삭제는 확인 창을 거친다 -->
  <div class="flex flex-col mb-4">
    <div class="-mx-3 px-3 py-2 min-h-14 flex items-center gap-4">
      <Icon name="headphones" :size="20" class="text-on-surface-variant" />
      <span class="flex-1 min-w-0">
        <span class="block text-body font-medium">{{ T.label }}</span>
        <span class="block text-label text-on-surface-variant">{{ T.desc }}</span>
      </span>
      <template v-if="state">
        <BaseButton v-if="state.kind === 'off'" variant="primary" size="sm" :disabled="busy" @click="turnOn">{{ T.turnOn }}</BaseButton>
        <MoreMenu v-else :items="menu" :label="T.menuLabel" :disabled="busy" :button-class="[PILL, state.kind === 'paused' ? 'bg-surface-container-highest text-on-surface' : 'bg-secondary-container text-on-secondary-container']"> <Icon :name="state.kind === 'paused' ? 'pause_circle' : 'check_circle'" :size="18" fill />{{ state.kind === "paused" ? T.paused : T.on }}<Icon name="expand_more" :size="18" /> </MoreMenu>
      </template>
      <span v-else-if="skeletonShown" class="bone h-8 w-20 rounded-full" role="progressbar" :aria-label="text.common.loading"></span>
    </div>
    <p v-if="loadError" class="text-label text-error py-2">{{ loadError }}</p>
    <p v-if="state?.kind === 'incognito'" class="flex flex-wrap items-center gap-x-2 text-label text-on-surface-variant">
      <Icon name="domino_mask" :size="16" />{{ text.shell.incognito.activeUntil(untilText(state.until)) }}
      <BaseButton variant="text" size="sm" :disabled="busy" @click="saveIncognito(null)">{{ text.shell.incognito.end }}</BaseButton>
    </p>
    <TimeZoneSelect v-if="mine" class="mt-3" :model-value="mine.timeZone" :default-zone="mine.defaultTimeZone" :disabled="busy" @update:model-value="saveZone" />
    <SkeletonBlock v-if="skeletonShown" shape="fields" :count="2" :columns="1" class="mt-3" />
    <RetentionSelect v-if="mine" class="mt-3" :model-value="mine.retention" :disabled="busy" @update:model-value="pickRetention" />
    <ConfirmDialog :model-value="shrinkTo !== null" icon="delete" :title="R.confirmTitle" :body="R.confirmBody(shrinkTo ?? 0)" :confirm-label="R.confirmOk" :busy="busy" @update:model-value="(open) => !open && (shrinkTo = null)" @confirm="saveRetention(shrinkTo)" />
    <ConfirmDialog v-model="agreeing" icon="person" tone="primary" :title="A.onTitle" :body="A.onConfirm" :confirm-label="A.onAgree" :busy="busy" @confirm="agree" />
    <ConfirmDialog v-model="asking" icon="delete" :title="T.confirmTitle" :body="T.confirmBody" :confirm-label="T.confirmDelete" :busy="busy" @confirm="remove" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import axios from "axios";
import Icon from "./BaseIcon.vue";
import BaseButton from "./BaseButton.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import MoreMenu from "./MoreMenu.vue";
import TimeZoneSelect from "./TimeZoneSelect.vue";
import RetentionSelect from "./RetentionSelect.vue";
import SkeletonBlock from "./SkeletonBlock.vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import { notifyProblem } from "../composables/toasts.ts";
import { useMyListening } from "../composables/my-listening.ts";
import { problemText } from "../utils/problem.ts";
import type { MyListening, RetentionBody, TimeZoneBody } from "../../../src/dashboard/contract/identity.ts";
import { shortens } from "../../../src/rules/listening.ts";
import { text } from "../text/index.ts";
const T = text.settings.listening;
const R = text.settings.retention;
// 만 14세 확인의 설명과 버튼(디스코드와 같은 문장). 읽을 때 꺼낸다(언어를 바꾸면 함수가 바뀐다)
const A = computed(() => text.bot.privacy.account());

// 상태 버튼(구글 활동 기록의 "사용" 버튼): 알약 모양, 아이콘 + 상태 + 펼침
const PILL = "state-layer inline-flex items-center gap-1.5 h-8 pl-3 pr-2 rounded-full text-label font-semibold cursor-pointer disabled:opacity-38";

const { mine, busy, loadMine, saveListening, saveIncognito, untilText } = useMyListening();
const state = computed(() => mine.value?.state ?? null);
const loadError = ref("");
const { shown: skeletonShown } = useDelayedBusy(() => !mine.value && !loadError.value);
const asking = ref(false);

// 상태 버튼의 메뉴. 켜짐(비공개 세션 포함)이면 사용 중지, 사용 중지면 다시 사용. 삭제는 확인 창으로
const menu = computed(() =>
  state.value?.kind === "paused"
    ? [
        { label: T.resume, sub: T.resumeSub, icon: "play_circle" as const, select: (): void => void turnOn() },
        { label: T.delete, sub: T.deleteSub, icon: "delete" as const, danger: true, select: (): void => void (asking.value = true) },
      ]
    : [
        { label: T.pause, sub: T.pauseSub, icon: "pause_circle" as const, select: (): void => void saveListening("pause") },
        { label: T.pauseAndDelete, sub: T.pauseAndDeleteSub, icon: "delete" as const, danger: true, select: (): void => void (asking.value = true) },
      ],
);

// 켜기(다시 사용 포함). 만 14세 이상을 확인한 적이 없으면 확인 창을 먼저 연다
const agreeing = ref(false);
function turnOn() {
  if (mine.value?.ageConfirmed) void saveListening("on");
  else agreeing.value = true;
}
async function agree() {
  if (await saveListening("on", true)) agreeing.value = false;
}

async function remove() {
  if (await saveListening("delete")) asking.value = false;
}

// 시간대, 보관 기간은 같은 상태를 바꾸는 다른 경로
async function put(url: string, body: TimeZoneBody | RetentionBody, failed: string) {
  if (busy.value) return;
  busy.value = true;
  try {
    mine.value = (await axios.put<MyListening>(url, body)).data;
  } catch (error) {
    notifyProblem(error, failed);
  } finally {
    busy.value = false;
  }
}

const saveZone = (timeZone: string | null) => put("/api/me/listening/time-zone", { timeZone } satisfies TimeZoneBody, text.settings.timeZone.failed);

// 줄이면 확인을 먼저 받는다
const shrinkTo = ref<number | null>(null);
function pickRetention(months: number | null) {
  if (months !== null && shortens(months, mine.value?.retention ?? null)) shrinkTo.value = months;
  else void saveRetention(months);
}

async function saveRetention(months: number | null) {
  await put("/api/me/listening/retention", { months } satisfies RetentionBody, text.settings.retention.failed);
  shrinkTo.value = null;
}

onMounted(async () => {
  try {
    await loadMine();
  } catch (error) {
    loadError.value = problemText(error, T.loadFailed);
  }
});
</script>
