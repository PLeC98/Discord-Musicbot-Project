<!-- 리캡 이야기 무대 오른쪽의 창. 넓은 화면(wide)은 대시보드 창(pane) 하나에 지금 나오는 곡(큰 그림), 위아래 넘김, 멈춤, 소리, 공유, 닫기와 키 안내,
     태블릿과 좁은 노트북은 같은 조작을 아이콘만 세로로 둔다. 표지에서는(started가 아님) 소리와 닫기만 쓸 수 있다. 휴대폰은 무대 안 위쪽 조작을 쓰고 이것을 그리지 않는다 -->
<template>
  <aside v-if="wide" class="pane rounded-(--r-window) p-(--pad-window) flex-1 min-w-64 max-w-96 min-h-0 flex flex-col gap-4 text-on-surface">
    <p class="text-sm font-semibold text-on-surface-variant">{{ S.nowPlaying.title }}</p>
    <!-- 그림과 곡 이름은 붙여 두고 남는 높이는 그 아래(조작 위)로 간다. 그림은 칸의 폭과 (높이 - 곡 이름 줄) 중 작은 쪽의 정사각형 -->
    <div class="flex-1 min-h-32 @container-size">
      <div class="flex flex-col gap-3">
        <div class="size-[min(100cqw,calc(100cqh-4rem))] rounded-(--r-inner) overflow-hidden bg-surface-container-highest flex items-center justify-center text-on-surface-variant">
          <img v-if="shown" :key="shown" :src="shown" alt="" class="size-full object-cover transition-opacity effects" :class="loaded === shown ? 'opacity-100' : 'opacity-0'" :style="zoom > 1 ? { scale: zoom } : undefined" @load="onArt" @error="onArt" />
          <Icon v-else :name="song?.hidden ? 'question_mark' : song ? 'audio_file' : 'music_off'" :size="64" />
        </div>
        <div class="min-w-0">
          <p class="text-lg font-semibold truncate">{{ !started ? S.nowPlaying.waiting : !song ? S.nowPlaying.none : song.hidden ? S.nowPlaying.hidden : song.title }}</p>
          <p class="min-h-5 text-sm text-on-surface-variant truncate">{{ song && !song.hidden ? song.artist : "" }}</p>
        </div>
      </div>
    </div>
    <div class="flex flex-col gap-2">
      <div class="grid grid-cols-2 gap-2">
        <BaseButton variant="secondary" class="w-full! px-2" :disabled="!canPrev" @click="emit('prev')"><Icon name="keyboard_arrow_up" :size="20" />{{ S.prev }}</BaseButton>
        <BaseButton variant="secondary" class="w-full! px-2" :disabled="!canNext" @click="emit('next')"><Icon name="keyboard_arrow_down" :size="20" />{{ S.next }}</BaseButton>
        <BaseButton variant="secondary" class="w-full! px-2" :disabled="!started" :aria-pressed="paused" @click="emit('pause')"><Icon :name="paused ? 'play_arrow' : 'pause'" :size="20" />{{ paused ? S.resume : S.pause }}</BaseButton>
        <BaseButton variant="secondary" class="w-full! px-2" :aria-pressed="muted" @click="emit('sound')"><Icon :name="muted ? 'volume_off' : 'volume_up'" :size="20" />{{ muted ? S.soundOn : S.soundOff }}</BaseButton>
      </div>
      <BaseButton variant="primary" class="w-full!" :disabled="!canShare" @click="emit('share')"><Icon name="ios_share" :size="20" />{{ S.share }}</BaseButton>
      <BaseButton variant="text" class="w-full!" @click="emit('close')"><Icon name="close" :size="20" />{{ S.close }}</BaseButton>
      <p class="pointer-coarse:hidden text-xs text-on-surface-variant text-center text-pretty">{{ S.keys }}</p>
    </div>
  </aside>
  <aside v-else class="pane rounded-(--r-window) self-center shrink-0 flex flex-col gap-1 p-1">
    <button type="button" :class="iconButton(40)" :aria-label="S.close" v-tooltip="S.close" @click="emit('close')"><Icon name="close" /></button>
    <button v-if="started" type="button" :class="iconButton(40)" :disabled="!canPrev" :aria-label="S.prev" v-tooltip="S.prev" @click="emit('prev')"><Icon name="keyboard_arrow_up" /></button>
    <button v-if="started" type="button" :class="iconButton(40)" :disabled="!canNext" :aria-label="S.next" v-tooltip="S.next" @click="emit('next')"><Icon name="keyboard_arrow_down" /></button>
    <button v-if="started" type="button" :class="iconButton(40)" :aria-pressed="paused" :aria-label="paused ? S.resume : S.pause" v-tooltip="paused ? S.resume : S.pause" @click="emit('pause')"><Icon :name="paused ? 'play_arrow' : 'pause'" /></button>
    <button type="button" :class="iconButton(40)" :aria-pressed="muted" :aria-label="muted ? S.soundOn : S.soundOff" v-tooltip="muted ? S.soundOn : S.soundOff" @click="emit('sound')"><Icon :name="muted ? 'volume_off' : 'volume_up'" /></button>
    <button v-if="started" type="button" :class="iconButton(40)" :disabled="!canShare" :aria-label="S.share" v-tooltip="S.share" @click="emit('share')"><Icon name="ios_share" /></button>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import { useArtZoom } from "../theme/art.ts";
import { bigArt, noteArt } from "../utils/big-art.ts";
import { iconButton } from "../utils/icon-button.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;

/**
 * wide: 넓은 화면의 창(아니면 아이콘 줄), started: 이야기를 시작했다(표지가 아니다), song: 지금 나오는 곡(hidden이면 맞히기 쪽이라 이름을 가린다, 없으면 소리가 없는 쪽),
 * canPrev, canNext: 넘길 쪽이 있다, paused: 멈춤, muted: 소리 꺼짐, canShare: 공유할 카드가 있다(열린 리캡)
 */
const props = defineProps<{ wide: boolean; started: boolean; song: { title: string; artist: string | null; art: string | null; hidden: boolean } | null; canPrev: boolean; canNext: boolean; paused: boolean; muted: boolean; canShare: boolean }>();
/** prev, next: 넘김, pause: 멈춤과 다시 재생, sound: 소리 켜고 끄기, share: 공유 창, close: 닫기 */
const emit = defineEmits<{ prev: []; next: []; pause: []; sound: []; share: []; close: [] }>();

// 곡 그림은 큰 이미지로, 위아래 검은 띠(레터박스)는 확대해 감추고, 다 받은 뒤에 서서히 나타난다(빈 칸이 갑자기 사진으로 바뀌지 않게)
const broken = ref<string | null>(null);
const art = computed(() => (props.song && !props.song.hidden && props.song.art !== broken.value ? props.song.art : null));
const shown = computed(() => bigArt(art.value, "large"));
const zoom = useArtZoom(() => shown.value, true);
const loaded = ref<string | null>(null);
function onArt(event: Event) {
  const result = noteArt(event, art.value);
  if (result === "ok") loaded.value = shown.value;
  else if (result === "broken") broken.value = art.value;
}
</script>
