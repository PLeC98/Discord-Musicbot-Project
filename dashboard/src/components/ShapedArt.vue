<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 모양으로 오린 이미지(앨범 아트, 서버 아이콘, 아바타). 모양이 바뀌면 M3 Expressive 공간 기본 스프링으로 바뀐다(composables/shape-morph).
     이미지가 없으면 같은 모양의 색면 위에 판의 홈과 이름(sleeve, 레코드 판처럼), 이름이 없으면 아이콘. 크기는 호출하는 쪽의 class(정사각형).
     data-bone="shape": 공유 메뉴의 스켈레톤이 이 모양(clipPath)으로 뼈대를 그린다 -->
<template>
  <svg data-bone="shape" viewBox="0 0 100 100" class="block overflow-visible" :role="label ? 'img' : undefined" :aria-label="label" :aria-hidden="label ? undefined : 'true'">
    <defs>
      <clipPath :id="clipId"><path :d="d" /></clipPath>
    </defs>
    <g :clip-path="`url(#${clipId})`">
      <!-- 빈 자리는 주변 글자색을 옅게 깐 면(어느 배경 위에서도 구멍처럼 보이지 않게). --art-under를 주면 그 색을 먼저 깔아 겹친 모양이 비치지 않는다 -->
      <!-- 이미지를 받는 동안에도 옅은 면이고, 이미지는 다 받은 뒤 서서히 나타난다(꽉 찬 면에서 사진으로 툭 바뀌지 않게) -->
      <rect width="100" height="100" style="fill: var(--art-under, transparent)" />
      <rect width="100" height="100" class="fill-current" fill-opacity="0.14" />
      <image v-if="shown" :key="shown" :href="shown" :x="50 - 50 * zoom" :y="50 - 50 * zoom" :width="100 * zoom" :height="100 * zoom" preserveAspectRatio="xMidYMid slice" class="transition-opacity effects" :opacity="loaded === shown ? 1 : 0" @load="loaded = shown" />
      <g v-else-if="sleeve" class="text-current">
        <circle v-for="r in [46, 38, 30, 22]" :key="r" cx="50" cy="50" :r="r" fill="none" stroke="currentColor" stroke-opacity="0.22" stroke-width="1.2" />
        <circle cx="50" cy="50" r="15" class="fill-current" fill-opacity="0.3" />
        <foreignObject x="14" y="62" width="72" height="26">
          <p class="size-full flex items-start justify-center text-center font-semibold leading-tight line-clamp-2 break-all" style="font-size: 9px">{{ sleeve }}</p>
        </foreignObject>
      </g>
      <foreignObject v-else x="25" y="25" width="50" height="50">
        <div class="size-full flex items-center justify-center"><Icon :name="icon" :size="iconSize" /></div>
      </foreignObject>
    </g>
  </svg>
</template>

<script setup lang="ts">
import { computed, ref, toRef, useId, watch } from "vue";
import Icon from "./BaseIcon.vue";
import { useArtZoom } from "../theme/art.ts";
import { bigArt, liveArt, noteArt, useShareArt } from "../utils/big-art.ts";
import { useShapeMorph } from "../composables/shape-morph.ts";
import type { ShapeName } from "../../../src/rules/recap-shapes.ts";
import type { IconName } from "../icons.ts";

/**
 * src: 이미지 주소(없으면 아이콘), shape: 모양, rotate: 모양을 돌린 각도(도), label: 화면 읽기 이름(없으면 꾸밈용), measure: 이미지의 검은 띠를 픽셀로 잰다,
 * big: 곡 앨범 아트를 큰 이미지로(유튜브 1280px, 없으면 차례로 작은 것. utils/big-art), sleeve: 이미지가 없을 때 판 위에 쓸 이름 */
const props = withDefaults(defineProps<{ src?: string | null; shape?: ShapeName; rotate?: number; icon?: IconName; iconSize?: number; label?: string; measure?: boolean; big?: boolean; sleeve?: string | null }>(), { src: null, shape: "circle", rotate: 0, icon: "music_note", iconSize: 24, label: undefined, measure: false, big: false, sleeve: null });

// 큰 이미지는 미리 받아 보고, 없거나 대체 이미지(120px)면 기억해 다음 크기로 물러난다. 사라진 영상은 이미지 없음으로 그린다(utils/big-art)
const shareArt = useShareArt();
const shown = computed(() => shareArt(liveArt(props.src) && (props.big ? bigArt(props.src, "large") : props.src)));
watch(
  shown,
  (url) => {
    if (!props.big || !url || url === props.src) return;
    const img = new Image();
    const note = (type: string) => noteArt({ type, target: img } as unknown as Event, props.src);
    img.onload = () => note("load");
    img.onerror = () => note("error");
    img.src = url;
  },
  { immediate: true },
);

// 썸네일 안의 검은 띠(4:3 안의 16:9 등)를 잘라 내도록 키운다(theme/art). 모양의 끝이 틀 가장자리까지 닿아 잰 값의 한 줄 오차가 보이니 6% 더 키운다
const artZoom = useArtZoom(() => shown.value, props.measure);
const zoom = computed(() => artZoom.value * 1.06);

// 다 받은 이미지의 주소(바뀌면 새 이미지가 다시 서서히 나타난다)
const loaded = ref<string | null>(null);

const clipId = `shape-${useId()}`;
const d = useShapeMorph(toRef(props, "shape"), toRef(props, "rotate"));
</script>
