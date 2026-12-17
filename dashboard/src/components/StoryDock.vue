<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기 스테이지 오른쪽의 창. wide면 대시보드 창(pane) 하나에 지금 나오는 곡(큰 앨범 아트), 위아래 넘김, 소리, 공유와 키 안내,
     wide가 아니면 같은 조작을 아이콘만 세로로 두고, 옆 창이 없으니 지금 곡(누르면 곡 카드가 옆에 열린다)과 기간 고르기도 둔다. 닫기는 대시보드 위 막대의 돌아가기가 맡는다.
     세로 휴대폰은 스테이지 안 위쪽 조작을 쓰고 이것을 그리지 않는다. 가로 휴대폰은 아이콘 줄을 쓰고 위 막대가 없으니 닫기도 둔다.
     공유할 것(이 페이지, 요약 페이지는 카드)과 창의 폭은 호출하는 쪽이 정한다 -->
<template>
  <!-- "지금 나오는 곡" 줄(재생 막대 아이콘), 제목, 가수. 넓은 창과 아이콘 줄의 곡 카드가 함께 쓴다.
       바탕이 장면 색의 면이 아니라 곡 아트에서 만든 이미지라, 보조 줄은 장면의 보조색 대신 글자색을 옅게 쓴다(밝은 모드에서는 보조색의 대비가 부족하다) -->
  <DefineNow v-slot="{ big }">
    <p class="flex items-center gap-1.5 text-xs font-semibold text-on-surface/80">
      <template v-if="song">
        <i class="block w-2.25 h-2 bg-current" :class="muted ? '' : 'motion-reduce:hidden'" :style="mask(muted ? eqStill : eqBars)"></i>
        <i v-if="!muted" class="hidden motion-reduce:block w-2.25 h-2 bg-current" :style="mask(eqStill)"></i>
      </template>
      {{ S.nowPlaying.title }}
    </p>
    <p class="mt-1 font-semibold truncate" :class="big ? 'text-lg' : 'text-base'">{{ song ? song.title : S.nowPlaying.none }}</p>
    <p class="min-h-5 text-sm text-on-surface/80 truncate">{{ song?.artist ?? "" }}</p>
  </DefineNow>
  <aside v-if="wide" v-bind="$attrs" class="pane relative isolate overflow-hidden rounded-(--r-window) flex-1 min-w-0 min-h-0 flex flex-col text-on-surface tinted @container-size" :style="tint">
    <!-- 창 바탕은 지금 곡의 아트를 흐리게 하고 밝기를 모드별 띠 범위에 맞춘 이미지다(대시보드 배경화면과 같은 방식, 창의 색 역할은 호출하는 쪽이 tint로 넘긴다).
         위쪽의 큰 아트는 아래로 갈수록 이 바탕에 녹아들고, 글은 아트가 다 사라진 바탕 위에 놓여 아트가 밝든 어둡든 대비가 유지된다. 곡이 바뀌면 둘이 함께 서서히 바뀐다 -->
    <Transition name="wash"><img v-if="field" :key="field" :src="field" alt="" class="pointer-events-none absolute inset-0 -z-10 size-full object-cover scale-110" /></Transition>
    <!-- 바탕 이미지가 아직 없거나 만들 수 없을 때(아트의 픽셀을 읽을 수 없는 경우)는 불투명한 창 색을 깐다.
         블러 처리한 아트를 옅게 깔면 밝은 아트가 글자 뒤를 밝게 만들고, 반투명 창 너머로 배경화면이 비쳐 대비가 떨어진다 -->
    <div v-if="!field && art" class="pointer-events-none absolute inset-0 -z-10 bg-surface-container"></div>
    <!-- 아트는 창 폭의 정사각형이되 아래 글과 조작(17rem)이 들어갈 높이는 남긴다 -->
    <div class="relative shrink-0 w-full h-[min(100cqw,calc(100cqh-17rem))] art-fade grid place-items-center overflow-hidden text-on-surface-variant">
      <Transition name="wash">
        <img v-if="shown" :key="shown" :src="shown" alt="" class="absolute inset-0 size-full object-cover transition-opacity effects" :class="loaded === shown ? 'opacity-100' : 'opacity-0'" :style="artScale" @load="onArt" @error="onArt" />
      </Transition>
      <Icon v-if="!shown" :name="song ? 'audio_file' : 'music_off'" :size="64" />
    </div>
    <div class="relative -mt-8 px-(--pad-window) min-w-0"><NowText big /></div>
    <div class="relative mt-auto p-(--pad-window) flex flex-col gap-2">
      <div class="grid grid-cols-2 gap-2">
        <BaseButton variant="secondary" class="w-full! px-2" :disabled="!canPrev" @click="emit('prev')"><Icon name="keyboard_arrow_up" :size="20" />{{ S.prev }}</BaseButton>
        <BaseButton variant="secondary" class="w-full! px-2" :disabled="!canNext" @click="emit('next')"><Icon name="keyboard_arrow_down" :size="20" />{{ S.next }}</BaseButton>
        <!-- 넓은 창은 말풍선 대신 버튼 이름이 잠시 알림으로 바뀐다(조작 위 빈자리가 없는 낮은 창에서도 다른 글자를 덮지 않게) -->
        <BaseButton variant="secondary" class="col-span-2 w-full! px-2 sound-call" :class="{ calling: note }" :aria-pressed="muted" @click="emit('sound')">
          <Icon :name="muted ? 'volume_off' : 'volume_up'" :size="20" />
          <Transition name="sound-note" mode="out-in"
            ><span :key="note ? 1 : 0">{{ note ? F.soundOff : muted ? S.soundOn : S.soundOff }}</span></Transition
          >
        </BaseButton>
        <span class="sr-only" role="status">{{ note ? F.soundOff : "" }}</span>
      </div>
      <BaseButton variant="primary" class="w-full!" :disabled="!canShare" @click="emit('share')"><Icon name="ios_share" :size="20" />{{ shareLabel }}</BaseButton>
    </div>
  </aside>
  <aside v-else v-bind="$attrs" ref="dockEl" class="pane tinted relative rounded-(--r-window) self-center shrink-0 flex flex-col gap-1 p-1" :style="tint">
    <button v-if="close" type="button" :class="iconButton(40)" :aria-label="S.close" v-tooltip="S.close" @click="emit('close')"><Icon name="close" /></button>
    <button ref="songButton" type="button" class="size-10 rounded-full overflow-hidden grid place-items-center bg-surface-container-highest text-on-surface-variant motion-press" :aria-label="S.nowPlaying.title" :aria-expanded="songOpen" aria-controls="story-now" v-tooltip="songOpen ? undefined : S.nowPlaying.title" @click="toggleSong">
      <img v-if="art" :src="art" alt="" class="size-full object-cover" @error="broken = art" />
      <Icon v-else :name="song ? 'music_note' : 'music_off'" />
    </button>
    <!-- 곡 카드. 동그란 곡 버튼이 그대로 커져 아이콘 줄 옆의 정사각형 카드가 된다(넓은 창의 아트와 글을 줄인 것). 세로 가운데를 버튼에 맞추고 스테이지 칸을 벗어나지 않는다 -->
    <Transition :css="false" @enter="grow" @leave="shrink">
      <div v-if="songOpen" id="story-now" ref="card" class="absolute z-20 right-full mr-2 overflow-hidden rounded-(--r-window) pane-menu text-on-surface cursor-pointer" :style="{ top: `${cardBox.top}px`, width: `${cardBox.size}px`, height: `${cardBox.size}px` }" role="group" :aria-label="S.nowPlaying.title" @click="songOpen = false">
        <Transition name="wash"><img v-if="field" :key="field" :src="field" alt="" class="absolute inset-0 size-full object-cover scale-110" /></Transition>
        <div class="absolute inset-0 card-art overflow-hidden">
          <Transition name="wash">
            <img v-if="shown" :key="shown" :src="shown" alt="" class="absolute inset-0 size-full object-cover transition-opacity effects" :class="loaded === shown ? 'opacity-100' : 'opacity-0'" :style="artScale" @load="onArt" @error="onArt" />
          </Transition>
        </div>
        <Icon v-if="!shown" :name="song ? 'audio_file' : 'music_off'" :size="48" class="absolute left-1/2 top-[38%] -translate-1/2 text-on-surface-variant" />
        <div class="card-body absolute inset-0 flex flex-col justify-end p-3 min-w-0"><NowText /></div>
      </div>
    </Transition>
    <button v-if="period" type="button" :class="iconButton(40)" :aria-label="S.cover.pickPeriod" v-tooltip="S.cover.pickPeriod" @click="emit('period')"><Icon name="calendar_month" /></button>
    <button type="button" :class="iconButton(40)" :disabled="!canPrev" :aria-label="S.prev" v-tooltip="S.prev" @click="emit('prev')"><Icon name="keyboard_arrow_up" /></button>
    <button type="button" :class="iconButton(40)" :disabled="!canNext" :aria-label="S.next" v-tooltip="S.next" @click="emit('next')"><Icon name="keyboard_arrow_down" /></button>
    <div class="relative">
      <button type="button" :class="[iconButton(40), 'sound-call', { calling: note }]" :aria-pressed="muted" :aria-label="muted ? S.soundOn : S.soundOff" v-tooltip="muted ? S.soundOn : S.soundOff" @click="emit('sound')"><Icon :name="muted ? 'volume_off' : 'volume_up'" /></button>
      <Transition name="sound-note"
        ><span v-if="note && !songOpen" class="pointer-events-none absolute z-10 whitespace-nowrap rounded-xs bg-inverse-surface px-2 py-1 text-xs leading-4 text-inverse-on-surface sound-note right-full mr-2 top-1/2 -translate-y-1/2" role="status">{{ F.soundOff }}</span></Transition
      >
    </div>
    <button type="button" :class="iconButton(40)" :disabled="!canShare" :aria-label="shareLabel" v-tooltip="shareLabel" @click="emit('share')"><Icon name="ios_share" /></button>
  </aside>
</template>

<script setup lang="ts">
import { createReusableTemplate, onClickOutside, useEventListener } from "@vueuse/core";
import { computed, ref, watch } from "vue";
import { useCloseLayer } from "../composables/close-layer.ts";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import { backdropOf, useArtZoom } from "../theme/art.ts";
import { dark } from "../theme/theme.ts";
import { bigArt, liveArt, noteArt } from "../utils/big-art.ts";
import { iconButton } from "../utils/icon-button.ts";
import { text } from "../text/index.ts";
import eqBars from "../assets/eq-bars.webp";
import eqStill from "../assets/eq-still.webp";
const S = text.listeningRecap.story;
const F = text.recapStory.frame;

/**
 * wide: 넓은 화면의 창(아니면 아이콘 줄), song: 지금 나오는 곡(없으면 소리가 없는 페이지),
 * canPrev, canNext: 넘길 페이지가 있다, muted: 소리 꺼짐, canShare: 공유할 것이 있다(열린 리캡), shareLabel: 공유 버튼 이름,
 * note: 소리 부르기. 소리 버튼을 강조해 채우고 꺼져 있다고 알린다(넓은 창은 버튼 이름, 아이콘 줄은 버튼 옆 말풍선),
 * period: 아이콘 줄에 기간 고르기 버튼을 둔다, close: 아이콘 줄 맨 위에 닫기 버튼을 둔다(위 막대가 없는 가로 휴대폰), tint: 창에 덮을 색 역할 변수
 */
const props = defineProps<{ wide: boolean; song: { title: string; artist: string | null; art: string | null } | null; canPrev: boolean; canNext: boolean; muted: boolean; canShare: boolean; shareLabel: string; note?: boolean; period?: boolean; close?: boolean; tint?: Record<string, string> }>();
/** prev, next: 넘김, sound: 소리 켜고 끄기, share: 공유 창, period: 기간 고르기, close: 닫기 */
const emit = defineEmits<{ prev: []; next: []; sound: []; share: []; period: []; close: [] }>();
// 곡 글 템플릿(DefineNow)이 맨 위에 있어 루트 노드가 둘이다. 부모가 넘기는 속성(넓은 창의 폭)은 창에 직접 바인딩한다
defineOptions({ inheritAttrs: false });
const [DefineNow, NowText] = createReusableTemplate<{ big?: boolean }>();

// 아이콘 줄의 곡 카드. 곡 버튼, 바깥 클릭, Esc(리캡 이야기보다 먼저)로 닫는다
const songOpen = ref(false);
const dockEl = ref<HTMLElement | null>(null);
const songButton = ref<HTMLElement | null>(null);
const card = ref<HTMLElement | null>(null);
const cardBox = ref({ size: 0, top: 0 });
const CARD_PX = 240; // 곡 카드 한 변의 상한(px)
const CARD_EDGE = 8; // 카드와 스테이지 칸 가장자리 사이의 여백(px)
useCloseLayer(songOpen, () => (songOpen.value = false));
onClickOutside(card, () => (songOpen.value = false), { ignore: [songButton] });
// 카드 자리는 열 때 한 번 정하므로 배치나 창 크기가 바뀌면 닫는다
watch(
  () => props.wide,
  () => (songOpen.value = false),
);
useEventListener(window, "resize", () => (songOpen.value = false));
function toggleSong() {
  if (songOpen.value || !dockEl.value || !songButton.value) return void (songOpen.value = false);
  // 스테이지 칸은 아이콘 줄을 담은 칸에서 안쪽 여백(아래쪽은 재생 바 자리)을 뺀 영역이다
  const room = dockEl.value.parentElement!;
  const pad = getComputedStyle(room);
  const box = room.getBoundingClientRect();
  const top = box.top + parseFloat(pad.paddingTop) + CARD_EDGE;
  const bottom = box.bottom - parseFloat(pad.paddingBottom) - CARD_EDGE;
  const size = Math.min(CARD_PX, bottom - top);
  const button = songButton.value.getBoundingClientRect();
  const at = Math.min(Math.max(button.top + button.height / 2 - size / 2, top), bottom - size);
  cardBox.value = { size, top: at - dockEl.value.getBoundingClientRect().top };
  songOpen.value = true;
}
// 버튼 위치의 원에서 카드로 커지고(M3 emphasized decelerate), 닫으면 버튼으로 줄어든다. 글과 막은 모양이 거의 잡힌 뒤에 나타난다
const GROW_MS = 450;
const SHRINK_MS = 250;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function fromButton(el: HTMLElement) {
  const from = songButton.value!.getBoundingClientRect();
  const to = el.getBoundingClientRect();
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  return { transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width})`, borderRadius: `${to.width / 2}px` };
}
function grow(node: Element, done: () => void) {
  const el = node as HTMLElement;
  if (still() || !songButton.value) return void (el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150 }).onfinish = done);
  const radius = getComputedStyle(el).borderTopLeftRadius;
  el.animate([fromButton(el), { transform: "none", borderRadius: radius }], { duration: GROW_MS, easing: "cubic-bezier(0.05, 0.7, 0.1, 1)" }).onfinish = done;
  el.querySelector(".card-body")?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 200, fill: "backwards" });
}
function shrink(node: Element, done: () => void) {
  const el = node as HTMLElement;
  if (still() || !songButton.value) return void (el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, fill: "forwards" }).onfinish = done);
  const radius = getComputedStyle(el).borderTopLeftRadius;
  el.animate([{ transform: "none", borderRadius: radius }, fromButton(el)], { duration: SHRINK_MS, easing: "cubic-bezier(0.3, 0, 0.8, 0.15)", fill: "forwards" }).onfinish = done;
  el.querySelector(".card-body")?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 100, fill: "forwards" });
}

// 곡 앨범 아트는 큰 이미지로, 위아래 검은 띠(레터박스)는 확대해 감추고, 다 받은 뒤에 서서히 나타난다(빈 칸이 갑자기 사진으로 바뀌지 않게)
const broken = ref<string | null>(null);
const art = computed(() => {
  const url = liveArt(props.song?.art);
  return url && url !== broken.value ? url : null;
});
const shown = computed(() => bigArt(art.value, "large"));
// 새 바탕 이미지를 받는 동안에는 이전 곡의 이미지를 두었다가 바꾼다(빈 창이 보이지 않게)
const field = ref<string | null>(null);
watch(
  [art, () => dark.value],
  async ([url, isDark]) => {
    if (!url) return void (field.value = null);
    const baked = await backdropOf(url, isDark, "song");
    if (art.value === url && dark.value === isDark) field.value = baked;
  },
  { immediate: true },
);
const zoom = useArtZoom(() => shown.value, true);
const artScale = computed(() => (zoom.value > 1 ? { scale: zoom.value } : undefined));
const loaded = ref<string | null>(null);
// 재생 막대(대시보드 서버 목록과 같은 것). 소리가 꺼져 있거나 움직임 줄이기면 멈춘 막대
const mask = (url: string) => ({ maskImage: `url(${url})`, maskSize: "100% 100%" });
function onArt(event: Event) {
  const result = noteArt(event, art.value);
  if (result === "ok") loaded.value = shown.value;
  else if (result === "broken") broken.value = art.value;
}
</script>

<style scoped>
/* 아트는 끝으로 갈수록 완만하게 투명해진다(선형으로 줄이면 완전히 투명해지는 경계가 선처럼 보인다). 글이 시작하는 위치(하단에서 2rem 위)에서 완전히 사라진다 */
.art-fade {
  mask-image: linear-gradient(to bottom, #000 50%, rgb(0 0 0 / 0.9) 59%, rgb(0 0 0 / 0.7) 68%, rgb(0 0 0 / 0.45) 76%, rgb(0 0 0 / 0.2) 83%, rgb(0 0 0 / 0.06) 88%, transparent calc(100% - 2rem));
}
/* 곡 카드의 아트도 하단에서 5.25rem 위(글이 놓이는 위치)에서 완전히 사라진다 */
.card-art {
  mask-image: linear-gradient(to bottom, #000 30%, rgb(0 0 0 / 0.85) 40%, rgb(0 0 0 / 0.55) 50%, rgb(0 0 0 / 0.25) 58%, transparent calc(100% - 5.25rem));
}
.tinted {
  transition: background-color 400ms var(--ease-effects);
}
.wash-enter-active,
.wash-leave-active {
  transition: opacity 600ms var(--ease-effects);
}
.wash-enter-from,
.wash-leave-to {
  opacity: 0;
}
/* 소리를 부르는 동안 버튼을 강조색 컨테이너로 채우고 강조색 테두리를 두른다(휴대폰 머리줄의 소리 칩과 같은 방식).
   강조색으로 꽉 채우면 아래의 공유 버튼과 같아 보인다. 글자 전환(sound-note)은 RecapStory가 전역으로 둔다 */
.sound-call {
  transition:
    background-color 250ms var(--ease-effects),
    color 250ms var(--ease-effects),
    box-shadow 250ms var(--ease-effects);
}
/* 색은 --md-*를 바로 읽는다(--color-*는 :root에서 정해져 창에 덮은 색을 따르지 않는다) */
.sound-call.calling {
  background-color: var(--md-primary-container);
  color: var(--md-on-primary-container);
  box-shadow: inset 0 0 0 2px var(--md-primary);
}
</style>
