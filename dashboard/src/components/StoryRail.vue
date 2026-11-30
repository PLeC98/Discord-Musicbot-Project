<!-- 넓은 화면에서 리캡 이야기 무대 왼쪽의 판: 누구의 어느 기간 리캡인지와 쪽 목록. 쪽 이름을 누르면 그 쪽으로 간다.
     카엘레스티아 판처럼 둥근 반투명 판이고, 쪽 이름은 답을 말하지 않는 일반 이름이다(1위 곡을 공개 전에 드러내지 않게) -->
<template>
  <aside class="w-72 2xl:w-80 max-h-[min(100dvh-3rem,60rem)] flex flex-col gap-4 rounded-[2rem] bg-black/35 backdrop-blur-xl border border-white/10 p-5 text-white">
    <div class="flex items-center gap-3 min-w-0">
      <img v-if="icon" :src="icon" alt="" class="size-12 rounded-[50%] object-cover shrink-0" />
      <div class="min-w-0">
        <p class="text-base font-semibold truncate">{{ title }}</p>
        <p class="text-sm text-white/70 truncate">{{ period }}</p>
      </div>
    </div>
    <ol data-scroll class="flex-1 min-h-0 overflow-y-auto flex flex-col gap-0.5 -mx-2" :aria-label="label">
      <li v-for="(name, i) in names" :key="i">
        <button ref="rows" type="button" class="tap state-layer w-full h-10 px-3 rounded-full flex items-center gap-3 text-sm text-left cursor-pointer" :class="i + 1 === index ? 'bg-white/15 text-white font-semibold' : i + 1 < index ? 'text-white/85' : 'text-white/50'" :aria-current="i + 1 === index ? 'step' : undefined" @click="emit('go', i + 1)">
          <span class="w-5 text-xs nums text-center shrink-0 opacity-70">{{ i + 1 }}</span>
          <span class="truncate">{{ name }}</span>
        </button>
      </li>
    </ol>
  </aside>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from "vue";

/** icon: 서버 아이콘이나 아바타, title: 누구의 리캡, period: 기간 이름, names: 쪽 이름(표지 빼고), index: 지금 쪽(표지가 0), label: 목록의 이름 */
const props = defineProps<{ icon: string | null; title: string; period: string; names: string[]; index: number; label: string }>();
/** go: 그 쪽으로 */
const emit = defineEmits<{ go: [at: number] }>();

// 지금 쪽이 목록 밖이면 목록을 굴려 보이게 한다
const rows = ref<HTMLElement[]>([]);
watch(
  () => props.index,
  (at) => void nextTick(() => rows.value[at - 1]?.scrollIntoView({ block: "nearest", behavior: "smooth" })),
);
</script>
