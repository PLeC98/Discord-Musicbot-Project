<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 로그인 기기 접속 지역 카드 안의 DB 버전, 업데이트 확인, 다운로드 진행. 누르면 바로 하는 일이라 저장 바와 상관없다 -->
  <div class="flex flex-col gap-2">
    <SkeletonBlock v-if="shown" shape="lines" :count="1" />
    <p v-else-if="state" class="text-sm text-on-surface-variant">{{ !state.enabled ? T.off : state.version ? T.version(state.version, mb(state.bytes)) : T.noVersion }}</p>
    <div v-if="state?.job === 'downloading'" class="flex flex-col gap-1">
      <LinearProgress :value="ratio" :label="T.downloading(mb(state.received) ?? 0, mb(state.total))" />
      <p class="text-xs text-on-surface-variant">{{ T.downloading(mb(state.received) ?? 0, mb(state.total)) }}</p>
    </div>
    <div v-else-if="state?.enabled" class="flex flex-wrap items-center gap-2">
      <BaseButton variant="secondary" :loading="checking" @click="check">{{ T.check }}</BaseButton>
      <BaseButton v-if="found?.latest && found.latest !== state.version" @click="update">{{ T.update(found.latest, mb(found.size)) }}</BaseButton>
      <span v-else-if="found" class="text-sm text-on-surface-variant">{{ found.latest ? T.latest : T.notFound }}</span>
    </div>
    <p v-if="state?.error && state.job === 'idle'" class="text-xs text-(--warn-ink)">{{ T.failed(ruleLine(state.error)) }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import axios from "axios";
import BaseButton from "./BaseButton.vue";
import LinearProgress from "./LinearProgress.vue";
import SkeletonBlock from "./SkeletonBlock.vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import { notifyDone, notifyProblem } from "../composables/toasts.ts";
import { saved } from "../composables/tunables.ts";
import type { GeoipCheck, GeoipStatus } from "../../../src/dashboard/contract/admin.ts";
import { text } from "../text/index.ts";
import { ruleLine } from "../utils/rule-line.ts";
const T = text.geoip;

const state = ref<GeoipStatus | null>(null);
const found = ref<GeoipCheck | null>(null);
const checking = ref(false);
let timer = 0;
// 읽기가 잇달아 실패하면 처음 한 번만 알린다
let failing = false;
/** 다운로드 중 읽기가 실패했을 때 다시 읽는 간격(ms) */
const RETRY_MS = 5000;

const mb = (bytes: number | null) => (bytes === null ? null : Math.round(bytes / 1e6));
const ratio = computed(() => (state.value?.total ? Math.min(1, (state.value.received ?? 0) / state.value.total) : 0));
// 처음 읽는 동안. 못 읽으면 알림만 남고 칸은 빈다
const firstRead = ref(true);
const { shown } = useDelayedBusy(() => firstRead.value && !state.value);

// 다운로드하는 동안은 1초마다 다시 읽는다. 끝나면 버전이 바뀌었는지 알린다
async function refresh() {
  const before = state.value;
  try {
    state.value = (await axios.get<GeoipStatus>("/api/admin/geoip")).data;
  } catch (e) {
    if (!failing) notifyProblem(e, T.loadFailed);
    failing = true;
    // 받는 중이었으면 진행 표시가 멈추지 않게 다시 읽는다
    clearTimeout(timer);
    if (before && before.job !== "idle") timer = window.setTimeout(() => void refresh(), RETRY_MS);
    return;
  }
  failing = false;
  const now = state.value;
  if (before && before.job !== "idle" && now.job === "idle" && now.version !== before.version && now.version) {
    notifyDone(T.updated, now.version);
    found.value = null;
  }
  clearTimeout(timer);
  if (now.job !== "idle") timer = window.setTimeout(() => void refresh(), 1000);
}

async function check() {
  checking.value = true;
  try {
    found.value = (await axios.post<GeoipCheck>("/api/admin/geoip/check")).data;
  } catch (e) {
    notifyProblem(e, T.checkFailed);
  } finally {
    checking.value = false;
  }
}

async function update() {
  try {
    state.value = (await axios.post<GeoipStatus>("/api/admin/geoip/update")).data;
    void refresh();
  } catch (e) {
    notifyProblem(e, T.updateFailed);
  }
}

onMounted(() => void refresh().finally(() => (firstRead.value = false)));
// 켜기, 자동 업데이트를 저장하면 다시 읽는다(켜면 서버가 곧바로 한 번 확인한다)
watch(
  () => [saved.value.GEOIP_ENABLED, saved.value.GEOIP_AUTO_UPDATE],
  () => void refresh(),
);
onUnmounted(() => clearTimeout(timer));
</script>
