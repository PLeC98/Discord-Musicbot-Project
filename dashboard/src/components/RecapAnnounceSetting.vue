<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 설정 페이지의 새 리캡 알림 주기(계정 값). 대시보드의 배너와 점만 바꾸고, 서버 채널의 리캡 공지는 서버 설정을 따른다 -->
  <div class="flex flex-col gap-2">
    <div class="flex flex-wrap items-center gap-4">
      <span class="flex-1 min-w-48">
        <span class="block text-body font-medium">{{ T.label }}</span>
        <span class="block text-label text-on-surface-variant">{{ T.desc }}</span>
      </span>
      <div class="flex gap-0.5 w-full max-w-sm sm:w-auto" role="radiogroup" :aria-label="T.label">
        <button v-for="(one, i) in RECAP_CADENCES" :key="one" type="button" role="radio" :aria-checked="cadence === one" :class="segment(cadence === one, i, RECAP_CADENCES.length)" :disabled="busy || cadence === null" @click="save(one)">{{ T.cadence[one] }}</button>
      </div>
    </div>
    <p v-if="loadError" class="text-label text-error">{{ loadError }}</p>
    <span v-else-if="cadence" class="text-label text-on-surface-variant">{{ T.cadenceDesc[cadence] }}</span>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import axios from "axios";
import { notifyProblem } from "../composables/toasts.ts";
import { refreshRecapAnnounces } from "../composables/recap-announce.ts";
import { problemText } from "../utils/problem.ts";
import { segment } from "../utils/segment.ts";
import { RECAP_CADENCES, type RecapCadence } from "../../../src/rules/recap-announce.ts";
import type { RecapAnnounceBody } from "../../../src/dashboard/contract/guilds.ts";
import { text } from "../text/index.ts";
const T = text.settings.recapAnnounce;

const cadence = ref<RecapCadence | null>(null);
const busy = ref(false);
const loadError = ref("");

async function save(next: RecapCadence) {
  if (busy.value || next === cadence.value) return;
  const before = cadence.value;
  busy.value = true;
  cadence.value = next;
  try {
    cadence.value = (await axios.put<RecapAnnounceBody>("/api/me/listening/recap-announce", { cadence: next } satisfies RecapAnnounceBody)).data.cadence;
    refreshRecapAnnounces();
  } catch (error) {
    cadence.value = before;
    notifyProblem(error, T.failed);
  } finally {
    busy.value = false;
  }
}

onMounted(async () => {
  try {
    cadence.value = (await axios.get<RecapAnnounceBody>("/api/me/listening/recap-announce")).data.cadence;
  } catch (error) {
    loadError.value = problemText(error, T.loadFailed);
  }
});
</script>
