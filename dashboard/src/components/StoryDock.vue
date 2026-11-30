<!-- 리캡 이야기 무대 오른쪽의 조작. 넓은 화면(wide)은 둥근 반투명 판에 지금 나오는 곡(미디어 위젯), 위아래 넘김, 멈춤, 소리, 공유와 키 안내,
     태블릿과 좁은 노트북은 같은 조작을 아이콘만 세로로 둔다. 닫기는 화면 오른쪽 위(부모), 휴대폰은 무대 안 위쪽 조작을 쓰고 이것을 그리지 않는다 -->
<template>
  <aside v-if="wide" class="w-72 2xl:w-80 flex flex-col gap-4 text-white">
    <div class="rounded-[2rem] bg-black/35 backdrop-blur-xl border border-white/10 p-4 flex items-center gap-3 min-w-0">
      <div class="relative size-14 shrink-0 rounded-2xl overflow-hidden bg-white/10 flex items-center justify-center">
        <img v-if="song?.art && !song.hidden" :src="song.art" alt="" class="size-full object-cover" />
        <Icon v-else :name="song?.hidden ? 'question_mark' : 'music_note'" :size="24" />
      </div>
      <div class="min-w-0 flex-1">
        <p class="text-xs text-white/60">{{ S.nowPlaying.title }}</p>
        <p class="text-sm font-semibold truncate">{{ !song ? S.nowPlaying.none : song.hidden ? S.nowPlaying.hidden : song.title }}</p>
        <p v-if="song && !song.hidden && song.artist" class="text-xs text-white/70 truncate">{{ song.artist }}</p>
      </div>
      <span v-if="song && !muted" class="flex items-end gap-0.5 h-5 shrink-0" aria-hidden="true">
        <span v-for="i in 4" :key="i" class="scene-eq w-1 h-full rounded-full bg-white/80" :style="{ animationDuration: `${500 + i * 130}ms`, animationPlayState: paused ? 'paused' : undefined }"></span>
      </span>
    </div>
    <div class="rounded-[2rem] bg-black/35 backdrop-blur-xl border border-white/10 p-4 flex flex-col gap-3">
      <div class="grid grid-cols-2 gap-2">
        <button type="button" :class="dockButton" :disabled="!canPrev" @click="emit('prev')"><Icon name="keyboard_arrow_up" :size="22" />{{ S.prev }}</button>
        <button type="button" :class="dockButton" :disabled="!canNext" @click="emit('next')"><Icon name="keyboard_arrow_down" :size="22" />{{ S.next }}</button>
        <button type="button" :class="dockButton" :aria-pressed="paused" @click="emit('pause')"><Icon :name="paused ? 'play_arrow' : 'pause'" :size="22" />{{ paused ? S.resume : S.pause }}</button>
        <button type="button" :class="dockButton" :aria-pressed="muted" @click="emit('sound')"><Icon :name="muted ? 'volume_off' : 'volume_up'" :size="22" />{{ muted ? S.soundOn : S.soundOff }}</button>
      </div>
      <button v-if="canShare" type="button" class="tap state-layer h-12 rounded-full bg-white/15 flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer" @click="emit('share')"><Icon name="ios_share" :size="20" />{{ S.share }}</button>
      <p class="text-xs text-white/55 text-center text-pretty">{{ S.keys }}</p>
    </div>
  </aside>
  <aside v-else class="flex flex-col gap-2 rounded-full bg-black/35 backdrop-blur-xl border border-white/10 p-1.5 text-white">
    <button type="button" :class="iconButton(40, 'plain')" :disabled="!canPrev" :aria-label="S.prev" v-tooltip="S.prev" @click="emit('prev')"><Icon name="keyboard_arrow_up" /></button>
    <button type="button" :class="iconButton(40, 'plain')" :disabled="!canNext" :aria-label="S.next" v-tooltip="S.next" @click="emit('next')"><Icon name="keyboard_arrow_down" /></button>
    <button type="button" :class="iconButton(40, 'plain')" :aria-pressed="paused" :aria-label="paused ? S.resume : S.pause" v-tooltip="paused ? S.resume : S.pause" @click="emit('pause')"><Icon :name="paused ? 'play_arrow' : 'pause'" /></button>
    <button type="button" :class="iconButton(40, 'plain')" :aria-pressed="muted" :aria-label="muted ? S.soundOn : S.soundOff" v-tooltip="muted ? S.soundOn : S.soundOff" @click="emit('sound')"><Icon :name="muted ? 'volume_off' : 'volume_up'" /></button>
    <button v-if="canShare" type="button" :class="iconButton(40, 'plain')" :aria-label="S.share" v-tooltip="S.share" @click="emit('share')"><Icon name="ios_share" /></button>
  </aside>
</template>

<script setup lang="ts">
import Icon from "./BaseIcon.vue";
import { iconButton } from "../utils/icon-button.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;

/**
 * wide: 넓은 화면의 판(아니면 아이콘 줄), song: 지금 나오는 곡(hidden이면 맞히기 쪽이라 이름을 가린다, 없으면 조용한 쪽),
 * canPrev, canNext: 넘길 쪽이 있다, paused: 멈춤, muted: 소리 꺼짐, canShare: 공유할 카드가 있다(열린 리캡)
 */
defineProps<{ wide: boolean; song: { title: string; artist: string | null; art: string | null; hidden: boolean } | null; canPrev: boolean; canNext: boolean; paused: boolean; muted: boolean; canShare: boolean }>();
/** prev, next: 넘김, pause: 멈춤과 다시 재생, sound: 소리 켜고 끄기, share: 공유 창 */
const emit = defineEmits<{ prev: []; next: []; pause: []; sound: []; share: [] }>();

const dockButton = "tap state-layer h-11 rounded-full bg-white/10 flex items-center justify-center gap-1.5 text-sm font-medium cursor-pointer disabled:opacity-40 disabled:cursor-default";
</script>
