<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡의 기간 고르기. 휴대폰과 좁은 화면은 표지의 고르기 레이어 안에, 넓은 화면은 표지 동안 스테이지 왼쪽 창에 놓인다.
     기간은 날짜 선택기의 연, 월 보기처럼 한 해씩 넘기며 그해의 칸만 표시한다(월간 12칸, 분기 4칸). 기록이 없는 칸은 누를 수 없다. 연간은 연도 칸 몇 개.
     그래서 기간이 얼마나 쌓여도 크기가 같다 -->
<template>
  <div class="flex flex-col gap-4 min-h-0">
    <div v-if="kinds" class="flex gap-0.5" role="radiogroup" :aria-label="H.period">
      <button v-for="(one, i) in RECAP_KINDS" :key="one" type="button" role="radio" :aria-checked="kind === one" :class="segment(kind === one, i, RECAP_KINDS.length)" @click.stop="emit('kind', one)">
        <span class="relative">{{ H.kinds[one] }}<span v-if="freshKinds.has(one)" :class="DOT" role="img" :aria-label="A.dot"></span></span>
      </button>
    </div>

    <section class="flex flex-col gap-2" :aria-label="S.cover.pickPeriod">
      <div v-if="kind !== 'year'" class="flex items-center gap-2">
        <button type="button" :class="iconButton(40)" :disabled="!before" :aria-label="S.cover.prevYear" v-tooltip="S.cover.prevYear" @click.stop="year = before ?? year"><Icon name="chevron_right" class="rotate-180" /><span v-if="freshYears.some((y) => y < year)" :class="CORNER" role="img" :aria-label="A.dot"></span></button>
        <p class="flex-1 text-center text-base font-semibold nums">{{ P.year(year) }}</p>
        <button type="button" :class="iconButton(40)" :disabled="!after" :aria-label="S.cover.nextYear" v-tooltip="S.cover.nextYear" @click.stop="year = after ?? year"><Icon name="chevron_right" /><span v-if="freshYears.some((y) => y > year)" :class="CORNER" role="img" :aria-label="A.dot"></span></button>
      </div>
      <div class="grid gap-1" :class="kind === 'quarter' ? 'grid-cols-4' : 'grid-cols-3'">
        <button v-for="cell in cells" :key="cell.key" type="button" class="tap h-10 rounded-full text-sm nums cursor-pointer disabled:cursor-not-allowed disabled:opacity-38 inline-flex items-center justify-center gap-1.5" :class="cell.key === periodKey ? 'bg-primary text-on-primary font-semibold' : 'state-layer'" :disabled="!cell.open" :aria-pressed="cell.key === periodKey" @click.stop="emit('period', cell.key)">
          <span class="relative">{{ cell.label }}<span v-if="fresh?.has(cell.key)" :class="DOT" role="img" :aria-label="A.dot"></span></span>
        </button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Icon from "./BaseIcon.vue";
import { iconButton } from "../utils/icon-button.ts";
import { segment } from "../utils/segment.ts";
import { RECAP_KINDS, recapKey, type RecapPeriod } from "../../../src/rules/local-clock.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const H = text.listeningRecap.head;
const P = text.listeningRecap.periods;
const A = text.listeningRecap.announce;

/**
 * kind, periodKey: 고른 기간 종류와 기간, choices: 기록이 있어 고를 수 있는 기간,
 * kinds: 기간 종류도 표시한다(표지의 레이어는 표지에 종류 버튼이 있어 기간만), fresh: 점을 붙일 안 본 새 리캡의 기간 키
 */
const props = defineProps<{ kind: RecapPeriod["kind"]; periodKey: string; choices: RecapPeriod[]; kinds?: boolean; fresh?: ReadonlySet<string> }>();
/** kind, period: 고른 것 */
const emit = defineEmits<{ kind: [kind: RecapPeriod["kind"]]; period: [key: string] }>();

// 보는 해. 고른 기간이 바뀌면 그해로
const open = computed(() => new Set(props.choices.map((one) => recapKey(one))));
const years = computed(() => [...new Set(props.choices.map((one) => one.y))].sort((a, b) => a - b));
const picked = computed(() => props.choices.find((one) => recapKey(one) === props.periodKey) ?? props.choices[0] ?? null);
const year = ref(picked.value?.y ?? new Date().getFullYear());
watch(picked, (now) => now && (year.value = now.y));
const before = computed(() => years.value.filter((y) => y < year.value).at(-1) ?? null);
const after = computed(() => years.value.find((y) => y > year.value) ?? null);

// 새 리캡 점: 종류 버튼과 칸은 글자의 오른쪽 위(글자를 밀지 않는다), 다른 해 칸에 있으면 해 넘기기 화살표 모서리
const DOT = "absolute top-0.25 -right-1.75 size-1.5 rounded-full bg-error pointer-events-none";
const CORNER = "absolute top-1.5 right-1.5 size-1.5 rounded-full bg-error pointer-events-none";
const freshKinds = computed(() => new Set([...(props.fresh ?? [])].map((key) => key.split(":")[0])));
const freshYears = computed(() => [...(props.fresh ?? [])].filter((key) => key.startsWith(`${props.kind}:`)).map((key) => Number(key.split(":")[1]?.slice(0, 4))));

// 보이는 칸: 월간은 그해 12달, 분기는 4분기, 연간은 기록이 있는 해 모두
const cells = computed(() => {
  const at = (period: RecapPeriod, label: string) => ({ key: recapKey(period), label, open: open.value.has(recapKey(period)) });
  if (props.kind === "month") return Array.from({ length: 12 }, (_, i) => at({ kind: "month", y: year.value, m: i + 1 }, P.short.month(i + 1)));
  if (props.kind === "quarter") return Array.from({ length: 4 }, (_, i) => at({ kind: "quarter", y: year.value, q: i + 1 }, P.short.quarter(i + 1)));
  return years.value.map((y) => at({ kind: "year", y }, String(y)));
});
</script>
