<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 장르(또는 연대) 페이지. 티저에는 "가장 많이 들은 장르는"까지만 보여 주고, 공개되면 답이 튀어나오며 비율에 따라 두께가 다른 층이 위에서 차례로 떨어져 쌓인다.
     맨 위 1위 층은 색이 뒤집혀 두드러진다. 알 수 없음은 빼고 아는 것끼리 비율을 낸다. 층은 M3E 이어 붙은 버튼 묶음의 모양(칸 사이 2px, 바깥 끝은 크게, 안쪽 모서리는 작게)이다.
     연대 카드가 붙어 있으면(also) 그 아래에 연대순으로 같은 너비의 막대가 비율만큼 아래에서 위로 자란다. 칸 너비가 같아 비율이 작은 연대도 이름표가 보인다 -->
<template>
  <div class="flex flex-col gap-6">
    <h2 class="text-4xl font-round font-semibold leading-tight text-balance" data-tease>
      <StoryWords :text="card.kind === 'genres' ? S.bars.genres : S.bars.decades" />
      <span class="story-pop inline-block ms-[0.3em]" style="--i: 2">{{ layers[0]?.label }}</span>
    </h2>
    <ol class="flex flex-col gap-0.5" :class="also ? 'h-56 @sm/stage:h-64' : 'h-80 @sm/stage:h-96'">
      <li v-for="(layer, i) in layers" :key="layer.key" class="layer-drop min-h-10 px-4 flex items-center justify-between gap-3 text-base font-semibold" :class="[i === 0 ? 'bg-on-primary-container text-primary-container text-xl' : 'story-fill-15', connected(i, layers.length)]" :style="{ '--i': 3 + i, flexGrow: layer.grow }">
        <span class="truncate">{{ layer.label }}</span><span class="nums shrink-0">{{ layer.text }}</span>
      </li>
    </ol>
    <div v-if="also" class="story-rise flex flex-col gap-2" :style="{ '--i': 4 + layers.length }">
      <p class="text-base font-semibold">{{ S.bars.decadesAlso(alsoTop) }}</p>
      <ol ref="decadeBox" class="grid" :class="also.length > 8 ? 'gap-0.5' : 'gap-1'" :style="{ gridTemplateColumns: `repeat(${also.length}, minmax(0, 1fr))`, paddingLeft: `${tags.pad}px` }" aria-hidden="true">
        <li v-for="(d, i) in also" :key="d.key" class="min-w-0 flex flex-col">
          <div class="h-12 flex items-end">
            <span class="decade-grow w-full rounded-t-lg rounded-b-sm" :class="d.top ? 'bg-on-primary-container' : 'story-fill-15'" :style="{ height: `${Math.max(d.peak, ALSO_FLOOR) * 100}%`, '--i': 5 + layers.length + i }"></span>
          </div>
          <div class="relative" :style="{ height: `${tags.height}px` }">
            <span data-decade-tag class="absolute top-1.5 right-1/2 text-xs whitespace-nowrap" :class="[d.top ? 'font-bold' : 'font-medium', i % tags.every && !d.top && 'invisible']" :style="tagStyle">{{ d.label }}</span>
          </div>
        </li>
      </ol>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useResizeObserver } from "@vueuse/core";
import { computed, ref, watch } from "vue";
import StoryWords from "./StoryWords.vue";
import { percentText } from "../utils/stats-format.ts";
import type { CardOf, RecapCard } from "../../../src/rules/listening-recap.ts";
import type { CoveredShares } from "../../../src/rules/listening-stats.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;

/** card: 장르나 연대 카드, also: 장르 페이지에 붙은 연대 카드 */
const props = defineProps<{ card: Extract<RecapCard, { kind: "genres" | "decades" }>; also?: CardOf<"decades"> }>();

/** 층 수(스테이지를 넘기지 않게). 그 아래 장르는 이야기에 보이지 않는다 */
const LAYERS = 5;
/** 연대 막대의 최대 개수. 넘으면 많이 들은 순으로 추린다 */
const DECADES_MAX = 16;
/** 연대 막대의 최소 높이(가장 많은 연대의 막대 대비 비율). 비율이 아주 작은 연대도 막대가 보인다 */
const ALSO_FLOOR = 0.08;

/** grow: 보이는 항목끼리 나눈 비율, peak: 가장 많은 항목 대비 비율, top: 가장 많이 들은 항목 */
type Layer = { key: string; label: string; grow: number; peak: number; text: string; top: boolean };
// 비율 목록을 층으로. 이야기에서는 알 수 없음을 빼고 아는 것끼리 비율을 낸다(통계 화면은 알 수 없음까지 표시한다).
// 두께는 보이는 층끼리 나눈다(flex-grow 합이 1보다 작으면 남는 자리를 다 채우지 않는다).
// 많이 들은 차례로 max개를 고른다. 연대 비율은 통계에서 연대 차례로 오므로 앞의 것이 가장 많은 것이 아니다. byTime이면 고른 것을 연대 차례로 다시 늘어놓는다(연대 막대)
function layersOf(kind: "genres" | "decades", shares: CoveredShares, max: number, byTime = false): Layer[] {
  const known = shares.shares.filter((s) => s.heardMs > 0).map((s) => ({ key: s.key, label: kind === "genres" ? (text.bot.recapCard.genres[s.key] ?? s.key) : text.listeningStats.facets.decade(s.key), ms: s.heardMs }));
  const list = [...known].sort((a, b) => b.ms - a.ms).slice(0, max);
  const total = known.reduce((n, s) => n + s.ms, 0) || 1;
  const shown = list.reduce((n, s) => n + s.ms, 0) || 1;
  const most = list[0]?.ms || 1;
  const layers = list.map((s, i) => ({ key: s.key, label: s.label, grow: s.ms / shown, peak: s.ms / most, text: percentText(s.ms / total), top: i === 0 }));
  return byTime ? [...layers].sort((a, b) => Number(a.key) - Number(b.key)) : layers;
}
// M3E 이어 붙은 묶음의 모양: 칸 사이 2px, 바깥 끝은 둥글게, 안쪽 모서리는 작게
const connected = (i: number, count: number) => {
  // 바깥 끝은 층의 가장 낮은 높이 40px의 절반을 숫자로 적는다(rounded-full과 섞으면 반대쪽 작은 모서리가 0이 된다)
  if (count === 1) return "rounded-[20px]";
  return i === 0 ? "rounded-t-[20px] rounded-b-sm" : i === count - 1 ? "rounded-b-[20px] rounded-t-sm" : "rounded-sm";
};
const layers = computed(() => layersOf(props.card.kind, props.card.shares, LAYERS));
const also = computed(() => (props.also ? layersOf("decades", props.also.shares, DECADES_MAX, true) : null));
const alsoTop = computed(() => also.value?.find((d) => d.top)?.label ?? "");

// 연대 이름표: 언어와 연대 수에 따라 이름이 칸보다 넓으면 45도, 그래도 이웃과 겹치면 세워 쓰고, 세워도 겹치면 몇 칸 걸러 쓴다(1위는 늘 쓴다).
// 이름 길이는 언어와 글꼴에 따라 달라, 실제 그려진 너비를 잰다. tilt: 기울기(도), every: 몇 칸마다 쓰나, height: 이름표 영역의 높이(px), pad: 기울어진 이름이 들어갈 묶음 왼쪽 여백(px)
const decadeBox = ref<HTMLElement | null>(null);
const tags = ref({ tilt: 0, every: 1, height: 22, pad: 0 });
const TAG_TOP = 6; // 이름표 위 여백(px, top-1.5)
const TAG_ROOM = 4; // 가로로 쓸 때 이름 양옆에 남길 여유의 합(px)
function fitTags() {
  const box = decadeBox.value;
  const list = box ? [...box.querySelectorAll<HTMLElement>("[data-decade-tag]")] : [];
  if (!box || !list.length) return;
  const cs = getComputedStyle(box);
  const n = list.length;
  // 비워 둔 왼쪽 여백을 빼고 잰다(여백을 바꿀 때마다 판정이 흔들리지 않게)
  const room = box.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.columnGap) || 0) * (n - 1);
  const widest = Math.max(...list.map((t) => t.offsetWidth));
  const line = list[0]?.offsetHeight ?? 16;
  const flat = room / n;
  if (flat <= 0) return;
  // 45도로 기울어진 이름이 맨 왼쪽 칸 가운데에서 왼쪽으로 뻗는 길이. 그만큼 묶음 왼쪽을 비우면 칸이 좁아져 다시 한 번 잰다
  const spillAt = (col: number) => Math.max(0, Math.ceil((widest + line / 2) * Math.SQRT1_2 - col / 2));
  const pad = spillAt((room - spillAt(flat)) / n);
  const slant = (room - pad) / n;
  let next: typeof tags.value;
  if (widest + TAG_ROOM <= flat) next = { tilt: 0, every: 1, height: line + TAG_TOP, pad: 0 };
  // 45도로 기울어진 이웃 이름 사이의 거리(선과 선 사이)는 칸 너비 × sin 45도
  else if (slant * Math.SQRT1_2 >= line) next = { tilt: 45, every: 1, height: Math.ceil((widest + line) * Math.SQRT1_2) + TAG_TOP, pad };
  else next = { tilt: 90, every: Math.ceil(line / flat), height: Math.ceil(widest) + TAG_TOP, pad: 0 };
  const now = tags.value;
  if (next.tilt !== now.tilt || next.every !== now.every || next.height !== now.height || next.pad !== now.pad) tags.value = next;
}
useResizeObserver(decadeBox, fitTags);
watch(also, fitTags, { flush: "post" });
void document.fonts.ready.then(fitTags);
// 기울어진 이름표는 오른쪽 끝이 칸 가운데에 닿고 왼쪽 아래로 내려간다
const tagStyle = computed(() => (tags.value.tilt ? { transformOrigin: "100% 50%", transform: `rotate(-${tags.value.tilt}deg)` } : { transform: "translateX(50%)" }));
</script>

<style scoped>
/* 층이 위에서 떨어져 내려앉는다(조금 튀며) */
.layer-drop {
  opacity: 0;
  transform: translateY(-120%);
  transition:
    transform 620ms var(--ease-spring-fast) calc(var(--i, 0) * 110ms),
    opacity 200ms var(--ease-effects) calc(var(--i, 0) * 110ms);
}
[data-in] .layer-drop {
  opacity: 1;
  transform: none;
}
/* 연대 막대가 바닥에서 자란다 */
.decade-grow {
  transform: scaleY(0);
  transform-origin: bottom;
  transition: transform 620ms var(--ease-spring) calc(var(--i, 0) * 80ms);
}
[data-in] .decade-grow {
  transform: none;
}
@media (prefers-reduced-motion: reduce) {
  .layer-drop,
  .decade-grow {
    transition-delay: 0s;
    transition-duration: 1ms;
  }
}
</style>
