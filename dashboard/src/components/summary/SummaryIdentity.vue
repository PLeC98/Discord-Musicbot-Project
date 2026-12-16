<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 요약 카드 묶음의 정체성 카드: 쿠키 받침판 위 프로필(내 아바타나 서버 아이콘), 듣는 습관의 이름을 크게, 아래 숫자 칸(두 칸씩 한 줄) -->
<template>
  <SummaryFrame :paint="paint" :title="title" :when="when" :ongoing="ongoing" :brand="brand" :brand-art="brandArt" :label="label" :play="play">
    <template #default="{ u, box, line }">
      <div class="sf-spin absolute" :style="{ ...box(PLATE), '--i': 3 }">
        <svg class="size-full overflow-visible" viewBox="0 0 100 100"><path :d="platePath" fill="var(--p-hot)" /></svg>
      </div>
      <div class="sf-open absolute" :style="{ ...box(FACE), '--r': u(FACE.w / 2), '--i': 4 }">
        <ShapedArt :src="face" shape="circle" :icon="guild ? 'music_note' : 'person'" :icon-size="96" class="size-full" :style="{ '--art-under': paint.empty, color: paint.emptyMark }" />
      </div>
      <div class="absolute flex justify-center" :style="{ left: u(540), top: u(habitY - HABIT_ABOVE), width: 0 }">
        <p class="sf-pop flex shrink-0 items-center gap-[calc(var(--card-u)*12)] rounded-full font-round font-semibold whitespace-nowrap" :style="{ height: u(60), maxWidth: u(900), fontSize: u(32), padding: `0 ${u(30)}`, background: 'var(--p-ink)', color: 'var(--p-field)', '--i': 5 }">
          <span class="flex [&>.symbol]:text-[1.1em]!"><Icon name="headphones" /></span><span class="truncate">{{ habit?.label ?? SC.leaning }}</span>
        </p>
      </div>
      <p v-fit class="sf-rise absolute overflow-hidden whitespace-nowrap text-center font-round font-semibold" :style="{ ...line({ x: 540, y: habitY, w: 952, size: 96, center: true }), color: 'var(--p-ink)', '--i': 6 }">
        <span class="inline-block origin-bottom scale-(--fit)">{{ habit?.name ?? leaning }}</span>
      </p>
      <template v-for="(at, i) in cells" :key="`s${i}`">
        <div class="sf-pop absolute" :style="{ ...box(at.box), borderRadius: u(44), background: 'var(--p-panel)', '--i': 7 + i }"></div>
        <p class="sf-pop absolute truncate font-medium" :style="{ ...line(at.label), color: 'var(--p-panel-soft)', '--i': 7 + i }">{{ shown[i]?.label }}</p>
        <p v-fit class="sf-pop absolute overflow-hidden whitespace-nowrap font-round font-semibold" :style="{ ...line(at.value), color: 'var(--p-on-panel)', '--i': 7 + i }">
          <span class="inline-flex items-baseline origin-bottom-left scale-(--fit)"
            ><RollNumber v-if="shown[i]?.roll" :value="shown[i]?.value ?? 0" :ms="1100" :run="play" /><span v-else>{{ shown[i]?.value }}</span
            ><span class="ml-[calc(var(--card-u)*8)]" :style="{ fontSize: u(at.value.size * 0.42) }">{{ shown[i]?.unit }}</span></span
          >
        </p>
        <p v-if="shown[i]?.sub" class="sf-pop absolute truncate text-right font-medium" :style="{ ...line(at.sub), color: 'var(--p-panel-soft)', '--i': 8 + i }">{{ shown[i]?.sub }}</p>
      </template>
    </template>
  </SummaryFrame>
</template>

<script setup lang="ts">
import { computed, type Directive } from "vue";
import SummaryFrame from "./SummaryFrame.vue";
import Icon from "../../components/BaseIcon.vue";
import ShapedArt from "../../components/ShapedArt.vue";
import RollNumber from "../../components/RollNumber.vue";
import { formatNumber } from "../../utils/locale.ts";
import type { CardPaint } from "../../../../src/rules/palette.ts";
import { pathOf, radiiOf } from "../../../../src/rules/recap-shapes.ts";
import type { IdentityStat } from "../../utils/summary-cards.ts";
import { text } from "../../text/index.ts";
const SC = text.recapStory.summary;

/**
 * face: 프로필 이미지(내 아바타나 서버 아이콘), guild: 서버 리캡(이미지가 없을 때의 아이콘), stats: 숫자 칸(최대 넷), habit: 듣는 습관 장면의 띠 문구와 이름(없으면 null),
 * personality: 듣는 성향(habit이 없을 때 큰 글). 나머지는 SummaryFrame과 같다
 */
const props = defineProps<{ face: string | null; guild: boolean; stats: IdentityStat[]; habit: { label: string; name: string } | null; personality: string | null; paint: CardPaint; title: string; when: string; ongoing: boolean; brand: string | null; brandArt: string | null; play: boolean }>();

// 받침판과 프로필(카드 px). 받침판은 프로필보다 PLATE_GROW배 크다
const FACE = { x: 300, y: 330, w: 480, h: 480 };
const PLATE_GROW = 1.3;
const PLATE = { x: 540 - (FACE.w * PLATE_GROW) / 2, y: FACE.y + FACE.h / 2 - (FACE.h * PLATE_GROW) / 2, w: FACE.w * PLATE_GROW, h: FACE.h * PLATE_GROW };
const platePath = pathOf(radiiOf("cookie12"), 100, 8);
// 숫자 칸: 두 칸씩 한 줄(마지막 줄이 한 칸이면 넓게), 칸 높이와 사이, 칸이 끝나는 자리(서명 위)
const CELL_H = 236;
const GAP = 24;
const CELLS_END = 1784;

const leaning = computed(() => props.personality ?? "");
const rowsOf = (n: number) => Math.ceil(n / 2);
const cellsTop = computed(() => CELLS_END - rowsOf(props.stats.length) * CELL_H - (rowsOf(props.stats.length) - 1) * GAP);
// 띠(60)와 큰 글씨(96) 묶음을 받침판 아래와 숫자 칸 위 사이의 가운데에 둔다. HABIT_ABOVE: 큰 글 기준선에서 띠 위까지, HABIT_TALL: 묶음 높이(카드 px)
const HABIT_ABOVE = 180;
const HABIT_TALL = 205;
const habitY = computed(() => Math.round((PLATE.y + PLATE.h + cellsTop.value - HABIT_TALL) / 2 + HABIT_ABOVE));
const cells = computed(() =>
  props.stats.map((_, i) => {
    const row = Math.floor(i / 2);
    const alone = i === props.stats.length - 1 && i % 2 === 0;
    const w = alone ? 952 : (952 - GAP) / 2;
    const x = 64 + (alone ? 0 : (i % 2) * (w + GAP));
    const y = cellsTop.value + row * (CELL_H + GAP);
    return {
      box: { x, y, w, h: CELL_H },
      label: { x: x + 32, y: y + 62, w: w - 64, size: 30 },
      value: { x: x + 32, y: y + 158, w: w - 64, size: 80 },
      sub: { x: x + w - 32, y: y + 206, w: w - 64, size: 28, end: true },
    };
  }),
);

const shown = computed(() =>
  props.stats.map((s) => {
    const name = SC.stats[s.kind];
    switch (s.kind) {
      case "era":
        return { label: name.label, value: s.value, roll: false, unit: name.unit, sub: "" };
      case "together":
        return { label: name.label, value: Math.max(1, Math.round(s.share * 100)), roll: true, unit: name.unit, sub: "" };
      case "busiest": {
        const t = new Date(s.day * 86_400_000);
        return { label: name.label, value: s.people, roll: true, unit: name.unit, sub: SC.dayOf(t.getUTCMonth() + 1, t.getUTCDate()) };
      }
      case "streak":
        return { label: name.label, value: s.days, roll: true, unit: name.unit, sub: "" };
      case "songs":
        return { label: name.label, value: s.songs, roll: true, unit: name.unit, sub: s.artists > 0 ? SC.artists(formatNumber(s.artists)) : "" };
    }
  }),
);
const label = computed(() => [props.title, props.when, `${props.habit?.label ?? SC.leaning} ${props.habit?.name ?? leaning.value}`, ...shown.value.map((s) => `${s.label} ${s.value}${s.unit}`)].join(", "));

// 안쪽 글이 칸보다 넓으면 줄일 비율을 --fit 으로 둔다(결산 카드의 숫자 칸과 같은 방식)
const vFit: Directive<HTMLElement> = {
  mounted(el) {
    const fit = () => {
      const inner = el.firstElementChild as HTMLElement | null;
      if (inner) el.style.setProperty("--fit", String(Math.min(1, el.clientWidth / Math.max(1, inner.offsetWidth))));
    };
    const watcher = new ResizeObserver(fit);
    watcher.observe(el);
    if (el.firstElementChild) watcher.observe(el.firstElementChild);
    (el as HTMLElement & { _fit?: ResizeObserver })._fit = watcher;
    fit();
  },
  unmounted(el) {
    (el as HTMLElement & { _fit?: ResizeObserver })._fit?.disconnect();
  },
};
</script>
