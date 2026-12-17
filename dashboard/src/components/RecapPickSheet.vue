<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 스테이지 안 아래에서 내용만큼 올라오는 기간 고르기 레이어. 표지의 고르기 버튼과 이야기 위쪽의 기간 버튼이 같이 쓴다.
     레이어 안의 누름과 밀기는 스테이지의 넘김으로 가지 않는다. 바깥 막을 누르거나 닫기로 닫는다 -->
<template>
  <Transition enter-from-class="opacity-0" leave-to-class="opacity-0" enter-active-class="transition-opacity effects" leave-active-class="transition-opacity effects">
    <div v-if="open" class="absolute inset-0 z-10 bg-black/50" data-story-controls @click.stop.self="emit('close')" @pointerdown.stop @pointermove.stop @pointerup.stop>
      <div class="absolute inset-x-0 bottom-0 max-h-[85%] flex flex-col gap-3 rounded-t-2xl bg-surface-container-low text-on-surface p-5 pb-6 sheet-rise sheet-skirt" role="dialog" :aria-label="S.cover.pickPeriod">
        <div class="flex items-center gap-2">
          <h3 class="flex-1 text-lg font-round font-semibold">{{ S.cover.pickPeriod }}</h3>
          <button type="button" :class="iconButton(40, 'plain')" :aria-label="S.close" v-tooltip="S.close" @click.stop="emit('close')"><Icon name="close" /></button>
        </div>
        <RecapPeriodPicker class="flex-1" :kind="kind" :period-key="periodKey" :choices="choices" :kinds="open === 'all'" :fresh="fresh" @kind="emit('kind', $event)" @period="emit('period', $event)" />
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed } from "vue";
import Icon from "./BaseIcon.vue";
import RecapPeriodPicker from "./RecapPeriodPicker.vue";
import { iconButton } from "../utils/icon-button.ts";
import { useCloseLayer } from "../composables/close-layer.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;

/** open: 열린 레이어(period는 기간만, all은 기간 종류와 기간. null은 닫힘), kind, periodKey, choices, fresh: RecapPeriodPicker와 같다 */
const props = defineProps<{ open: "period" | "all" | null; kind: RecapPeriod["kind"]; periodKey: string; choices: RecapPeriod[]; fresh?: ReadonlySet<string> }>();
/** close: 닫기, kind, period: 고른 것 */
const emit = defineEmits<{ close: []; kind: [kind: RecapPeriod["kind"]]; period: [key: string] }>();

// Esc, 기기의 뒤로 가기는 최상위 레이어인 이 레이어부터 닫는다
useCloseLayer(
  computed(() => props.open !== null),
  () => emit("close"),
);
</script>

<style scoped>
.sheet-rise {
  animation: sheet-rise 380ms var(--ease-spring);
}
@keyframes sheet-rise {
  from {
    transform: translateY(100%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .sheet-rise {
    animation: none;
  }
}
</style>
