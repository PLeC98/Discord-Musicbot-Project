<!-- 리캡 이야기의 장르(또는 연대) 쪽. 뜸에는 "가장 많이 들은 장르는"까지만 보여 주고, 공개되면 답이 튀어나오며 몫에 따라 두께가 다른 층이 위에서 차례로 떨어져 쌓인다.
     맨 위 1위 층은 색이 뒤집혀 두드러진다. 알 수 없음은 빼고 아는 것끼리 몫을 낸다. 연대 카드가 붙어 있으면(also) 그 아래에 연대가 몫대로 나뉜 띠 한 줄로 이어진다.
     층과 띠는 M3E 이어 붙은 버튼 묶음의 모양(칸 사이 2px, 바깥 끝은 크게, 안쪽 모서리는 작게)이다 -->
<template>
  <div class="flex flex-col gap-6">
    <h2 class="text-4xl font-round font-semibold leading-tight text-balance" data-tease>
      <StoryWords :text="card.kind === 'genres' ? S.bars.genres : S.bars.decades" />
      <span class="story-pop inline-block ms-[0.3em]" style="--i: 2">{{ layers[0]?.label }}</span>
    </h2>
    <ol class="flex flex-col gap-0.5" :class="also ? 'h-64 @sm/stage:h-72' : 'h-80 @sm/stage:h-96'">
      <li v-for="(layer, i) in layers" :key="layer.key" class="layer-drop min-h-10 px-4 flex items-center justify-between gap-3 text-base font-semibold" :class="[i === 0 ? 'bg-on-primary-container text-primary-container text-xl' : 'story-fill-15', connected(i, layers.length, 'y')]" :style="{ '--i': 3 + i, flexGrow: layer.grow }">
        <span class="truncate">{{ layer.label }}</span
        ><span class="nums shrink-0">{{ layer.text }}</span>
      </li>
    </ol>
    <div v-if="also" class="story-rise flex flex-col gap-2" :style="{ '--i': 4 + layers.length }">
      <p class="text-base font-semibold">{{ S.bars.decadesAlso(alsoTop) }}</p>
      <div class="flex h-9 gap-0.5" aria-hidden="true">
        <span v-for="(d, i) in also" :key="d.key" class="min-w-0 flex items-center px-2 text-xs font-semibold truncate" :class="[d.top ? 'bg-on-primary-container text-primary-container' : 'story-fill-15', connected(i, also.length, 'x')]" :style="{ flexGrow: d.grow }">{{ d.grow >= ALSO_LABEL_MIN ? d.label : "" }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import StoryWords from "./StoryWords.vue";
import { percentText } from "../utils/stats-format.ts";
import type { CardOf, RecapCard } from "../../../src/rules/listening-recap.ts";
import type { CoveredShares } from "../../../src/rules/listening-stats.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;

/** card: 장르나 연대 카드, also: 장르 쪽에 붙은 연대 카드 */
const props = defineProps<{ card: Extract<RecapCard, { kind: "genres" | "decades" }>; also?: CardOf<"decades"> }>();

/** 층 수(무대를 넘기지 않게). 그 아래 장르는 이야기에 보이지 않는다 */
const LAYERS = 5;
/** 연대 띠에서 이름을 쓰는 가장 작은 몫(그보다 좁으면 이름 없이) */
const ALSO_LABEL_MIN = 0.12;

/** top: 가장 많이 들은 것 */
type Layer = { key: string; label: string; grow: number; text: string; top: boolean };
// 몫 목록을 층으로. 이야기에서는 알 수 없음을 빼고 아는 것끼리 몫을 낸다(통계 화면은 알 수 없음까지 보인다).
// 두께는 보이는 층끼리 나눈다(flex-grow 합이 1보다 작으면 남는 자리를 다 채우지 않는다).
// 많이 들은 차례로 max개를 고른다. 연대 몫은 통계에서 연대 차례로 오므로 앞의 것이 가장 많은 것이 아니다. byTime이면 고른 것을 연대 차례로 다시 늘어놓는다(띠)
function layersOf(kind: "genres" | "decades", shares: CoveredShares, max: number, byTime = false): Layer[] {
  const known = shares.shares.filter((s) => s.heardMs > 0).map((s) => ({ key: s.key, label: kind === "genres" ? (text.bot.recapCard.genres[s.key] ?? s.key) : text.listeningStats.facets.decade(s.key), ms: s.heardMs }));
  const list = [...known].sort((a, b) => b.ms - a.ms).slice(0, max);
  const total = known.reduce((n, s) => n + s.ms, 0) || 1;
  const shown = list.reduce((n, s) => n + s.ms, 0) || 1;
  const layers = list.map((s, i) => ({ key: s.key, label: s.label, grow: s.ms / shown, text: percentText(s.ms / total), top: i === 0 }));
  return byTime ? [...layers].sort((a, b) => Number(a.key) - Number(b.key)) : layers;
}
// M3E 이어 붙은 묶음의 모양: 칸 사이 2px, 바깥 끝은 둥글게, 안쪽 모서리는 8px. axis는 이어지는 방향
const connected = (i: number, count: number, axis: "x" | "y") => {
  // 바깥 끝은 높이의 절반을 숫자로 적는다(rounded-full과 섞으면 반대쪽 작은 모서리가 0이 된다). 띠 높이 36px, 층의 가장 낮은 높이 40px 기준
  if (count === 1) return axis === "x" ? "rounded-[18px]" : "rounded-[20px]";
  if (axis === "x") return i === 0 ? "rounded-l-[18px] rounded-r-sm" : i === count - 1 ? "rounded-r-[18px] rounded-l-sm" : "rounded-sm";
  return i === 0 ? "rounded-t-[20px] rounded-b-sm" : i === count - 1 ? "rounded-b-[20px] rounded-t-sm" : "rounded-sm";
};
const layers = computed(() => layersOf(props.card.kind, props.card.shares, LAYERS));
const also = computed(() => (props.also ? layersOf("decades", props.also.shares, LAYERS, true) : null));
const alsoTop = computed(() => also.value?.find((d) => d.top)?.label ?? "");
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
@media (prefers-reduced-motion: reduce) {
  .layer-drop {
    transition-delay: 0s;
    transition-duration: 1ms;
  }
}
</style>
