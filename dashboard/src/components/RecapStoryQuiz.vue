<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기 1위 곡 페이지의 맞히기: 상위 곡 넷을 모양으로 오린 앨범 아트와 제목으로 보여 주고 하나를 고르게 한다. 그동안 1위 곡을 먹먹하게 깐다(소리는 호출하는 쪽).
     질문 아래 막대가 남은 시간만큼 줄어든다(시간이 다 되면 호출하는 쪽이 공개한다). 고르면 답을 표시하고(맞히면 모양 조각이 퍼진다, 나머지 칸은 작아지며 물러난다)
     잠시 뒤 그 자리에서 공개로 바뀐다. 모르겠으면 바로 공개로. 답 칸의 앨범 아트(data-answer-art)는 공개의 큰 앨범 아트가 자라 나오는 자리다(RecapStory가 잰다) -->
<template>
  <div class="flex flex-col gap-6">
    <div class="flex flex-col gap-3">
      <h2 class="text-3xl font-round font-semibold leading-snug text-balance"><StoryWords :text="question" /></h2>
      <!-- 남은 시간 -->
      <div class="story-rise h-1.5 rounded-full story-fill-10 overflow-hidden" style="--i: 3" role="progressbar" :aria-label="S.quiz.timeLeft" :aria-valuenow="Math.round(left * 100)" aria-valuemin="0" aria-valuemax="100">
        <div class="h-full w-full origin-left rounded-full bg-on-primary-container" :style="{ transform: `scaleX(${picked ? 0 : left})` }"></div>
      </div>
    </div>
    <div class="grid grid-cols-2 gap-3">
      <button v-for="(option, i) in options" :key="option.key" type="button" class="story-pop tap state-layer relative flex flex-col items-center gap-2 p-3 rounded-(--r-window) text-center cursor-pointer" :class="[picked && option.key !== answer && 'quiz-out', picked && option.key === answer ? 'story-fill-15' : 'story-fill-6']" :style="{ '--i': 4 + i }" :disabled="Boolean(picked)" :aria-label="songName(option)" @click.stop="pick(option.key)">
        <ShapedArt measure :src="option.thumbnail" :shape="SHAPES[i % SHAPES.length]" :sleeve="songName(option)" class="size-24 @sm/stage:size-28" :data-answer-art="option.key === answer || undefined" />
        <span class="w-full text-sm font-semibold leading-tight line-clamp-2">{{ songName(option) }}</span>
        <span v-if="picked && (option.key === answer || option.key === picked)" class="absolute top-2 right-2 size-8 rounded-[50%] flex items-center justify-center" :class="option.key === answer ? 'bg-on-primary-container text-primary-container' : 'bg-error text-on-error'"><Icon :name="option.key === answer ? 'check' : 'close'" :size="20" /></span>
        <!-- 맞혔을 때 퍼지는 모양 조각 -->
        <span v-if="picked === answer && option.key === answer" class="absolute left-1/2 top-1/3 pointer-events-none" aria-hidden="true">
          <svg v-for="n in BURST" :key="n" viewBox="0 0 100 100" class="story-burst absolute left-0 top-0 size-5 fill-current" :style="{ '--a': `${(360 / BURST) * n}deg` }"><path :d="burstPath(n)" /></svg>
        </span>
      </button>
    </div>
    <div class="story-rise h-10 flex items-center" style="--i: 9" aria-live="polite">
      <p v-if="picked" class="text-2xl font-round font-semibold">{{ picked === answer ? S.quiz.right : S.quiz.wrong }}</p>
      <BaseButton v-else variant="secondary" @click.stop="emit('next')">{{ S.quiz.skip }}</BaseButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import StoryWords from "./StoryWords.vue";
import { pathOf, radiiOf, type ShapeName } from "../../../src/rules/recap-shapes.ts";
import type { RecapEntry } from "../../../src/rules/listening-recap.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;

/** options: 보기 넷, answer: 1위 곡의 키, question: 질문 문구, left: 남은 시간(1 → 0) */
defineProps<{ options: RecapEntry[]; answer: string; question: string; left: number }>();
/** next: 공개로 */
const emit = defineEmits<{ next: [] }>();

/** 고른 뒤 공개로 바뀌기까지(ms): 맞혔는지 읽을 만큼 */
const AFTER_PICK_MS = 1600;
/** 맞혔을 때 퍼지는 조각 수 */
const BURST = 12;
const SHAPES: ShapeName[] = ["cookie9", "clover4", "flower", "puffy"];
const PIECES: ShapeName[] = ["flower", "sunny", "clover4", "cookie9"];
const burstPath = (n: number) => pathOf(radiiOf(PIECES[n % PIECES.length] as ShapeName));

const picked = ref<string | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;
function pick(key: string) {
  if (picked.value) return;
  picked.value = key;
  timer = setTimeout(() => emit("next"), AFTER_PICK_MS);
}
onBeforeUnmount(() => clearTimeout(timer));

const songName = (e: RecapEntry) => text.bot.labels.songTitle(e.title);
</script>

<style scoped>
/* 답이 아닌 칸: 작아지며 흐려진다(고른 뒤). 페이지의 들어오기 규칙([data-in] .story-pop)보다 앞서야 한다 */
[data-in] .quiz-out {
  opacity: 0.35;
  scale: 0.9;
  transition:
    opacity 250ms var(--ease-effects),
    scale 460ms var(--ease-spring);
}
</style>
