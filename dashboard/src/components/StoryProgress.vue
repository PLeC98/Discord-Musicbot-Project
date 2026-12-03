<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기 위의 진행 바. 페이지마다 한 칸이고 칸을 누르면 그 페이지로 간다(보이는 막대는 4px, 누르는 높이는 24px).
     지금 페이지 칸은 페이지 시계의 진행만큼 찬다. 진행은 매 프레임 바뀌니 이 컴포넌트만 다시 그려지게 시계를 통째로 받는다(부모가 값을 꺼내 넘기면 부모 전체가 매 프레임 다시 그려진다) -->
<template>
  <nav class="flex" :aria-label="label">
    <button v-for="(name, i) in names" :key="i" type="button" class="group flex-1 h-6 px-px flex items-center cursor-pointer" :aria-label="name" v-tooltip="name" :aria-current="i + 1 === index ? 'step' : undefined" @click.stop="emit('go', i + 1)">
      <span class="w-full h-1 rounded-full bg-on-surface/15 overflow-hidden transition-[height] effects group-hover:h-1.5">
        <span class="block h-full w-full origin-left rounded-full bg-primary" :style="{ transform: `scaleX(${fill(i + 1)})` }"></span>
      </span>
    </button>
  </nav>
</template>

<script setup lang="ts">
import type { Ref } from "vue";

/** names: 페이지마다 이름(표지 빼고, 스포일러가 없는 일반 이름), index: 지금 페이지(표지가 0), clock: 페이지 시계의 진행(0 ~ 1), label: 막대 전체의 이름, still: 지금 페이지가 저절로 넘어가지 않는다(칸을 채워 둔다) */
const props = defineProps<{ names: string[]; index: number; clock: { progress: Ref<number> }; label: string; still: boolean }>();
/** go: 그 페이지로(페이지 번호) */
const emit = defineEmits<{ go: [at: number] }>();

const fill = (at: number) => (at < props.index ? 1 : at > props.index ? 0 : props.still ? 1 : props.clock.progress.value);
</script>
