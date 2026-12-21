<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 요약 카드 묶음의 1위 셋 카드: 1위 가수, 곡, 장르의 그림을 위에 겹쳐 모으고(첫 항목이 가운데 크게) 아래에 한 줄씩 라벨, 이름, 사실 -->
<template>
  <SummaryFrame :paint="paint" :title="title" :when="when" :ongoing="ongoing" :brand="brand" :brand-art="brandArt" :label="label" :play="play">
    <template #default="{ u, box, line }">
      <div v-for="(one, i) in pile" :key="`a${i}`" class="sf-pop absolute" :style="{ ...box(ringed(one)), '--i': 3 + i, '--to': `rotate(${one.turn}deg)` }">
        <!-- data-bone="cover": 공유 메뉴의 스켈레톤도 이 테두리로 아래 뼈대를 가린다 -->
        <svg data-bone="cover" class="absolute inset-0 size-full overflow-visible" :viewBox="`0 0 ${one.size + RING * 2} ${one.size + RING * 2}`"><path :d="pathOf(radiiOf(one.shape), one.size + RING * 2, 0)" fill="var(--p-field)" /></svg>
        <ShapedArt :src="one.art" :shape="one.shape" measure :icon="one.icon" :icon-size="48" class="absolute" :style="{ left: u(RING), top: u(RING), width: u(one.size), height: u(one.size), '--art-under': paint.empty, color: paint.emptyMark }" />
      </div>
      <template v-for="(row, i) in rows" :key="`r${i}`">
        <div class="sf-wipe absolute" :style="{ ...box(row.panel), '--r': u(PANEL_RADIUS), borderRadius: u(PANEL_RADIUS), background: 'var(--p-panel)', '--i': 7 + i }"></div>
        <div class="sf-slide absolute" :style="{ ...box(row.art), '--i': 8 + i }">
          <ShapedArt :src="items[i]?.art ?? null" :shape="SHAPE[items[i]!.kind]" :icon="ICON[items[i]!.kind]" :icon-size="40" measure class="size-full" :style="{ '--art-under': paint.empty, color: paint.emptyMark }" />
        </div>
        <p class="sf-slide absolute truncate font-round font-semibold" :style="{ ...line(row.label), color: 'var(--p-panel-soft)', '--i': 8 + i }">{{ texts[i]?.label }}</p>
        <p class="sf-slide absolute truncate text-right font-round font-semibold" :style="{ ...line(row.fact), color: 'var(--p-panel-hot)', '--i': 8 + i }">{{ texts[i]?.fact }}</p>
        <p class="sf-slide absolute truncate font-round font-semibold" :style="{ ...line(row.name), color: 'var(--p-on-panel)', '--i': 9 + i }">{{ texts[i]?.name }}</p>
        <p v-if="texts[i]?.sub" class="sf-slide absolute truncate font-medium" :style="{ ...line(row.sub), color: 'var(--p-panel-soft)', '--i': 9 + i }">{{ texts[i]?.sub }}</p>
      </template>
    </template>
  </SummaryFrame>
</template>

<script setup lang="ts">
import { computed } from "vue";
import SummaryFrame from "./SummaryFrame.vue";
import ShapedArt from "../../components/ShapedArt.vue";
import { pathOf, radiiOf, type ShapeName } from "../../../../src/rules/recap-shapes.ts";
import type { CardPaint } from "../../../../src/rules/palette.ts";
import type { Box } from "../../../../src/rules/recap-card-layout.ts";
import { text } from "../../text/index.ts";
import { formatNumber } from "../../utils/locale.ts";
import type { TopItem } from "../../utils/summary-cards.ts";
const SC = text.recapStory.summary;
const T = text.bot.recapCard;

/** items: 1위 셋(가수, 곡, 장르 순서로 있는 것만), periodKind: 기간 종류(라벨의 이번 달, 이번 분기, 올해). 나머지는 SummaryFrame과 같다 */
const props = defineProps<{ items: TopItem[]; periodKind: "month" | "quarter" | "year"; paint: CardPaint; title: string; when: string; ongoing: boolean; brand: string | null; brandArt: string | null; play: boolean }>();

const SHAPE: Record<TopItem["kind"], ShapeName> = { artist: "circle", song: "square", genre: "cookie9" };
const ICON = { artist: "person", song: "music_note", genre: "music_note" } as const;
/** 그림 둘레의 배경색 테두리, 목록 패널의 모서리 반지름(카드 px) */
const RING = 14;
const PANEL_RADIUS = 44;
// 위 그림 더미: 첫 항목은 가운데에 크게, 둘째는 왼쪽 아래, 셋째는 오른쪽 아래에 기울여 겹친다(카드 px, 회전은 도)
const SLOTS = [
  { x: 270, y: 300, size: 540, turn: 0 },
  { x: 92, y: 640, size: 330, turn: -8 },
  { x: 660, y: 660, size: 310, turn: 9 },
];
// 아래 줄: 패널 높이와 사이, 줄이 끝나는 자리(서명 위)
const ROW_H = 212;
const ROW_GAP = 22;
const ROWS_END = 1784;

/** 줄이 셋일 때 첫 줄의 위(카드 px). 줄이 적으면 남는 높이의 절반만큼 그림 더미를 내려 가운데에 둔다 */
const FULL_TOP = ROWS_END - 3 * ROW_H - 2 * ROW_GAP;
const rowsTop = computed(() => ROWS_END - props.items.length * ROW_H - (props.items.length - 1) * ROW_GAP);
// 그림이 있는 항목이 앞자리(가운데 큰 자리)를 먼저 갖는다. 아래 줄의 순서는 그대로 둔다
const pile = computed(() =>
  [...props.items.filter((it) => it.art), ...props.items.filter((it) => !it.art)]
    .map((it, i) => ({ ...SLOTS[i]!, y: SLOTS[i]!.y + (rowsTop.value - FULL_TOP) / 2, shape: SHAPE[it.kind], icon: ICON[it.kind], art: it.art }))
    // 큰 그림이 위에 오게 뒤에서부터 그린다
    .reverse(),
);
const ringed = (one: { x: number; y: number; size: number }): Box => ({ x: one.x - RING, y: one.y - RING, w: one.size + RING * 2, h: one.size + RING * 2 });

const rows = computed(() => {
  return props.items.map((_, i) => {
    const y = rowsTop.value + i * (ROW_H + ROW_GAP);
    const art = { x: 64 + 30, y: y + 30, w: ROW_H - 60, h: ROW_H - 60 };
    const textX = art.x + art.w + 32;
    const textW = 1016 - 32 - textX;
    return {
      panel: { x: 64, y, w: 952, h: ROW_H },
      art,
      label: { x: textX, y: y + 64, w: textW * 0.6, size: 30 },
      fact: { x: 1016 - 32, y: y + 64, w: textW * 0.4, size: 30, end: true },
      name: { x: textX, y: y + 130, w: textW, size: 54 },
      sub: { x: textX, y: y + 180, w: textW, size: 30 },
    };
  });
});

const pct = (share: number) => `${Math.max(1, Math.round(share * 100))}%`;
const texts = computed(() =>
  props.items.map((it) => {
    const name = it.kind === "genre" ? (T.genres[it.name as keyof typeof T.genres] ?? it.name) : it.kind === "song" ? text.bot.labels.songTitle(it.name) : it.name;
    const fact = it.plays !== null ? T.times(formatNumber(it.plays)) : it.share !== null ? SC.shareOf(pct(it.share)) : "";
    const sub = it.kind === "genre" && it.sub ? SC.genreSong(text.bot.labels.songTitle(it.sub)) : it.sub;
    return { label: SC.top(props.periodKind, it.kind), name, fact, sub };
  }),
);
const label = computed(() => [props.title, props.when, ...texts.value.map((t) => `${t.label} ${t.name} ${t.fact}`)].join(", "));
</script>
