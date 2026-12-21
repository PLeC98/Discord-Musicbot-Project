<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 구멍을 채우는 그림: 판 대신 곡 그림이 테두리 안 구멍(box)을 채운다. 테두리 면 아래에 깔려 모서리는 테두리 면이 덮는다.
     구멍이 레터박스와 좌우 띠를 잘라 낸 그림의 비율(fillLayout)이라 그림 전체가 보인다. 그림을 확대하지 않는다(확대하면 가장자리가 잘린다). 그림을 받기 전에는 그리지 않는다.
     radius: 구멍 모서리 반지름(px, 테두리가 자리를 잡기 전에도 그림 모서리가 구멍 모서리와 같게). from: 그림이 자라 나올 자리(스테이지 좌표의 정사각형 칸과 모서리 반지름). 처음 놓일 때만 읽는다 -->
<template>
  <div v-if="shown" class="absolute overflow-hidden" :class="{ grow: from && !still }" :style="[{ left: `${box.x - PAD}px`, top: `${box.y - PAD}px`, width: `${box.w + 2 * PAD}px`, height: `${box.h + 2 * PAD}px`, borderRadius: `${radius + PAD}px` }, growStyle]" aria-hidden="true">
    <div class="absolute fill-art" :class="{ still, grown: from }" :style="cover">
      <img :src="shown.src" alt="" class="absolute max-w-none" :style="cropStyle(shown, false)" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { artOf, cropStyle, type Art } from "./stage-art.ts";
import { useShareArt } from "../../utils/big-art.ts";
import type { Box } from "./stage-layout.ts";

const props = defineProps<{ art: string; box: Box; radius: number; still: boolean; from?: (Box & { r: number }) | null }>();

/** 구멍 둘레로 더 덮는 폭(px). 구멍 가장자리의 반올림 오차로 바탕이 비치지 않을 만큼만 둔다(넓히면 그만큼 그림 가장자리가 잘린다) */
const PAD = 2;
const pic = ref<Art | null>(null);
const shareArt = useShareArt();
// 공유 메뉴의 장에서 내보낼 이미지에 넣지 못한 그림은 깔지 않는다
const shown = computed(() => (pic.value && shareArt(pic.value.src) ? pic.value : null));
watch(
  () => props.art,
  async (url) => {
    pic.value = null;
    const got = await artOf(url);
    if (props.art === url) pic.value = got;
  },
  { immediate: true },
);
// 자라 나오기: 덮은 판의 가운데 정사각형이 그 칸에서 시작해 판 전체로 펴진다
const from = props.from ?? null;
const growStyle = computed(() => {
  if (!from) return {};
  const w = props.box.w + 2 * PAD;
  const h = props.box.h + 2 * PAD;
  const side = Math.min(w, h);
  const s = from.w / side;
  return { "--gx": `${from.x + from.w / 2 - (props.box.x + props.box.w / 2)}px`, "--gy": `${from.y + from.h / 2 - (props.box.y + props.box.h / 2)}px`, "--gs": `${s}`, "--gl": `${(w - side) / 2}px`, "--gt": `${(h - side) / 2}px`, "--gr": `${from.r / s}px` };
});
// 덮기: 그림 비율을 지킨 채 넓힌 구멍을 빈틈없이 덮는 크기, 가운데 맞춤
const cover = computed(() => {
  const a = pic.value?.aspect ?? 1;
  const w = props.box.w + 2 * PAD;
  const h = props.box.h + 2 * PAD;
  const [cw, ch] = w / h > a ? [w, w / a] : [h * a, h];
  return { left: `${(w - cw) / 2}px`, top: `${(h - ch) / 2}px`, width: `${cw}px`, height: `${ch}px` };
});
</script>

<style scoped>
.fill-art {
  animation: stage-fill-in 900ms cubic-bezier(0.16, 1, 0.3, 1) both;
}
.fill-art.grown {
  animation: none;
}
.grow {
  animation: stage-fill-grow 760ms cubic-bezier(0.5, 0, 0.15, 1) both;
}
@keyframes stage-fill-grow {
  from {
    transform: translate(var(--gx), var(--gy)) scale(var(--gs));
    clip-path: inset(var(--gt) var(--gl) round var(--gr));
  }
  to {
    clip-path: inset(0 round 0);
  }
}
.fill-art.still {
  animation: none;
}
@keyframes stage-fill-in {
  from {
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .grow,
  .fill-art {
    animation: none;
  }
}
</style>
