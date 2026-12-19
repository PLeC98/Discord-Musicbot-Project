<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 오래 걸리는 일(보통 5초를 넘는다)의 진행 표시: 막대와 무엇을 하는지 한 줄. 누른 버튼의 로딩 인디케이터와 함께 쓴다(그쪽은 어느 것을 눌렀는지).
       edge 면 막대를 가장 가까운 relative 칸(카드) 위 가장자리에 띄우고, 아니면 놓인 자리에 둔다(대화상자처럼 칸이 relative 가 아닐 때).
       busy 가 200ms 이어지면 나타나 400ms 이상 머문다 -->
  <Transition name="fade">
    <LinearProgress v-if="shown && edge" class="absolute! inset-x-(--r-window) top-1 w-auto!" :value="value" :label="note" />
  </Transition>
  <Transition name="fade">
    <div v-if="shown" v-bind="$attrs" class="flex flex-col gap-2">
      <LinearProgress v-if="!edge" :value="value" :label="note" />
      <p v-if="!hideNote" class="text-xs text-on-surface-variant" aria-hidden="true">{{ note }}</p>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import LinearProgress from "./LinearProgress.vue";

defineOptions({ inheritAttrs: false });
/** value: 진행을 알면 0 ~ 1, 모르면 비운다. note: 무엇을 하는지 한 줄(막대의 접근성 이름으로도 쓴다). hideNote: 둘레의 글이 이미 말할 때 줄을 감춘다 */
const props = withDefaults(defineProps<{ busy: boolean; note: string; value?: number | null; edge?: boolean; hideNote?: boolean }>(), { value: null, edge: true, hideNote: false });
const { shown } = useDelayedBusy(() => props.busy);
</script>
