<!-- 리캡 이야기의 장르, 연대 쪽: 몫만큼 두께가 다른 층이 위에서 차례로 떨어져 쌓인다. 맨 위 1위 층은 색을 뒤집어 두드러지고, 알 수 없음은 테두리만 -->
<template>
  <div class="flex flex-col gap-6">
    <h2 class="text-4xl font-round font-semibold leading-tight text-balance" data-tease><StoryWords :text="headline" /></h2>
    <ol class="h-80 @sm/stage:h-96 flex flex-col gap-1">
      <li v-for="(layer, i) in layers" :key="layer.key" class="layer-drop min-h-10 px-4 rounded-xl flex items-center justify-between gap-3 text-base font-semibold" :class="i === 0 ? 'bg-on-primary-container text-primary-container text-xl' : layer.muted ? 'border-2 border-dashed border-current/40' : 'bg-current/15'" :style="{ '--i': 2 + i, flexGrow: layer.grow }">
        <span class="truncate">{{ layer.label }}</span
        ><span class="nums shrink-0">{{ layer.text }}</span>
      </li>
    </ol>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import StoryWords from "./StoryWords.vue";
import { percentText } from "../utils/stats-format.ts";
import type { RecapCard } from "../../../src/rules/listening-recap.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;

/** card: 장르나 연대 카드 */
const props = defineProps<{ card: Extract<RecapCard, { kind: "genres" | "decades" }> }>();

/** 층 수(무대를 넘기지 않게). 나머지는 알 수 없음과 함께 맨 아래에 */
const LAYERS = 5;

const layers = computed(() => {
  const c = props.card;
  const known = c.shares.shares.filter((s) => s.heardMs > 0).map((s) => ({ key: s.key, label: c.kind === "genres" ? (text.listeningStats.facets.genres[s.key] ?? s.key) : text.listeningStats.facets.decade(s.key), ms: s.heardMs, muted: false }));
  const list = [...known.slice(0, LAYERS), ...(c.shares.unknownMs > 0 ? [{ key: "", label: text.listeningStats.facets.unknown, ms: c.shares.unknownMs, muted: true }] : [])];
  const total = [...known, ...(c.shares.unknownMs > 0 ? [{ ms: c.shares.unknownMs }] : [])].reduce((n, s) => n + s.ms, 0) || 1;
  // 두께는 보이는 층끼리 나눈다(flex-grow 합이 1보다 작으면 남는 자리를 다 채우지 않는다)
  const shown = list.reduce((n, s) => n + s.ms, 0) || 1;
  return list.map((s) => ({ key: s.key, label: s.label, grow: s.ms / shown, text: percentText(s.ms / total), muted: s.muted }));
});
const headline = computed(() => {
  const top = layers.value.find((l) => !l.muted)?.label ?? "";
  return props.card.kind === "genres" ? S.bars.genres(top) : S.bars.decades(top);
});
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
