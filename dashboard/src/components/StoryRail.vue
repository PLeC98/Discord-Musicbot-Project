<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 넓은 화면에서 리캡 이야기 스테이지 왼쪽의 창: 누구의 어느 기간 리캡인지와 페이지 목록. 페이지 이름을 누르면 그 페이지로 가고, 지금 페이지 줄은 머문 만큼 차오른다(진행).
     대시보드의 창(pane)과 같은 면이고, 페이지 이름은 답을 말하지 않는 일반 이름이다(1위 곡을 공개 전에 드러내지 않게). 표지 동안은 호출하는 쪽이 목록 자리에 기간, 서버 고르기를 넣는다 -->
<template>
  <aside class="pane rounded-(--r-window) flex-1 min-w-64 max-w-96 min-h-0 flex flex-col gap-4 p-(--pad-window) text-on-surface">
    <div class="flex items-center gap-3 min-w-0">
      <img v-if="icon" :src="icon" alt="" class="size-11 rounded-[50%] object-cover shrink-0" />
      <div class="flex-1 min-w-0">
        <p class="text-base font-semibold truncate">{{ title }}</p>
        <p class="text-sm text-on-surface-variant truncate">{{ period }}</p>
      </div>
      <slot name="action" />
    </div>
    <!-- 기본은 목차, 호출하는 쪽이 넣으면 그 내용(표지의 기간, 서버 고르기) -->
    <slot>
      <ol data-scroll class="flex-1 min-h-0 overflow-y-auto flex flex-col gap-0.5 -mx-2" :aria-label="label">
        <li v-for="(name, i) in names" :key="i">
          <button ref="rows" type="button" class="tap state-layer relative w-full h-10 px-3 rounded-xl flex items-center gap-3 text-sm text-left overflow-hidden cursor-pointer disabled:cursor-default" :class="i + 1 === index ? 'bg-secondary-container text-on-secondary-container font-semibold' : i + 1 < index ? 'text-on-surface' : 'text-on-surface-variant'" :disabled="index === 0" :aria-current="i + 1 === index ? 'step' : undefined" @click="emit('go', i + 1)">
            <span v-if="i + 1 === index" class="absolute inset-y-0 left-0 w-full origin-left bg-on-secondary-container/10" :style="{ transform: `scaleX(${still ? 1 : clock.progress.value})` }" aria-hidden="true"></span>
            <span class="relative w-5 text-xs nums text-center shrink-0">{{ i + 1 }}</span>
            <span class="relative truncate">{{ name }}</span>
          </button>
        </li>
      </ol>
    </slot>
  </aside>
</template>

<script setup lang="ts">
import { nextTick, ref, watch, type Ref } from "vue";

/**
 * icon: 서버 아이콘이나 아바타, title: 누구의 리캡, period: 기간 이름, names: 페이지 이름(표지 빼고), index: 지금 페이지(표지가 0),
 * clock: 페이지 시계의 진행(0 ~ 1, 지금 페이지 줄이 차오른다), still: 지금 페이지가 저절로 넘어가지 않는다(가득 채워 둔다), label: 목록의 이름
 */
const props = defineProps<{ icon: string | null; title: string; period: string; names: string[]; index: number; clock: { progress: Ref<number> }; still: boolean; label: string }>();
/** go: 그 페이지로 */
const emit = defineEmits<{ go: [at: number] }>();

// 지금 페이지가 목록 밖이면 목록을 굴려 보이게 한다
const rows = ref<HTMLElement[]>([]);
watch(
  () => props.index,
  (at) => void nextTick(() => rows.value[at - 1]?.scrollIntoView({ block: "nearest", behavior: "smooth" })),
);
</script>
