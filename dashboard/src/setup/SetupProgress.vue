<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 저장한 뒤 봇이 켜지는 과정. 끝나면 대시보드로 간다(다른 기기에서 열었으면 앞으로 쓸 주소를 보인다) -->
  <ol class="flex flex-col gap-1">
    <li v-for="row in rows" :key="row.id" class="flex items-center gap-3 min-h-10" :class="row.state === 'wait' && 'text-on-surface-variant'">
      <span class="size-6 shrink-0 flex items-center justify-center">
        <LoadingIndicator v-if="row.state === 'now'" :size="24" :label="T.progress.phases[row.id]" />
        <Icon v-else :name="row.state === 'done' ? 'check_circle' : row.state === 'failed' ? 'cancel' : 'radio_button_unchecked'" :size="24" :fill="row.state !== 'wait'" :class="{ 'text-(--ok-ink)': row.state === 'done', 'text-error': row.state === 'failed', 'text-outline': row.state === 'wait' }" />
      </span>
      <span class="min-w-0 flex-1 text-sm" :class="row.state === 'now' && 'font-medium'">{{ T.progress.phases[row.id] }}</span>
    </li>
  </ol>
  <LinearProgress v-if="!progress.done && progress.failed === null" :value="null" :label="T.progress.phases[progress.phase]" />

  <template v-if="progress.failed !== null">
    <NoticeBox variant="note" tone="error" icon="error" class="mt-0!">{{ progress.phase === "save" ? T.progress.saveFailed : T.progress.failed }}</NoticeBox>
    <pre v-if="progress.failed" :class="CODE_BOX">{{ progress.failed }}</pre>
  </template>
  <template v-else-if="progress.done && !leaves">
    <p class="text-sm">{{ view.starts ? T.progress.remoteDone : T.progress.savedOnly }}</p>
    <p class="font-mono text-title select-all break-all">{{ view.address?.url }}</p>
    <BaseButton v-if="view.starts && view.address && view.address.kind !== 'local'" class="self-start" :href="target">{{ T.progress.openNow }}</BaseButton>
  </template>
  <div v-else-if="progress.done" class="mt-auto flex items-center gap-3 pt-6">
    <p class="flex-1 text-sm text-on-surface-variant">{{ T.progress.opening }}</p>
    <BaseButton :href="target">{{ T.progress.openNow }}</BaseButton>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, watch } from "vue";
import BaseButton from "../components/BaseButton.vue";
import Icon from "../components/BaseIcon.vue";
import LinearProgress from "../components/LinearProgress.vue";
import LoadingIndicator from "../components/LoadingIndicator.vue";
import NoticeBox from "../components/NoticeBox.vue";
import { CODE_BOX } from "../utils/field.ts";
import { PHASES, type Progress, type SetupView } from "../../../src/dashboard/contract/setup.ts";
import { T } from "./text.ts";

/** target: 켜진 뒤에 갈 주소 */
const props = defineProps<{ view: SetupView; progress: Progress; target: string }>();
/** 켜졌다는 글을 보이고 옮겨 가기까지(ms) */
const LEAVE_MS = 1500;

/** 봇이 켜졌고 이 기기에서 열리는 주소라 화면이 저절로 옮겨 간다 */
const leaves = computed(() => props.view.starts && !props.view.remote);
const rows = computed(() => {
  const now = PHASES.indexOf(props.progress.phase);
  const stateOf = (i: number) => (props.progress.done || i < now ? "done" : i > now ? "wait" : props.progress.failed !== null ? "failed" : "now");
  return PHASES.filter((id) => props.view.starts || id === "save").map((id, i) => ({ id, state: stateOf(i) }));
});

let timer = 0;
watch(
  () => props.progress.done,
  (done) => {
    if (done && leaves.value) timer = window.setTimeout(() => location.assign(props.target), LEAVE_MS);
  },
  { immediate: true },
);
onUnmounted(() => clearTimeout(timer));
</script>
