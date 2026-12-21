<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 주인공 자리. 아트 판(그림 비율 그대로인 둥근 네모나 둥근 정사각형, 그림이 없으면 레코드판, 사람은 원),
     달력, 줄 목록, 기록 도장, 사람 원, 달별 칸, 그림 벽. 상자(box) 안 가운데에 놓는다.
     바탕 위의 낱장(줄, 칸, 도장)은 테두리, 판과 다른 색(--tile)이다. 같은 색이면 낱장이 판의 일부처럼 보인다.
     t: 박자 시계(ms). 도장의 숫자와 1위 가수 칸의 불이 이 시계를 따른다.
     from: 판이 자라 나올 자리(스테이지 좌표의 정사각형 칸과 모서리 반지름). 처음 놓일 때만 읽는다.
     줄에 곡(song)이 있으면 줄마다 듣기 버튼을 둔다. playing: 지금 재생 중인 곡의 줄 키, listen: 버튼을 누를 수 있는가(공개 중에는 자리만 잡고 숨긴다), pick: 그 줄의 곡 듣기 -->
<template>
  <div class="absolute grid place-items-center" :class="{ still }" :style="boxStyle">
    <template v-if="focal.kind === 'plate'">
      <div v-if="focal.round" class="relative overflow-hidden rounded-full plate grid place-items-center face" :style="{ width: `${roundSize}px`, height: `${roundSize}px` }">
        <img v-if="shownArt(focal.art)" :src="focal.art!" alt="" class="absolute inset-0 size-full object-cover" />
        <StageRecord v-else :shape="shape" still />
      </div>
      <!-- 찾는 동안은 비워 둔다(찾기 연출은 스테이지가 테두리 면 아래 구멍 전체에 깔고, 끝 모습이 이 판과 같은 위치, 크기다) -->
      <template v-if="searching"></template>
      <div v-else-if="picShown" class="relative overflow-hidden plate" :class="[square ? 'rounded-[18%]' : 'rounded-[28px]', plateIn]" :style="[plateSize, growStyle]">
        <img :src="picShown.src" alt="" class="absolute max-w-none" :style="cropStyle(picShown, plateDims.w / plateDims.h)" />
      </div>
      <!-- 그림 없는 곡은 레코드판: 홈의 띠마다 그 칸(주, 달)에 들은 만큼 밝고, 가운데 딱지는 기간의 모양. 제목은 판 옆 글이 맡는다(판에 또 쓰면 한 장에 두 번) -->
      <div v-else-if="!focal.art || failed || picLost" class="relative rounded-[28px] plate sleeve overflow-hidden" :class="plateIn" :style="plateSize">
        <StageRecord :weeks="focal.kind === 'plate' ? (focal.weeks ?? undefined) : undefined" :shape="shape" :still="still" />
      </div>
      <!-- 순위 표: 가운데에 크게 찍힌 뒤 판의 왼쪽 위 모서리로 줄어든다 -->
      <div v-if="focal.place && !searching" class="absolute grid place-items-center rank-num" :style="rankStyle">
        <svg class="absolute inset-0 size-full" viewBox="0 0 100 100" aria-hidden="true"><path :d="badgePath" class="rank-badge" /></svg>
        <span class="relative font-round font-[880] leading-none nums rank-ink" :style="{ fontSize: `${rank.size * 0.5}px` }">{{ focal.place }}</span>
      </div>
    </template>

    <StageCalendar v-else-if="focal.kind === 'calendar'" :values="focal.values" :first="focal.first" :weeks="focal.weeks" :shape="shape" :still="still" :style="{ width: `${calendarWidth}px` }" />

    <!-- 진열: 곡마다 그림을 위에 둔 칸이 나란히 선다 -->
    <div v-else-if="focal.kind === 'list' && look === 'shelf'" class="w-full grid gap-3 items-start" :style="{ maxWidth: `${shelf.max}px`, gridTemplateColumns: `repeat(${focal.rows.length}, minmax(0, 1fr))` }">
      <div v-for="(r, i) in focal.rows" :key="r.key" class="rounded-[22px] p-2.5 pb-3.5 row rise" :style="{ animationDelay: `${180 + i * 110}ms` }">
        <div class="relative w-full aspect-square overflow-hidden grid place-items-center face" :class="r.round ? 'rounded-full' : 'rounded-[16px]'">
          <img v-if="shownArt(r.art)" :src="r.art!" alt="" class="absolute inset-0 size-full object-cover" />
          <Icon v-else-if="r.glyph" :name="r.glyph === 'radio' ? 'sensors' : 'smart_display'" :size="Math.round(shelf.cell * 0.4)" />
          <StageRecord v-else :shape="shape" still />
          <StageListen v-if="r.song" class="absolute right-1.5 bottom-1.5" :label="r.title" :on="r.song === playing" :size="34" :waiting="!listen" @pick="emit('pick', r.song)" />
        </div>
        <div class="mt-2.5 px-1" :style="{ zoom: shelf.zoom, '--read-floor': readFloor(shelf.zoom) }">
          <div class="font-semibold leading-tight line-clamp-2 break-keep text-base">{{ glued(r.title) }}</div>
          <div class="leading-tight mt-1 truncate muted fine">{{ r.sub }}</div>
        </div>
      </div>
    </div>
    <!-- 앞세우기: 첫 곡은 큰 칸, 나머지는 그 아래 작은 줄 -->
    <div v-else-if="focal.kind === 'list' && look === 'lead'" class="w-full flex flex-col gap-2.5" :style="{ zoom: lead.outer, maxWidth: `${Math.min(lead.max, box.w / lead.outer)}px` }">
      <div v-for="(r, i) in focal.rows" :key="r.key" class="flex items-center row" :class="i === 0 ? 'gap-4 rounded-[26px] p-3 pr-5 rise' : 'gap-3 rounded-[18px] p-2 pr-4 slide'" :style="{ animationDelay: `${180 + i * 110}ms` }">
        <div class="relative shrink-0 overflow-hidden grid place-items-center face" :class="r.round ? 'rounded-full' : i === 0 ? 'rounded-[18px]' : 'rounded-[12px]'" :style="{ width: `${i === 0 ? lead.art : lead.small}px`, height: `${i === 0 ? lead.art : lead.small}px` }">
          <img v-if="shownArt(r.art)" :src="r.art!" alt="" class="absolute inset-0 size-full object-cover" />
          <Icon v-else-if="r.glyph" :name="r.glyph === 'radio' ? 'sensors' : 'smart_display'" :size="Math.round((i === 0 ? lead.art : lead.small) * 0.46)" />
          <StageRecord v-else :shape="shape" still />
        </div>
        <div class="min-w-0 flex-1" :style="{ zoom: lead.zoom, '--read-floor': readFloor(lead.outer * lead.zoom) }">
          <div class="font-semibold leading-tight break-keep" :class="i === 0 ? 'font-round font-[820] text-2xl line-clamp-2' : 'text-base truncate'">{{ r.title }}</div>
          <div class="leading-tight mt-0.5 truncate muted" :class="i === 0 ? 'text-sm mt-1' : 'fine'">{{ r.sub }}</div>
        </div>
        <StageListen v-if="r.song" :label="r.title" :on="r.song === playing" :size="i === 0 ? 40 : 34" :waiting="!listen" @pick="emit('pick', r.song)" />
      </div>
    </div>
    <div v-else-if="focal.kind === 'list'" class="w-full grid gap-3" :style="{ zoom: list.zoom, '--read-floor': readFloor(list.zoom), maxWidth: `${Math.min(box.w / list.zoom, 460 * list.cols)}px`, gridTemplateColumns: `repeat(${list.cols}, minmax(0, 1fr))` }">
      <div v-for="(r, i) in focal.rows" :key="r.key" :class="list.tight ? 'py-2' : 'py-2.5'" class="flex items-center gap-3 rounded-[22px] pl-2.5 pr-4 row slide" :style="{ animationDelay: `${180 + i * 90}ms` }">
        <span v-if="focal.ranked" class="w-6 text-center font-round font-[850] text-lg nums shrink-0">{{ i + 1 }}</span>
        <div class="relative shrink-0 overflow-hidden grid place-items-center face" :class="r.round ? 'rounded-full' : 'rounded-[14px]'" :style="{ width: `${list.art}px`, height: `${list.art}px` }">
          <img v-if="shownArt(r.art)" :src="r.art!" alt="" class="absolute inset-0 size-full object-cover" />
          <Icon v-else-if="r.glyph" :name="r.glyph === 'radio' ? 'sensors' : 'smart_display'" :size="Math.round(list.art * 0.46)" />
          <StageRecord v-else :shape="shape" still />
        </div>
        <div class="min-w-0 flex-1">
          <div class="font-semibold leading-tight truncate" :class="list.art >= 76 ? 'text-lg' : 'text-base'">{{ r.title }}</div>
          <div class="leading-tight mt-0.5 truncate muted" :class="list.art >= 76 ? 'text-sm' : 'fine'">{{ r.sub }}</div>
        </div>
        <StageListen v-if="r.song" :label="r.title" :on="r.song === playing" :size="36" :waiting="!listen" @pick="emit('pick', r.song)" />
        <!-- 자리가 같은 곡의 줄표는 글자가 아니라 막대로 그린다(글꼴의 빼기표는 숫자 높이에 맞춰 위로 치우친다) -->
        <span v-if="r.badge === 'same'" class="shrink-0 h-[22px] w-8 grid place-items-center badge rounded-full" role="img" :aria-label="V.sameRank"><span class="block w-3 h-[3px] rounded-full bg-current"></span></span>
        <span v-else-if="r.badge" class="shrink-0 fine font-bold nums badge rounded-full px-2 py-0.5">{{ r.badge }}</span>
      </div>
    </div>

    <div v-else-if="focal.kind === 'stamp'" class="relative grid place-items-center slam" :style="{ width: `${stampSize}px`, height: `${stampSize}px` }">
      <svg class="absolute inset-0 size-full stamp-spin loop" viewBox="0 0 100 100" aria-hidden="true"><path :d="stampPath" class="stamp" /></svg>
      <div class="relative text-center stamp-ink" :style="{ zoom }">
        <div class="font-round font-[880] leading-none nums" :style="{ fontSize: `${(stampSize / zoom) * 0.26}px` }">{{ stampShown }}</div>
        <div class="font-semibold mt-1" :style="{ fontSize: `${(stampSize / zoom) * 0.075}px` }">{{ stampSmall }}</div>
      </div>
      <img v-if="shownArt(focal.art)" :src="focal.art!" alt="" class="absolute rounded-full object-cover plate" :style="{ width: `${stampSize * 0.26}px`, height: `${stampSize * 0.26}px`, right: '2%', bottom: '4%' }" />
    </div>

    <div v-else-if="focal.kind === 'faces' && scatter" class="absolute inset-0">
      <div v-for="(r, i) in focal.rows" :key="r.key" class="absolute flex flex-col items-center rise" :style="{ ...scatter.at(i), animationDelay: `${160 + i * 120}ms` }">
        <div class="relative">
          <div class="relative rounded-full overflow-hidden grid place-items-center face plate" :style="{ width: `${scatter.face}px`, height: `${scatter.face}px` }">
            <img v-if="shownArt(r.art)" :src="r.art!" alt="" class="absolute inset-0 size-full object-cover" />
            <StageRecord v-else :shape="shape" still />
          </div>
          <StageListen v-if="r.song" class="absolute -right-1 -bottom-1" :label="r.title" :on="r.song === playing" :size="34" :waiting="!listen" @pick="emit('pick', r.song)" />
        </div>
        <div :style="{ zoom, '--read-floor': readFloor(zoom) }" class="text-center">
          <div class="mt-2 text-base font-semibold leading-tight line-clamp-2">{{ glued(r.title) }}</div>
          <div class="fine muted nums">{{ r.sub }}</div>
        </div>
      </div>
    </div>
    <div v-else-if="focal.kind === 'faces'" class="flex flex-wrap justify-center gap-x-4 gap-y-5" :style="{ zoom, '--read-floor': readFloor(zoom), maxWidth: `${box.w / zoom}px` }">
      <div v-for="(r, i) in focal.rows" :key="r.key" class="flex flex-col items-center w-24 rise" :style="{ animationDelay: `${160 + i * 80}ms` }">
        <div class="relative">
          <div class="relative size-20 rounded-full overflow-hidden grid place-items-center face plate">
            <img v-if="shownArt(r.art)" :src="r.art!" alt="" class="absolute inset-0 size-full object-cover" />
            <StageRecord v-else :shape="shape" still />
          </div>
          <StageListen v-if="r.song" class="absolute -right-1 -bottom-1" :label="r.title" :on="r.song === playing" :size="30" :waiting="!listen" @pick="emit('pick', r.song)" />
        </div>
        <div class="mt-2 text-sm font-semibold text-center leading-tight line-clamp-2">{{ glued(r.title) }}</div>
        <div class="fine muted nums">{{ r.sub }}</div>
      </div>
    </div>

    <!-- 전표: 위에서부터 뽑혀 나오고, 줄이 하나씩 찍히고, 마지막에 도장. 고른 성향의 줄은 잉크를 뒤집어 칠한다. 아래 끝은 뜯은 자국 -->
    <div v-else-if="focal.kind === 'slip'" class="relative overflow-hidden pb-1" :style="{ width: `${slipW}px`, zoom: slipZoom, '--read-floor': readFloor(slipZoom) }">
      <div class="slip slip-print px-5 pt-5 pb-16">
        <div class="flex items-center gap-2 text-sm font-bold"><Icon :name="focal.icon" :size="20" />{{ focal.title }}</div>
        <div class="slip-rule mt-3 mb-1"></div>
        <div v-for="(r, i) in focal.rows" :key="r.label" class="flex items-center gap-3 py-2 -mx-2 px-2 rounded-xl slip-row" :class="{ 'slip-lead': r.lead }" :style="{ animationDelay: `${SLIP_PRINT_MS + i * SLIP_ROW_MS}ms` }">
          <div class="min-w-0 flex-1">
            <div class="text-base font-bold leading-tight">{{ r.label }}</div>
            <div class="fine leading-tight mt-0.5 slip-sub">{{ r.sub }}</div>
          </div>
          <div class="font-round font-[820] text-xl leading-none nums">{{ r.value }}</div>
        </div>
        <div class="slip-rule mt-1"></div>
        <div class="absolute right-5 bottom-6 slip-stamp font-round font-[850] text-lg px-3 py-1 rounded-xl slam" :style="{ animationDelay: `${SLIP_PRINT_MS + focal.rows.length * SLIP_ROW_MS + 120}ms` }">{{ focal.stamp }}</div>
      </div>
    </div>

    <!-- 그림 벽: 조금 기운 벽이 칸을 넘치게 채우고 천천히 흐른다. 곡 그림은 자르지 않고 정사각 낱장으로 -->
    <div v-else-if="focal.kind === 'wall'" class="absolute inset-0 overflow-hidden">
      <div class="absolute grid gap-2 wall-drift loop" :style="wall.style">
        <div v-for="(c, i) in wall.cells" :key="i" class="relative aspect-square rounded-[14px] overflow-hidden face tile-in" :style="{ animationDelay: `${c.delay}ms` }">
          <img v-if="shownArt(c.art)" :src="c.art!" alt="" class="absolute inset-0 size-full object-cover" />
          <StageRecord v-else :shape="shape" still />
        </div>
      </div>
    </div>

    <div v-else-if="focal.kind === 'months'" class="grid gap-2 w-full" :style="{ zoom: monthZoom, maxWidth: `${box.w / monthZoom}px`, height: `${box.h / monthZoom}px`, gridTemplateColumns: `repeat(${monthCols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${12 / monthCols}, minmax(0, 1fr))` }">
      <div v-for="(m, i) in focal.months" :key="m.m" class="rounded-2xl p-2.5 flex flex-col justify-center flip" :class="lit(i) ? 'cell-top' : 'row'" :style="{ animationDelay: `${120 + i * 50}ms` }">
        <div class="font-semibold opacity-75 nums leading-[1.2]" :style="{ fontSize: `${Math.round(monthPx * 0.85)}px` }">{{ V.month(m.m) }}</div>
        <div class="font-semibold leading-tight line-clamp-2 break-keep" :style="{ fontSize: `${monthPx}px` }">{{ m.artist ?? V.restMonth }}</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { pathOf, radiiOf, type ShapeName } from "../../../../src/rules/recap-shapes.ts";
import type { Focal } from "../../utils/story-view.ts";
import { liveArt, useShareArt } from "../../utils/big-art.ts";
import { formatNumber } from "../../utils/locale.ts";
import Icon from "../../components/BaseIcon.vue";
import StageCalendar from "./StageCalendar.vue";
import StageRecord from "./StageRecord.vue";
import StageListen from "./StageListen.vue";
import { SEARCH_AT, searchEnd } from "./stage-search.ts";
import { artOf, cropStyle, plateOf, type Art } from "./stage-art.ts";
import { readFloor, type Box } from "./stage-layout.ts";
import { SLIP_PRINT_MS, SLIP_ROW_MS } from "./stage-time.ts";
import { text } from "../../text/index.ts";
const V = text.recapStory.view;

const props = defineProps<{ focal: Focal; box: Box; shape: ShapeName; zoom: number; still: boolean; wide: boolean; t: number; from?: (Box & { r: number }) | null; playing?: string | null; listen?: boolean }>();
const emit = defineEmits<{ pick: [key: string] }>();
const shareArt = useShareArt();
const shownArt = (url: string | null | undefined) => shareArt(liveArt(url));

const boxStyle = computed(() => ({ left: `${props.box.x}px`, top: `${props.box.y}px`, width: `${props.box.w}px`, height: `${props.box.h}px` }));

// 아트: 고해상도를 받아 띠를 잘라 낸 비율로. 받기 전에는 아무것도 그리지 않는다(레코드판으로 깜빡이지 않게)
const pic = ref<Art | null>(null);
const failed = ref(false);
watch(
  () => (props.focal.kind === "plate" && !props.focal.round ? props.focal.art : null),
  async (url) => {
    pic.value = null;
    failed.value = false;
    if (!url) return;
    const got = await artOf(url);
    if (props.focal.kind !== "plate" || props.focal.art !== url) return;
    pic.value = got;
    failed.value = !got;
  },
  { immediate: true },
);
// 전표는 폭 SLIP_W(px)로 짜고 칸에 맞춰 통째로 줄이고 늘린다(줄 수가 많아도 칸 높이를 넘지 않게, 넓은 칸에서는 장 배율의 SLIP_GROW 배까지)
const SLIP_W = 300;
const SLIP_GROW = 1.5;
const slipW = SLIP_W;
const slipZoom = computed(() => {
  if (props.focal.kind !== "slip") return 1;
  const tall = 150 + props.focal.rows.length * 58;
  return Math.min(props.zoom * SLIP_GROW, (props.box.w * 0.9) / SLIP_W, (props.box.h * 0.94) / tall);
});
// 공유 메뉴의 장에서 내보낼 이미지에 넣지 못한 그림은 그림 없는 곡처럼 레코드판으로 그린다
const picShown = computed(() => (pic.value && shareArt(pic.value.src) ? pic.value : null));
const picLost = computed(() => Boolean(pic.value) && !picShown.value);
const plateDims = computed(() => plateOf(props.box, picShown.value));
const square = computed(() => Math.abs(plateDims.value.w / plateDims.value.h - 1) < 0.08);
const plateSize = computed(() => ({ width: `${plateDims.value.w}px`, height: `${plateDims.value.h}px` }));
// 찾기가 있는 시상대 판은 미끼 사이에서 찾아낸 그림이 그 자리에서 판이 되고(들어오는 움직임 없음), 순위 표는 그 뒤에 찍힌다.
// 찾기가 없으면 순위 표가 찍힌 뒤 들어온다(3위는 아래에서, 2위는 위에서). 그 밖의 판은 살짝 떨어진다
const searchDone = computed(() => (props.focal.kind === "plate" && props.focal.search ? SEARCH_AT + searchEnd(props.focal.search.mode) : 0));
const searching = computed(() => props.focal.kind === "plate" && Boolean(props.focal.search) && !failed.value && props.t < searchDone.value);
const plateRadius = computed(() => plateDims.value.r);
// 자라 나오는 판은 그 칸의 가운데 정사각형에서 시작해 제자리, 제 크기, 제 비율로 펴진다
const from = props.from ?? null;
const growStyle = computed(() => {
  if (!from) return {};
  const { w, h } = plateDims.value;
  const side = Math.min(w, h);
  const s = from.w / side;
  return { "--gx": `${from.x + from.w / 2 - (props.box.x + props.box.w / 2)}px`, "--gy": `${from.y + from.h / 2 - (props.box.y + props.box.h / 2)}px`, "--gs": `${s}`, "--gl": `${(w - side) / 2}px`, "--gt": `${(h - side) / 2}px`, "--gr": `${from.r / s}px`, "--ge": `${plateRadius.value}px` };
});
const plateIn = computed(() => {
  if (props.focal.kind !== "plate") return "";
  if (props.focal.search) return "";
  if (from) return "grow";
  const place = props.focal.place;
  return place === undefined ? "drop" : place >= 3 ? "in-below" : "in-above";
});
// 순위 표: 큰 크기(칸 짧은 변의 반)로 가운데에 찍히고, 끝 모습은 그 0.34 배로 판 모서리에 반쯤 걸친다
const RANK_END = 0.34;
const rank = computed(() => {
  const { w, h } = props.box;
  const size = Math.min(w, h) * 0.5;
  const end = size * RANK_END;
  const { w: pw, h: ph } = plateDims.value;
  return { size, x: (w - size) / 2, y: (h - size) / 2, nx: -pw / 2 + end * 0.2, ny: -ph / 2 + end * 0.2 };
});
const rankStyle = computed(() => ({ left: `${rank.value.x}px`, top: `${rank.value.y}px`, width: `${rank.value.size}px`, height: `${rank.value.size}px`, "--nx": `${rank.value.nx}px`, "--ny": `${rank.value.ny}px`, ...(searchDone.value ? { animationDelay: "0ms" } : {}) }));
const badgePath = computed(() => pathOf(radiiOf(props.shape), 100));
// 두 줄로 넘어갈 이름의 끝 낱말이 세 글자 이하면(번호 등) 앞 낱말에 붙여 혼자 다음 줄로 떨어지지 않게 한다("채널 4")
const glued = (title: string | null) => (title ?? "").replace(/ (\S{1,3})$/, "\u00a0$1");
// 그림 벽: 칸보다 30% 크게 깔아 기울여도 모서리가 비지 않게. 그림이 칸 수보다 적으면 되풀이하고, 낱장이 들어오는 차례는 섞는다
const wall = computed(() => {
  const arts = props.focal.kind === "wall" ? props.focal.arts : [];
  const { w, h } = props.box;
  const cols = props.wide ? 6 : 4;
  const width = w * 1.3;
  const tile = width / cols;
  const rows = Math.ceil((h * 1.3) / tile) + 1;
  const n = cols * rows;
  const cells = Array.from({ length: n }, (_, i) => ({ art: arts.length ? (arts[i % arts.length] ?? null) : null, delay: 150 + Math.round((((i * 37) % 23) / 23) * 900) }));
  return { cells, style: { left: `${-w * 0.15}px`, top: `${-h * 0.15}px`, width: `${width}px`, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` } };
});
const roundSize = computed(() => Math.min(props.box.w, props.box.h) * 0.78);

// 진열: 칸 하나의 폭(px)은 판 폭을 칸 수로 나눈 값이되 그림(정사각)이 판 높이의 60%를 넘지 않게. 글은 칸이 좁으면 줄인다(130px 칸에서 1배)
const shelf = computed(() => {
  const n = props.focal.kind === "list" ? props.focal.rows.length : 1;
  const cell = Math.min((props.box.w - 12 * (n - 1)) / n, props.box.h * 0.6 + 20);
  return { cell, max: cell * n + 12 * (n - 1), zoom: Math.min(props.zoom, cell / 130) };
});
/** 진열 칸의 글과 여백 높이(px, 그림 아래) */
const SHELF_TEXT = 76;
// 진열이 판 높이의 60%도 채우지 못하는 세로로 긴 판은 줄 목록으로 놓는다(칸 폭이 판 폭에 묶여 위아래가 빈다)
const look = computed(() => {
  if (props.focal.kind !== "list") return null;
  const want = props.focal.look ?? "rows";
  return want === "shelf" && shelf.value.cell + SHELF_TEXT * shelf.value.zoom < props.box.h * 0.6 ? "rows" : want;
});
// 앞세우기: 첫 칸의 그림(px)은 판 폭의 38%, 높이의 40%, 200px 중 작은 값. 나머지 줄의 그림은 48px.
// 판이 크면(넓은 화면) 목록 전체(outer)를 장 배율의 LIST_GROW 배까지 키운다(판 폭의 90%, 판 높이 안에서). 글자 배율은 outer와 곱해 1.1 미만이면 1.1까지 채운다
const lead = computed(() => {
  const n = props.focal.kind === "list" ? props.focal.rows.length : 1;
  const small = 48;
  const max = 560;
  const rest = (n - 1) * (small + 16 + 10);
  const outer = Math.max(1, Math.min(props.zoom * LIST_GROW, (props.box.w * 0.9) / max, props.box.h / (200 + 24 + rest)));
  const art = Math.round(Math.max(72, Math.min((props.box.w / outer) * 0.38, props.box.h / outer - rest - 34, 200)));
  return { art, small, max, outer, zoom: Math.max(1, Math.min(props.zoom, 1.1) / outer) };
});
// 줄 목록: 줄(LIST_ROW_H)과 틈(12px)이 판 높이를 넘으면 목록 전체를 줄이고, 남으면 LIST_GROW 배까지 키운다(줄이 적으면 판 대부분이 빈다).
// 키워도 한 줄 폭은 판 폭을 넘지 않는다(LIST_MIN_W(px) 아래로 좁아지지 않게). 낮고 넓은 판에서는 두 단(한 단 LIST_COL_W 이상)이 더 크게 보이면 두 단으로 놓는다(가로 먼저 채워 번호 없는 목록도 차례대로 읽힌다).
// 판이 남으면 줄의 그림(art, px)을 96px까지 키워 판을 채운다(글은 그대로라 제목이 더 많이 잘리지는 않는다)
const LIST_GROW = 1.4;
const LIST_MIN_W = 300;
/** 두 단일 때 한 단의 최소 폭(px, 배율 전). 이보다 좁으면 그림과 버튼 사이에서 곡 이름이 몇 글자만 남는다 */
const LIST_COL_W = 320;
/** 줄 높이(px, 배율 전): 보통 줄과, 낮은 판에서 그림을 줄인 낮은 줄(그림 = 줄 - 위아래 여백. 낮은 줄은 여백도 16px로 줄인다) */
const LIST_ROW_H = 76;
const LIST_ROW_TIGHT_H = 56;
const list = computed(() => {
  const n = props.focal.kind === "list" ? props.focal.rows.length : 1;
  const fit = (cols: number, rowH: number) => {
    const rows = Math.ceil(n / cols);
    const h = props.box.h / (rows * rowH + (rows - 1) * 12);
    const wide = Math.max(props.zoom, props.box.w / cols / LIST_MIN_W);
    return { cols, rows, rowH, zoom: Math.min(props.zoom * LIST_GROW, wide, h, cols > 1 ? (props.box.w - 12) / cols / LIST_COL_W : Infinity) };
  };
  const pick = (rowH: number) => {
    const one = fit(1, rowH);
    const two = fit(2, rowH);
    return n > 2 && two.zoom > one.zoom * 1.15 ? two : one;
  };
  // 보통 줄로는 목록이 무대 배율보다 작아지는 낮은 판이면 낮은 줄과 비교해 글이 더 큰 쪽을 쓴다
  const roomy = pick(LIST_ROW_H);
  const tight = roomy.zoom < props.zoom ? pick(LIST_ROW_TIGHT_H) : null;
  const best = tight && tight.zoom > roomy.zoom ? tight : roomy;
  if (best === tight) return { ...best, tight: true, art: LIST_ROW_TIGHT_H - 16 };
  const room = (props.box.h / best.zoom - (best.rows - 1) * 16) / best.rows - 20;
  return { ...best, tight: false, art: Math.round(Math.max(56, Math.min(96, room * 0.8))) };
});
// 사람 원이 다섯 이하면 얼굴을 칸에 맞춰 키운다(작게 한 줄로 모으면 칸 대부분이 빈다). 지그재그(넷까지)와 한 줄 가운데 얼굴이 더 큰 쪽을 고른다
const scatter = computed(() => {
  if (props.focal.kind !== "faces") return null;
  const n = props.focal.rows.length;
  const { w, h } = props.box;
  if (n < 2 || n > 5) return null;
  const label = 56 * props.zoom;
  const cap = 280 * props.zoom;
  // 지그재그는 같은 쪽 이웃(한 칸 건너)의 얼굴과 이름이 겹치지 않는 크기까지 키운다. 위아래 끝은 판 높이의 4%를 띄운다(테두리 면이 얼굴을 자르지 않게)
  const pad = h * 0.04;
  const zig = n <= 4 ? Math.round(Math.min(w * 0.44, n >= 3 ? (2 * (h - 2 * pad) - (n + 1) * label) / (n + 1) : h - 2 * pad - label, cap)) : 0;
  const line = Math.round(Math.min((w / n) * 0.72, h - label - 16, cap));
  if (zig > line) {
    const face = zig;
    const room = Math.max(0, h - 2 * pad - face - label);
    return { face, at: (i: number) => ({ left: `${i % 2 ? w - face - w * 0.06 : w * 0.06}px`, top: `${pad + (room * i) / (n - 1)}px`, width: `${face}px` }) };
  }
  const face = line;
  const gap = (w - n * face) / (n + 1);
  // 넓은 칸은 가운데 줄에서 번갈아 조금 오르내린다(나란히 서면 증명사진처럼 보인다)
  const wave = Math.max(0, Math.min(24 * props.zoom, (h - face - label) / 2));
  return { face, at: (i: number) => ({ left: `${gap + i * (face + gap)}px`, top: `${(h - face - label) / 2 + (i % 2 ? wave : -wave)}px`, width: `${face}px` }) };
});

const calendarWidth = computed(() => {
  if (props.focal.kind !== "calendar") return 0;
  const f = props.focal;
  const cols = f.weeks ? Math.ceil((f.values.length + f.first) / 7) : 7;
  const rows = f.weeks ? 7 : Math.ceil((f.values.length + f.first) / 7);
  return Math.min(props.box.w, (props.box.h * cols) / rows) * 0.92;
});

// 달 칸: 칸들이 판 상자를 채운다. 열 수는 칸이 가로로 조금 긴 모양(MONTH_ASPECT)에 가까운 쪽, 칸 전체는 판 높이에 맞게 장 배율의
// MONTH_GROW 배까지 키운다. 글자 크기는 모든 칸이 같다. 달과 이름 두 줄이 칸 높이에 들어가는 크기(14~22px)에서 시작해
// 가장 긴 낱말이 칸 폭에 들어가도록 10px까지 줄인다(대문자, 숫자 0.7em, 다른 라틴 0.6em, 한글 1em)
const MONTH_ASPECT = 1.6;
const MONTH_GROW = 1.4;
const monthCols = computed(() => {
  const r = props.box.w / Math.max(1, props.box.h);
  return [3, 4, 6].reduce((best, c) => (Math.abs(Math.log((r * (12 / c)) / c / MONTH_ASPECT)) < Math.abs(Math.log((r * (12 / best)) / best / MONTH_ASPECT)) ? c : best));
});
const monthZoom = computed(() => {
  const rows = 12 / monthCols.value;
  const natural = rows * 74 + (rows - 1) * 8;
  return Math.min(props.zoom * MONTH_GROW, props.box.h / natural);
});
const monthCell = computed(() => (props.box.w / monthZoom.value - 8 * (monthCols.value - 1)) / monthCols.value - 20);
const monthPx = computed(() => {
  if (props.focal.kind !== "months") return 14;
  const rows = 12 / monthCols.value;
  const h = (props.box.h / monthZoom.value - 8 * (rows - 1)) / rows;
  // 칸 높이 = 안쪽 여백 20 + 달 한 줄(0.85em x 1.2) + 이름 두 줄(1em x 1.25 x 2)
  const cap = Math.max(14, Math.min(22, Math.floor((h - 20) / (0.85 * 1.2 + 2 * 1.25))));
  const words = props.focal.months.flatMap((m) => (m.artist ?? V.restMonth).split(/\s+/));
  const em = Math.max(...words.map((w) => [...w].reduce((sum, ch) => sum + (/[\u1100-\uffdc]/.test(ch) ? 1 : /[A-Z0-9]/.test(ch) ? 0.7 : 0.6), 0)));
  return Math.max(10, Math.min(cap, Math.floor(monthCell.value / em)));
});

// 1위 가수의 칸은 달이 다 놓인 뒤 차례로 켜진다(누가 몇 달을 가져갔는지 세는 맛)
function lit(i: number): boolean {
  if (props.focal.kind !== "months") return false;
  const f = props.focal;
  const m = f.months[i];
  if (!m?.artist || m.artist !== f.top) return false;
  const k = f.months.slice(0, i).filter((x) => x.artist === f.top).length;
  return props.t >= 120 + 12 * 50 + 300 + k * 140;
}
// 도장의 숫자는 도장이 찍힌 뒤 카운트업된다
const stampShown = computed(() => {
  const n = Number(stampBig.value.replaceAll(",", ""));
  if (!Number.isFinite(n) || !stampBig.value) return stampBig.value;
  const k = props.t >= 1300 ? 1 : 1 - 2 ** ((-10 * Math.max(0, props.t - 260)) / 1040);
  return formatNumber(Math.round(n * k));
});
const stampSize = computed(() => Math.min(props.box.w, props.box.h) * 0.82);
const stampPath = computed(() => pathOf(radiiOf(props.shape), 100));
const stampBig = computed(() => (props.focal.kind === "stamp" ? (/^[\d,]+/.exec(props.focal.text)?.[0] ?? props.focal.text) : ""));
const stampSmall = computed(() => (props.focal.kind === "stamp" ? props.focal.text.replace(/^[\d,]+/, "") : ""));
</script>

<style scoped>
/* 통째로 줄이는 물건 안의 작은 글자(text-xs). 물건에 지정한 --read-floor 아래로 작아지지 않는다 */
.fine {
  font-size: max(var(--text-xs), var(--read-floor, 0px));
  line-height: 1.33;
}
.plate {
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.25);
}
.sleeve {
  background: var(--tile);
}
.face {
  background: var(--accent);
  color: var(--on-accent);
}
.row {
  background: var(--tile);
  color: var(--on-tile);
}
.row .muted {
  color: var(--tile-muted);
}
.muted {
  color: var(--muted);
}
.badge {
  background: var(--accent);
  color: var(--on-accent);
}
.cell-top {
  background: var(--accent);
  color: var(--on-accent);
}
.stamp {
  fill: var(--tile);
}
/* 전표 종이: 스테이지의 낱장 색. 아래 끝은 톱니로 뜯은 자국 */
.slip {
  --tooth: 9px;
  background: var(--tile);
  color: var(--on-tile);
  border-radius: 6px 6px 0 0;
  mask:
    linear-gradient(#000 0 0) top / 100% calc(100% - var(--tooth)) no-repeat,
    conic-gradient(from -45deg at bottom, #0000, #000 1deg 89deg, #0000 90deg) bottom / calc(2 * var(--tooth)) var(--tooth) repeat-x;
}
.slip-rule {
  border-top: 2px dashed color-mix(in oklab, var(--on-tile) 35%, transparent);
}
.slip-sub {
  color: var(--tile-muted);
}
.slip-row {
  animation: slip-row 240ms steps(3, end) both;
}
/* 고른 성향의 줄은 잉크를 뒤집어 칠한다(종이와 강조색이 둘 다 밝은 판에서도 드러나게) */
.slip-lead {
  background: var(--on-tile);
  color: var(--tile);
}
.slip-lead .slip-sub {
  color: color-mix(in oklab, var(--tile) 75%, var(--on-tile));
}
.slip-stamp {
  color: color-mix(in oklab, var(--on-tile) 85%, var(--tile));
  border: 3px solid currentColor;
  rotate: -10deg;
}
/* 영수증처럼 위 끝(인쇄기 입구)에서 아래로 뽑혀 나온다 */
.slip-print {
  animation: slip-print 900ms cubic-bezier(0.25, 0.8, 0.3, 1) both;
}
@keyframes slip-print {
  from {
    translate: 0 -100%;
  }
}
/* 줄은 인쇄기가 찍듯 끊어서 나타난다 */
@keyframes slip-row {
  from {
    opacity: 0;
  }
}
.stamp-ink {
  color: var(--on-tile);
}
.stamp-spin {
  animation: stage-stamp-spin 60s linear infinite;
}
.rise {
  animation: stage-rise 420ms cubic-bezier(0.05, 0.7, 0.1, 1) both;
}
.slide {
  animation: stage-slide 480ms cubic-bezier(0.16, 1, 0.3, 1) both;
}
.flip {
  animation: stage-flip 460ms cubic-bezier(0.34, 1.4, 0.64, 1) both;
  transition:
    background-color 260ms,
    color 260ms;
}
.drop {
  animation: stage-drop 640ms cubic-bezier(0.34, 1.3, 0.64, 1) 140ms both;
}
.slam {
  animation: stage-slam 520ms cubic-bezier(0.2, 1.4, 0.4, 1) 160ms both;
}
.pop {
  animation: stage-pop 520ms cubic-bezier(0.34, 1.36, 0.64, 1) 120ms both;
}
@keyframes stage-stamp-spin {
  to {
    transform: rotate(360deg);
  }
}
@keyframes stage-slide {
  from {
    opacity: 0;
    transform: translateX(36px);
  }
}
@keyframes stage-flip {
  from {
    opacity: 0;
    transform: perspective(400px) rotateX(-70deg);
  }
}
.grow {
  animation: stage-grow 760ms cubic-bezier(0.5, 0, 0.15, 1) both;
}
@keyframes stage-grow {
  from {
    transform: translate(var(--gx), var(--gy)) scale(var(--gs));
    clip-path: inset(var(--gt) var(--gl) round var(--gr));
  }
  to {
    clip-path: inset(0 round var(--ge));
  }
}
@keyframes stage-drop {
  from {
    opacity: 0;
    transform: translateY(-28px) scale(1.06) rotate(-3deg);
  }
}
@keyframes stage-slam {
  0% {
    opacity: 0;
    transform: scale(1.7) rotate(-14deg);
  }
  60% {
    opacity: 1;
    transform: scale(0.94) rotate(2deg);
  }
}
@keyframes stage-rise {
  from {
    opacity: 0;
    transform: translateY(16px);
  }
}
@keyframes stage-pop {
  from {
    opacity: 0;
    transform: scale(0.86) rotate(-8deg);
  }
}
/* 순위 표의 끝 모습이 기본값이다(동작을 끄면 처음부터 모서리에). 장이 넘어오는 동안(300ms)은 찍지 않는다 */
.rank-num {
  transform: translate(var(--nx), var(--ny)) scale(0.34);
  animation: stage-rank 1100ms cubic-bezier(0.3, 0.9, 0.3, 1) 320ms both;
}
.rank-badge {
  fill: var(--accent);
}
.rank-ink {
  color: var(--on-accent);
}
@keyframes stage-rank {
  0% {
    opacity: 0;
    transform: scale(1.7) rotate(-12deg);
  }
  24% {
    opacity: 1;
    transform: none;
  }
  55% {
    transform: none;
  }
}
.in-below {
  animation: stage-in-below 760ms cubic-bezier(0.22, 1.2, 0.36, 1) 800ms both;
}
.in-above {
  animation: stage-in-above 760ms cubic-bezier(0.22, 1.2, 0.36, 1) 800ms both;
}
@keyframes stage-in-below {
  from {
    opacity: 0;
    transform: translateY(70%) rotate(5deg);
  }
}
@keyframes stage-in-above {
  from {
    opacity: 0;
    transform: translateY(-70%) rotate(-5deg);
  }
}
.tile-in {
  animation: stage-pop 420ms cubic-bezier(0.34, 1.5, 0.64, 1) both;
}
/* 벽은 기운 채로 위아래로 천천히 흐른다(한 번 14초) */
.wall-drift {
  transform: rotate(-6deg);
  animation: stage-wall 14s ease-in-out infinite alternate;
}
@keyframes stage-wall {
  to {
    transform: rotate(-6deg) translateY(-8%);
  }
}
.still :is(.stamp-spin, .rise, .pop, .slide, .flip, .drop, .grow, .slam, .tile-in, .wall-drift, .rank-num, .in-below, .in-above, .slip-print, .slip-row) {
  animation: none;
}
@media (prefers-reduced-motion: reduce) {
  .stamp-spin,
  .rise,
  .slide,
  .flip,
  .drop,
  .grow,
  .slam,
  .pop,
  .tile-in,
  .wall-drift,
  .rank-num,
  .in-below,
  .in-above,
  .slip-print,
  .slip-row {
    animation: none;
  }
}
</style>
