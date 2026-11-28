<!-- 리캡 이야기의 표지: 서버 아이콘(내 리캡은 아바타)을 모양으로 오려 크게 놓고, 그 아래 기간, 이름, 시작 버튼, 쪽 수.
     시작 버튼의 누름이 소리를 켜는 사용자 동작이 된다(브라우저는 누름 없이 소리를 내지 못한다). 1위 곡은 아직 보이지 않는다 -->
<template>
  <div class="flex flex-col items-center text-center gap-6">
    <ShapedArt measure :src="art" :shape="shape" :icon="scope === 'me' ? 'person' : 'group'" :icon-size="48" class="story-pop size-56 @sm/stage:size-64" style="--i: 0" />
    <div class="flex flex-col items-center gap-2">
      <p class="story-rise text-lg font-medium opacity-80" style="--i: 1">{{ periodName }}</p>
      <h2 class="story-rise text-4xl font-round font-semibold leading-tight text-balance" style="--i: 2">{{ title }}</h2>
    </div>
    <div class="story-rise flex flex-col items-center gap-3" style="--i: 3">
      <BaseButton variant="primary" size="lg" class="w-auto! px-10" @click.stop="emit('start')"><Icon name="play_arrow" :size="24" />{{ S.start }}</BaseButton>
      <p class="text-sm opacity-70">{{ S.pages(pages) }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import type { ShapeName } from "../utils/recap-shapes.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;

/** art: 서버 아이콘이나 아바타, title: 누구의 리캡, periodName: 기간 이름, pages: 쪽 수 */
defineProps<{ art: string | null; scope: "guild" | "me"; title: string; periodName: string; pages: number }>();
const emit = defineEmits<{ start: [] }>();

// 동그라미로 들어와 쿠키 모양으로 바뀐다
const shape = ref<ShapeName>("circle");
onMounted(() => setTimeout(() => (shape.value = "cookie12"), 350));
</script>
