<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 카드의 아래 줄: 왼쪽 이전(또는 취소), 오른쪽 끝 주된 버튼(확인 → 다음), 그 왼쪽 건너뛰기. 단계가 바뀌어도 이 줄은 제자리에 있고 글만 바뀐다 -->
  <div class="flex items-center gap-2 pt-6">
    <BaseButton v-if="now.cancel" variant="text" class="-ml-3" :disabled="now.busy" @click="now.cancel()">{{ T.cancel }}</BaseButton>
    <BaseButton v-else-if="now.back && !first" variant="text" class="-ml-3" :disabled="now.busy" @click="now.back()">{{ T.back }}</BaseButton>
    <span class="flex-1"></span>
    <BaseButton v-if="now.skip" variant="text" :disabled="now.busy" @click="now.skip.run()">{{ now.skip.label }}</BaseButton>
    <BaseButton ref="main" class="min-w-24" :loading="now.busy" @click="now.run()">{{ now.label }}</BaseButton>
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import BaseButton from "../components/BaseButton.vue";
import type { Footer } from "./step.ts";
import { T } from "./text.ts";

/** first: 앞에 돌아갈 단계가 없다 */
defineProps<{ now: Footer; first: boolean }>();
const main = ref<InstanceType<typeof BaseButton> | null>(null);
defineExpose({ focus: () => (main.value?.$el as HTMLElement | undefined)?.focus({ preventScroll: true }) });
</script>
