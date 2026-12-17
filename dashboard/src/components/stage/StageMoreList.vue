<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 더 보기의 순위 목록. 줄마다 그 줄의 곡이 있으면 듣기 버튼을 두고, 누르면 그 곡이 지금 박자의 곡을 대신한다 -->
<template>
  <ol data-scroll>
    <li v-for="r in rows" :key="r.key" class="flex items-center gap-3 h-16 pl-1 pr-2 rounded-2xl" :class="{ 'bg-on-surface/8': on(r.song) }">
      <span class="shrink-0 text-right font-round font-semibold tabular-nums whitespace-nowrap text-on-surface-variant" :class="wide ? 'w-9' : 'w-7'">{{ r.place }}</span>
      <div class="size-12 shrink-0 overflow-hidden grid place-items-center bg-surface-container-highest text-on-surface-variant" :class="r.round ? 'rounded-full' : 'rounded-lg'">
        <img v-if="liveArt(r.art, false)" :src="r.art!" alt="" class="size-full object-cover" loading="lazy" @load="seeArt" />
        <Icon v-else :name="r.glyph === 'radio' ? 'sensors' : r.glyph === 'channel' ? 'smart_display' : r.round ? 'person' : 'music_note'" :size="22" />
      </div>
      <div class="min-w-0 flex-1 leading-tight">
        <div class="text-sm font-semibold truncate">{{ r.title }}</div>
        <div class="mt-0.5 text-xs text-on-surface-variant truncate tabular-nums">{{ r.sub ? `${r.sub}, ${r.value}` : r.value }}</div>
      </div>
      <button v-if="r.song" type="button" :class="iconButton(40, on(r.song) ? 'filled' : 'tonal')" :aria-label="text.recapStory.frame.listen(r.title ?? '', on(r.song))" :aria-pressed="on(r.song)" @click.stop="emit('pick', r.song)">
        <span v-if="on(r.song)" class="eq" aria-hidden="true"><i></i><i></i><i></i></span>
        <Icon v-else name="play_arrow" />
      </button>
    </li>
  </ol>
</template>

<script setup lang="ts">
import { computed } from "vue";
import Icon from "../../components/BaseIcon.vue";
import { liveArt, seeArt } from "../../utils/big-art.ts";
import { iconButton } from "../../utils/icon-button.ts";
import type { More } from "../../utils/story-view.ts";
import { text } from "../../text/index.ts";

/** rows: 펼칠 줄, playing: 지금 재생 중인 곡의 줄 키 */
const props = defineProps<{ rows: More["rows"]; playing: string | null }>();
/** pick: 그 줄의 곡 듣기 */
const emit = defineEmits<{ pick: [key: string] }>();

const on = (song: string | null | undefined) => Boolean(song) && song === props.playing;
// 순위가 세 자리(100위 이상)가 되면 순위 칸을 넓힌다. 줄마다 따로 넓히면 그 줄의 앨범 아트와 이름만 밀린다
const wide = computed(() => props.rows.some((r) => r.place >= 100));
</script>

<style scoped>
/* 듣는 중: 소리 막대 셋 */
.eq {
  display: flex;
  align-items: flex-end;
  gap: 2px;
  height: 14px;
}
.eq i {
  width: 3px;
  height: 100%;
  border-radius: 2px;
  background: currentColor;
  transform-origin: bottom;
  animation: eq 900ms ease-in-out infinite;
}
.eq i:nth-child(2) {
  animation-delay: -300ms;
}
.eq i:nth-child(3) {
  animation-delay: -600ms;
}
@keyframes eq {
  0%,
  100% {
    transform: scaleY(0.35);
  }
  50% {
    transform: scaleY(1);
  }
}
@media (prefers-reduced-motion: reduce) {
  .eq i {
    animation: none;
  }
}
</style>
