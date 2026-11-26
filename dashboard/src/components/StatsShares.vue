<!--
  출처와 종류: 출처(재생한 플랫폼, Spotify 링크, 인터넷 라디오)와 종류(곡, 라이브, 라디오, 파일)의 들은 시간 비율, 자동재생으로 들은 비율.
  누적 막대 하나로 그리고 아래에 이름, 비율, 시간을 적는다(색만으로 구분하지 않는다). 출처는 서비스의 대표 색, 종류는 검증된 고정 색(style.css)
-->
<template>
  <BaseCard icon="insights" :title="T.title">
    <div class="flex flex-col gap-4">
      <section v-for="group in groups" :key="group.title" class="flex flex-col gap-2">
        <h3 class="text-xs font-medium text-on-surface-variant">{{ group.title }}</h3>
        <div class="flex h-3 gap-0.5 overflow-hidden rounded-xs" aria-hidden="true">
          <span v-for="one in group.rows" :key="one.key" class="h-full first:rounded-l-xs last:rounded-r-xs" :style="{ flexGrow: one.ms, flexBasis: 0, backgroundColor: one.color }" v-tooltip="`${one.label} ${one.text}`"></span>
        </div>
        <ul class="grid grid-cols-1 @md/card:grid-cols-2 gap-x-4 gap-y-1">
          <li v-for="one in group.rows" :key="one.key" class="flex items-center gap-2 min-w-0 text-xs">
            <span class="size-2 shrink-0 rounded-[50%]" :style="{ backgroundColor: one.color }"></span>
            <span class="flex-1 truncate text-on-surface">{{ one.label }}</span>
            <span class="shrink-0 text-on-surface-variant nums">{{ one.text }}</span>
          </li>
        </ul>
      </section>
      <section class="flex flex-col gap-2">
        <div class="flex items-center gap-2 text-xs">
          <span class="flex-1 font-medium text-on-surface-variant">{{ T.autoplay }}</span>
          <span class="text-on-surface nums">{{ autoplay.text }}</span>
        </div>
        <div class="h-2 rounded-xs bg-surface-container-highest overflow-hidden" aria-hidden="true">
          <div class="h-full rounded-xs bg-tertiary" :style="{ width: `${autoplay.share * 100}%` }"></div>
        </div>
      </section>
    </div>
  </BaseCard>
</template>

<script setup lang="ts">
import { computed } from "vue";
import BaseCard from "./BaseCard.vue";
import { platformColor } from "../utils/platform-color.ts";
import { heardText, percentText } from "../utils/stats-format.ts";
import type { Share } from "../../../src/rules/listening-stats.ts";
import { text } from "../text/index.ts";
const T = text.listeningStats.shares;

const props = defineProps<{ sources: Share[]; kinds: Share[]; autoplayMs: number; heardMs: number }>();

// 출처의 색. Spotify 링크는 Spotify 색, 인터넷 라디오는 고정 보라색(서비스 색과 겹치지 않게)
function sourceColor(key: string) {
  if (key === "spotify-link") return platformColor("spotify");
  if (key === "radio") return "var(--store-vendor)";
  return platformColor(key);
}
// 종류의 색: 저장공간, 사용량 막대와 같은 검증된 네 색
const KIND_COLORS: Record<string, string> = { track: "var(--usage-input)", live: "var(--usage-cached)", radio: "var(--usage-output)", file: "var(--store-vendor)" };

const rowsOf = (list: Share[], label: (key: string) => string, color: (key: string) => string) => {
  const total = list.reduce((n, one) => n + one.heardMs, 0) || 1;
  return list.filter((one) => one.heardMs > 0).map((one) => ({ key: one.key, ms: one.heardMs, label: label(one.key), color: color(one.key), text: text.listeningStats.shares.share(percentText(one.heardMs / total), heardText(one.heardMs)) }));
};

const groups = computed(() => [
  { title: T.sourcesTitle, rows: rowsOf(props.sources, (key) => T.sources[key] ?? text.bot.labels.platform(key), sourceColor) },
  {
    title: T.kindsTitle,
    rows: rowsOf(
      props.kinds,
      (key) => T.kinds[key] ?? key,
      (key) => KIND_COLORS[key] ?? "var(--md-outline)",
    ),
  },
]);

const autoplay = computed(() => {
  const share = props.heardMs ? props.autoplayMs / props.heardMs : 0;
  return { share, text: T.share(percentText(share), heardText(props.autoplayMs)) };
});
</script>
