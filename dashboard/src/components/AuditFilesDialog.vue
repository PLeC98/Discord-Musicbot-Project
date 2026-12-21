<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 운영자 감사 기록 목록(로그 파일 보기 헤더의 "감사 기록"). 날짜 파일과 파기 기록 파일을 내려받기만 한다(화면에서 고치지 않는다). 열 때마다 목록을 다시 받는다 -->
  <BaseDialog :open="open" width="md" :aria-labelledby="titleId" @close="emit('close')">
    <h3 :id="titleId" class="text-xl font-round font-semibold mb-2">{{ T.title }}</h3>
    <p class="text-sm text-on-surface-variant mb-4">{{ T.desc }}</p>
    <!-- 읽는 동안: 파일 줄의 뼈대 -->
    <div v-if="loading || skeletonShown" class="flex flex-col min-h-36 -mx-2" role="progressbar" :aria-label="text.common.loading">
      <template v-if="skeletonShown">
        <div v-for="i in 3" :key="i" class="flex items-center gap-3 min-h-12 px-2">
          <span class="flex-1 flex flex-col gap-1.5"><span class="bone h-3.5 w-48 rounded-full" :style="{ '--i': i - 1 }"></span><span class="bone h-3 w-32 rounded-full" :style="{ '--i': i - 0.5 }"></span></span>
          <span class="bone h-8 w-24 rounded-full" :style="{ '--i': i }"></span>
        </div>
      </template>
    </div>
    <p v-else-if="failed" class="text-sm text-error py-6 text-center">{{ T.loadFailed }}</p>
    <p v-else-if="!files.length" class="text-sm text-on-surface-variant py-6 text-center">{{ T.empty }}</p>
    <ul v-else class="flex flex-col max-h-[50vh] overflow-y-auto -mx-2">
      <li v-for="one in files" :key="one.name" class="flex items-center gap-3 min-h-12 px-2 rounded-(--r-row)">
        <span class="flex-1 min-w-0">
          <span class="block text-body font-medium truncate">{{ one.name }}</span>
          <span class="block text-label text-on-surface-variant">{{ kindOf(one.name) }}, {{ formatBytes(one.bytes) }}</span>
        </span>
        <BaseButton variant="ghost" size="sm" :href="downloadOf(one.name)" download><Icon name="download" :size="18" />{{ text.logs.files.download }}</BaseButton>
      </li>
    </ul>
    <div class="flex justify-end mt-4">
      <BaseButton variant="ghost" @click="emit('close')">{{ text.common.close }}</BaseButton>
    </div>
  </BaseDialog>
</template>

<script setup lang="ts">
import { ref, useId, watch } from "vue";
import axios from "axios";
import BaseDialog from "./BaseDialog.vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import { formatBytes } from "../../../src/ui/format.ts";
import { notifyProblem } from "../composables/toasts.ts";
import type { AuditFileList } from "../../../src/dashboard/contract/log-files.ts";
import { text } from "../text/index.ts";
const T = text.logs.files.audit;
const BASE = "/api/admin/audit";

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();
const titleId = useId();
const files = ref<AuditFileList["files"]>([]);
const loading = ref(false);
const failed = ref(false);
const { shown: skeletonShown } = useDelayedBusy(loading);

const downloadOf = (name: string) => `${BASE}/file/download?${new URLSearchParams({ name })}`;
const kindOf = (name: string) => (name.startsWith("erasures-") ? T.erasures : T.access);

watch(
  () => props.open,
  async (open) => {
    if (!open) return;
    loading.value = true;
    try {
      files.value = (await axios.get<AuditFileList>(`${BASE}/files`)).data.files;
      failed.value = false;
    } catch (error) {
      failed.value = true;
      notifyProblem(error, T.loadFailed);
    } finally {
      loading.value = false;
    }
  },
);
</script>
