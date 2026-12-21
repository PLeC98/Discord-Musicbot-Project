<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 장면 한 장. 색 바탕과 무늬(StageField), 테두리 면과 판(StageSurface), 주인공(StageFocal, StagePack, 1위 공개), 판 위의 글을 한 장에 담는다.
     장면이 바뀌면 이 장이 통째로 들어오고 나간다(스테이지가 넘김을 맡는다). 장면 안의 박자는 같은 장 안에서 판이 스프링으로 바뀐다.
     공개 차례는 박자 시계 하나가 정한다: 판이 자라고, 주인공과 글이 들어오고, 숫자와 막대가 오르고, 마지막에 장난 한 줄이 들어온다.
     나가는 장은 마지막 props를 그대로 쥐고 있어 바뀌지 않는다 -->
<template>
  <div class="page absolute inset-0 overflow-hidden" :class="{ 'stage-light': !dark, reveal: lay.hero && !calm, instant: calm, frozen: m.frozen, bare: lay.hero }" :style="[m.paint, { '--foot-x': `${hole.x + hole.w / 2}px` }]">
    <!-- 테두리 면 아래에 깔린 층(바탕, 그림 벽, 구멍을 채운 그림)은 장 가장자리와 모서리보다 2px 안쪽에서 자른다. 가장자리 픽셀이 반쯤 걸치면 아래 층의 색이 테두리 밖으로 실선처럼 샌다(테두리 띠는 8px 이상이라 가려지는 것은 없다) -->
    <div class="absolute inset-0" :class="{ under: !lay.hero }">
      <!-- 장면 안에서 바탕이 바뀌면 옛 바탕을 얼려 두고 새 바탕이 아래에서 밀고 올라온다 -->
      <div v-if="prevField" :key="`prev-${prevField.at}`" class="absolute inset-0" :style="prevField.paint">
        <StageField v-bind="prevField.props" :playing="false" />
      </div>
      <div :key="`field-${wipeAt}`" class="absolute inset-0" :class="prevField ? 'wipe-up' : ''">
        <StageField :w="m.size.w" :h="m.size.h" :family="m.look.family" :comp="m.look.comp" :shape="m.look.shape" :motif="m.look.motif" :word="m.view.word" :playing="active && !m.still" />
      </div>
      <!-- 그림 벽은 바탕처럼 스테이지 전체에 깔고 테두리 면이 그 위를 덮는다(구멍 안을 틈 없이 채우고 둥근 모서리와 탭은 테두리가 자른다) -->
      <StageFocal v-if="view.focal.kind === 'wall'" :key="`wall-${beat}`" :focal="view.focal" :box="{ x: 0, y: 0, w: m.size.w, h: m.size.h }" :shape="m.look.shape" :zoom="zoom" :still="m.still" :wide="m.size.wide" :t="t" />
      <!-- 여는 예고의 되감기도 구멍을 채우는 바탕이라 테두리 면 아래에 깐다 -->
      <Transition name="rewind-out">
        <StageRewind v-if="view.layout === 'prompt' && view.rewind" :key="`rewind-${beat}`" :arts="view.rewind.arts" :pick="view.rewind.pick" :box="hole" :seed="view.rewind.seed" :t="t" :run="ROLL_AT" :land="promptEnd" @landed="grownFrom = $event" />
      </Transition>
      <!-- 구멍을 채운 그림도 바탕처럼 테두리 면 아래에 깐다(구멍이 그림 비율이라 그림 전체가 보인다) -->
      <StageFill v-if="fillArt" :key="`fill-${beat}`" :art="fillArt" :box="hole" :radius="lay.frame.radius" :still="calm" :from="grownFrom" />
      <!-- 시상대 판과 1위 아트의 찾기도 구멍(1위는 화면) 전체에 깐다. 끝 모습이 판과 같은 위치, 크기라 찾기가 끝나면 판이 그 자리를 이어받는다 -->
      <StageSearch v-if="plateSearch" :key="`search-${beat}`" :arts="plateSearch.search.arts" :mode="plateSearch.search.mode" :seed="plateSearch.search.seed" :target="plateSearch.pic.src" :pic="plateSearch.pic" :box="hole" :plate="plateSearch.plate" :radius="plateSearch.r" :t="t" :at="SEARCH_AT" />
      <StageSearch v-if="heroSearch && m.hero.art && lay.art && t < heroAt + 360" :key="`hero-search-${beat}`" :arts="heroSearch.arts" :mode="heroSearch.mode" :seed="heroSearch.seed" :target="m.hero.art.src" :pic="m.hero.art" :box="{ x: 0, y: 0, w: m.size.w, h: m.size.h }" :plate="heroPlate" :radius="heroPlate.r" :t="t" :at="HERO_SEARCH_AT" />
    </div>
    <StageSurface :frame="lay.frame" :bumps="liveBumps" :rest="rest" :still="calm" :hold="m.frozen && !m.instant" :loose="Boolean(showPlan)" @live="live = $event" @band="liveBand = $event" />
    <!-- 1위 공개: 1위 막대 자리에서 1위의 색이 번져 화면을 덮고 걷힌다 -->
    <div v-if="lay.hero && !calm" :key="`flood-${beat}`" class="absolute inset-0 flood pointer-events-none" :style="{ '--fx': `${floodAt.x}px`, '--fy': `${floodAt.y}px` }"></div>

    <div class="absolute inset-0">
      <!-- 줄 목록은 테두리 안쪽(구멍)으로 자른다. 옆에서 미끄러져 들어오는 줄이 테두리 위를 지나지 않고 테두리 밑에서 나온다 -->
      <div class="absolute inset-0" :style="view.focal.kind === 'list' ? holeClip : undefined">
        <StageFocal v-if="lay.art && !fillArt && view.focal.kind !== 'none' && view.focal.kind !== 'wall'" ref="focalEl" :key="`focal-${beat}`" :focal="view.focal" :box="lay.art" :shape="m.look.shape" :zoom="zoom" :still="m.still" :wide="m.size.wide" :t="t" :from="grownFrom" :playing="m.playing" :listen="listenable" @pick="emit('pick', $event)" />
      </div>

      <!-- 판 위의 글. 박자가 바뀌면 앞 박자의 글은 엷어지며 빠진다(한 번에 지우면 툭 끊긴다) -->
      <Transition name="text-out">
        <div v-if="tabNow && placed.tab && view.layout === 'text'" :key="`tab-${beat}`" class="absolute overflow-hidden" :style="tabNow.outer">
          <div class="absolute flex items-center px-5" :style="tabNow.inner">
            <div ref="tabEl" class="w-full">
              <div class="text-sm font-semibold leading-snug" :class="placed.tab === copy.joke ? 'on punch' : 'accent enter'" :style="{ animationDelay: `${placed.tab === copy.joke ? jokeAt + 140 : 120}ms` }">{{ placed.tab }}</div>
            </div>
          </div>
        </div>
      </Transition>
      <Transition name="text-out">
        <div v-if="lay.body && (view.layout === 'text' || view.layout === 'bars' || view.layout === 'tease' || view.layout === 'race' || view.layout === 'prompt')" :key="`body-${beat}`" class="absolute flex flex-col px-5" :class="bodyAlign" :style="{ ...boxOf(lay.body), transform: bodyShift }">
          <div ref="bodyEl" class="w-full" :style="fit < 1 ? { transform: `scale(${fit})`, transformOrigin: bodyOrigin } : undefined">
            <div>
              <div v-if="placed.eyebrow" class="text-sm font-semibold accent mb-1 enter" style="animation-delay: 140ms">{{ placed.eyebrow }}</div>
              <!-- 예고의 큰 글은 낱말마다 차례로 올라온다 -->
              <div v-if="view.layout === 'prompt'" class="font-round font-[820] leading-[1.12] tracking-tight on break-keep" :style="{ fontSize: `${headPx}px` }">
                <span v-for="(w, i) in words" :key="i" class="inline-block mr-[0.24em] word" :style="{ animationDelay: `${HEAD_AT + i * WORD_MS}ms` }">{{ w }}</span>
              </div>
              <div v-else class="font-round font-[820] leading-[1.04] tracking-tight on break-keep" :class="[copy.count ? 'nums' : '', copy.count && t > COUNT_AT + COUNT_MS ? 'landed' : '', answerAt ? 'pop' : 'enter']" :style="{ fontSize: `${headPx}px`, animationDelay: `${answerAt ?? HEAD_AT}ms` }">{{ shownHead }}</div>
              <div v-if="copy.roll" class="mt-3 font-round font-[860] tracking-tight on enter" :style="{ fontSize: `${rollPx}px`, animationDelay: `${ROLL_AT - 120}ms` }"><StageRoll :text="copy.roll" :t="t" :at="ROLL_AT" /></div>
              <div v-for="(l, i) in placed.lines" :key="i" class="text-sm muted text-balance enter" :class="i === 0 ? 'mt-3' : 'mt-1'" :style="{ animationDelay: `${(answerAt ? answerAt + 180 : LINES_AT) + i * 80}ms` }">{{ l }}</div>
              <div v-if="placed.joke" class="mt-2 text-base font-semibold leading-snug text-balance on punch" :style="{ animationDelay: `${jokeAt}ms` }">{{ placed.joke }}</div>
            </div>
          </div>
        </div>
      </Transition>

      <!-- 막대: 세로 막대는 머리에 값과 이름, 가로 막대는 머리 끝에(자리가 모자라면 막대 안 제자리에 멈추고 막대가 그 아래로 지나간다). 값은 막대가 자라는 만큼 카운트업되고, 막대가 오르기 시작할 때 서서히 나타난다 -->
      <template v-if="lay.bars && (view.layout === 'bars' || view.layout === 'race')">
        <template v-if="!lay.across">
          <div v-for="(b, i) in view.bars" :key="`bar-${beat}-${i}`" class="absolute flex flex-col items-center enter" :style="{ ...boxOf(barAt(i)), animationDelay: `${BAR_AT}ms` }">
            <div v-if="show && show.zoom > 0" class="cut absolute inset-x-0" :style="{ bottom: '22px', opacity: show.zoom }"></div>
            <div v-if="i === leader && show?.broken && !calm" class="burst absolute left-1/2 top-0"></div>
            <!-- 값, 이름, 버튼이 다 들어가지 않는 짧은 막대는 그 묶음을 막대 머리 위 바깥에 둔다. 바깥에서는 버튼이 막대에서 먼 쪽(맨 위)에 선다.
                 안에 담는 묶음은 막대 높이로 잘라 막대가 솟는 만큼 드러난다(덜 자란 막대 아래, 카드 밖으로 삐져나오지 않게) -->
            <div class="w-full" :class="above(i) ? 'absolute inset-x-0 bottom-full pb-2' : 'absolute inset-0 overflow-hidden'">
              <div class="flex flex-col items-center px-1 w-full" :style="{ zoom, opacity: barIn(i) * (above(i) ? 1 : roomIn(i)) }">
                <div class="flex items-center justify-center" :class="{ 'pt-3': !above(i) }">
                  <div class="font-round font-[820] nums leading-none" :class="[above(i) ? 'on-field' : 'on', { lead: i === leader && show?.broken, landed: i !== leader && show?.stopped[i] }]" :style="{ fontSize: `${fitPx(b.text, 30, barAt(i).w / zoom - 8)}px` }">{{ barText(i) }}</div>
                </div>
                <div v-if="view.layout === 'race' && i === 0 && named(0)" class="mt-2 size-9 grid place-items-center rounded-full font-round font-[850] text-xl seal seal-in">?</div>
                <!-- 이름 자리는 처음부터 잡아 둔다(이름이 붙을 때 값이 밀리지 않게) -->
                <div v-else class="mt-1 text-center font-semibold leading-tight line-clamp-2 break-keep w-full" :class="[barAt(i).w / zoom < 64 ? 'text-2xs' : 'text-xs', above(i) ? 'field-muted' : 'muted', named(i) ? 'pop' : 'opacity-0']" :aria-hidden="!named(i)">{{ unbroken(b.label) }}</div>
                <StageListen v-if="b.song" :class="above(i) ? 'order-first mb-2' : 'mt-2'" :label="b.label" :on="b.song === m.playing" :size="36" :waiting="!listenable" @pick="emit('pick', b.song)" />
              </div>
            </div>
          </div>
        </template>
        <template v-else>
          <div v-for="(b, i) in view.bars" :key="`bar-${beat}-${i}`" class="absolute flex items-center enter" :class="across[i]!.inside ? 'on' : 'on-field'" :style="{ ...across[i]!.style, animationDelay: `${BAR_AT}ms` }">
            <div class="min-w-0" :style="{ flex: `0 1 ${barAt(i).w + 12}px` }"></div>
            <div class="flex items-center gap-2 whitespace-nowrap shrink-0 tint" :style="{ zoom: across[i]!.zoom, opacity: barIn(i) }">
              <StageListen v-if="b.song" :class="{ 'order-last': across[i]!.out }" :label="b.label" :on="b.song === m.playing" :size="32" :waiting="!listenable" @pick="emit('pick', b.song)" />
              <span class="font-round font-[820] nums text-[26px] leading-none" :class="{ lead: i === leader && show?.broken, landed: i !== leader && show?.stopped[i] }">{{ barText(i) }}</span>
              <!-- 막대 안에 멈춘 값이 이름이 붙을 때 왼쪽으로 밀리지 않도록 이름 자리를 처음부터 잡아 둔다 -->
              <span class="text-sm font-semibold tint" :class="[across[i]!.inside ? 'muted' : 'field-muted', named(i) ? 'pop' : 'opacity-0']" :aria-hidden="!named(i)">{{ unbroken(b.label) }}</span>
            </div>
          </div>
        </template>
      </template>

      <!-- 가수 팩. 넘긴 카드도 테두리 위로 날아가지 않고 테두리 밑으로 빠진다 -->
      <div v-if="m.scene.kind === 'pack' && lay.art" class="absolute inset-0" :style="holeClip">
        <StagePack :cards="m.scene.cards" :step="m.inner" :copy="copy" :copies="m.packCopies ?? []" :name="m.name" :tagline="m.packTagline" :shape="m.look.shape" :zoom="zoom" :box="lay.art" :tilt="m.tilt" :still="m.still" :instant="m.instant" :frozen="m.frozen || !active" :face="m.packFace" :rush="m.packRush" @busy="emit('busy', $event)" @open="emit('open')" @turn="emit('turn', $event)" @fx="emit('fx', $event)" @shown="packShown = $event" />
      </div>

      <!-- 1위 공개: 글 묶음은 폰에서 아래에 붙고 그 위를 아트가 채운다. 가로 화면은 아트 반대쪽 칸의 세로 가운데 -->
      <template v-if="view.layout === 'hero' && m.scene.kind === 'top1'">
        <div v-if="heroArt && lay.art" :key="`hero-art-${beat}`" class="absolute" :class="{ pop: !heroSearch }" :style="{ ...boxOf(heroPlate), animationDelay: '360ms' }">
          <div v-if="!heroSearch || t >= heroAt + 360" class="relative size-full overflow-hidden plate" :style="{ borderRadius: `${heroPlate.r}px` }">
            <img :src="heroArt.src" alt="" class="absolute max-w-none" :style="cropStyle(heroArt, heroPlate.w / heroPlate.h)" />
          </div>
        </div>
        <div v-else-if="lay.art" :key="`hero-cal-${beat}`" class="absolute enter" :style="{ ...heroCal, animationDelay: '520ms' }">
          <StageCalendar :values="m.hero.days" :first="(m.scene.start + 4) % 7" :weeks="m.hero.weeks" :shape="m.look.shape" :delay="700" :still="calm" class="w-full hero-cal" />
        </div>
        <div :key="`hero-${beat}`" class="absolute flex flex-col on-hero-text" :class="m.size.wide ? 'justify-center' : 'justify-end'" :style="heroText">
          <div ref="heroEl">
            <div class="text-sm font-semibold opacity-80 enter" :style="{ animationDelay: `${heroAt + 380}ms` }">{{ copy.tab }}</div>
            <div class="font-round font-[880] leading-[0.95] tracking-tight mt-1 break-keep line-clamp-3 enter" :style="{ fontSize: `${heroPx}px`, animationDelay: `${heroAt + 460}ms` }">{{ copy.head }}</div>
            <div class="text-base font-semibold mt-2 enter" :style="{ animationDelay: `${heroAt + 560}ms` }">{{ m.hero.by }}</div>
            <StageCalendar v-if="heroArt" :values="m.hero.days" :first="(m.scene.start + 4) % 7" :cols="m.hero.weeks ? undefined : 15" :weeks="m.hero.weeks" :shape="m.look.shape" :delay="heroAt + 900" :still="calm" class="w-full mt-4 hero-cal" :class="m.hero.weeks ? 'max-h-24' : ''" />
            <div class="text-sm mt-3 opacity-80 nums enter" :style="{ animationDelay: `${heroAt + 1500}ms` }">{{ copy.lines[0] }}</div>
            <div class="text-base mt-1.5 font-semibold punch" :style="{ animationDelay: `${jokeAt}ms` }">{{ copy.joke }}</div>
          </div>
        </div>
      </template>
    </div>
    <!-- 더 보기: 장면마다 같은 자리의 배경을 채운 동그란 버튼(휴대폰은 아래 띠의 왼쪽에서 다음 버튼과 같은 줄, 넓은 화면은 왼쪽 아래 모서리). 공개가 끝나면 나타난다.
         문구는 첫 공백 앞(Top)을 작게, 뒤(20)를 크게 두 줄로 나눠 쓴다 -->
    <button v-if="view.more" type="button" class="absolute left-3 z-10 size-12 flex flex-col items-center justify-center rounded-full more-button motion-press active:scale-95" :class="{ waiting: !moreReady }" :style="{ bottom: `${moreBottom}px` }" :aria-label="view.more.title" :aria-hidden="!moreReady || undefined" :tabindex="moreReady ? undefined : -1" @pointerdown.stop @pointerup.stop @click.stop="moreReady && emit('more')">
      <span class="text-2xs font-semibold leading-none">{{ moreLines[0] }}</span>
      <span class="text-base font-bold leading-none mt-0.5 font-round">{{ moreLines[1] }}</span>
    </button>
    <!-- 장에 붙어 함께 넘어가는 조작(공유 버튼). 덮일 때 장과 같이 어두워지게 그늘 밑에 둔다.
         --foot-x는 구멍(판)의 가로 가운데다. 넓은 화면에서 판이 한쪽으로 치우쳐도 버튼이 판 아래 가운데에 온다 -->
    <slot />
    <div class="shade absolute inset-0 pointer-events-none"></div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useResizeObserver } from "@vueuse/core";
import { dark } from "../../theme/theme.ts";
import type { ShapeName } from "../../../../src/rules/recap-shapes.ts";
import type { StoryScene } from "../../utils/story-plan.ts";
import { formatNumber } from "../../utils/locale.ts";
import { useShareArt } from "../../utils/big-art.ts";
import type { Family, View } from "../../utils/story-view.ts";
import type { Copy } from "../../utils/story-plan.ts";
import StageField from "./StageField.vue";
import StageSurface from "./StageSurface.vue";
import StageFocal from "./StageFocal.vue";
import StagePack from "./StagePack.vue";
import StageCalendar from "./StageCalendar.vue";
import StageRoll from "./StageRoll.vue";
import StageSearch from "./StageSearch.vue";
import StageFill from "./StageFill.vue";
import StageRewind from "./StageRewind.vue";
import StageListen from "./StageListen.vue";
import { HERO_SEARCH_AT, SEARCH_AT, searchEnd } from "./stage-search.ts";
import { artNow, artOf, cropStyle, plateOf, type Art } from "./stage-art.ts";
import { HERO_BOTTOM, READ_MIN_PX, SIDE_TAB_MIN_H, barsLayout, fillLayout, packLayout, promptLayout, restFrame, textLayout, top1Layout, type Box, type Comp, type StageLayout, type StageSize } from "./stage-layout.ts";
import { bumpBox, type Bump, type Frame } from "./surface.ts";
import { REWIND_STOP_MS, SLIP_PRINT_MS, SLIP_ROW_MS, easeOutExpo, rollEnd, span, stageAfter, useBeatClock } from "./stage-time.ts";
import { planShow } from "./stage-show.ts";

/**
 * 장 하나를 그리는 재료. index: 장면 차례, inner: 장면 안 박자, look: 무늬 계열과 짜임, 색 변형, 모양, paint: 이 박자의 색 변수,
 * size: 스테이지 크기(잰 글 높이는 장이 따로 잰다), tilt: 팩 기울기(도), hero: 1위 공개의 아트와 달력, still: 동작 줄이기, instant: 공개 없이 끝 모습(뒤로 넘겨 돌아온 박자, 공개 중에 눌러 건너뛴 박자),
 * frozen: 공개를 시작하지 않고 멈춘 모습(끄는 동안 밑에서 따라 올라오는 다음 장. 손을 떼면 같은 모습에서 진짜 장이 이어받는다)
 */
export type PageModel = {
  scene: StoryScene;
  index: number;
  inner: number;
  view: View;
  look: { family: Family; comp: Comp; shape: ShapeName; motif: number };
  paint: Record<string, string>;
  size: Omit<StageSize, "textH" | "tabH" | "heroTextH">;
  name: string;
  packTagline: string;
  tilt: number;
  /** 가수 카드 앞면의 짜임 */
  packFace: "window" | "badge";
  hero: { art: Art | null; by: string; days: number[]; weeks: boolean };
  still: boolean;
  instant: boolean;
  frozen?: boolean;
  /** 팩 장면의 박자마다의 글 */
  packCopies?: Copy[];
  /** 팩을 서두르라는 신호(바뀔 때마다 한 번) */
  packRush?: number;
  /** 지금 재생 중인 곡의 줄 키(지금 보는 장만) */
  playing?: string | null;
};

/** active: 지금 보는 장(나가는 장은 무늬를 멈춘다) */
const props = defineProps<{ m: PageModel; active: boolean }>();
const shareArt = useShareArt();
/** 1위 아트(공유 메뉴의 장에서 내보낼 이미지에 넣지 못했으면 없는 것으로 그린다) */
const heroArt = computed(() => (props.m.hero.art && shareArt(props.m.hero.art.src) ? props.m.hero.art : null));
/** fx: 팩이 뜯기고 카드가 뒤집히는 순간(소리, 진동은 스테이지가 낸다) */
/** ready: 이 박자의 공개가 다 끝났다(장난 한 줄까지). 박자마다 한 번. busy: 팩이 열리는 중이거나 1위 카드가 뒤집히기 전이다 */
/** fx의 stop, break: 막대가 멈추고 1위가 치고 나가는 순간. pick: 막대의 곡을 눌러 골랐다(줄 키) */
const emit = defineEmits<{ open: []; turn: [dir: 1 | -1]; fx: [kind: "tear" | "flip" | "top" | "stop" | "break" | "found"]; ready: []; pick: [key: string]; more: []; busy: [on: boolean] }>();

const view = computed(() => props.m.view);
const copy = computed<Copy>(() => props.m.view.copy);
const zoom = computed(() => props.m.size.zoom);
const beat = computed(() => `${props.m.index}-${props.m.inner}`);
const calm = computed(() => props.m.still || props.m.instant);
// 시계는 이 장에서 시계를 읽는 마지막 것(더 보기, 소리 차례는 장난 한 줄 뒤 400ms, 되감기는 곡에 선 뒤 320ms)이 끝나면 선다
const t = useBeatClock(
  () => beat.value,
  () => calm.value,
  () => Boolean(props.m.frozen),
  () => Math.max(jokeAt.value + CLOCK_TAIL_MS, view.value.rewind ? promptEnd.value + REWIND_STOP_MS + 320 + CLOCK_TAIL_MS : 0),
);

// 잰 글 높이(화면 px). 판 크기가 글을 따른다
const bodyEl = ref<HTMLElement | null>(null);
const tabEl = ref<HTMLElement | null>(null);
const heroEl = ref<HTMLElement | null>(null);
const textH = ref(0);
const tabH = ref(0);
const heroTextH = ref(300);
useResizeObserver(bodyEl, ([e]) => (textH.value = Math.round(e?.contentRect.height ?? 0)));
useResizeObserver(tabEl, ([e]) => (tabH.value = Math.round(e?.contentRect.height ?? 0)));
// 배치 크기로 잰다(화면 크기로 재면 공유 미리보기처럼 줄여 그린 장에서 작게 잡힌다)
useResizeObserver(heroEl, ([e]) => {
  const h = e?.borderBoxSize?.[0]?.blockSize;
  if (h) heroTextH.value = Math.round(h);
});
// 판에 다 들어가지 않는 긴 글은 판을 키우다가 상한에 닿으면 글 묶음을 줄여 그린다(판의 가장 작은 글자인 text-sm 14px이 READ_MIN_PX보다 작아지지 않는 배율까지).
// 상한은 위아래 판이면 스테이지 높이의 절반, 옆 띠면 주인공 칸과 같은 높이(stage-layout의 slots, 탭이 있으면 탭 위까지)
const FIT_MIN = READ_MIN_PX / 14;
const roomH = computed(() => {
  const { h, chrome, foot } = props.m.size;
  const comp = props.m.look.comp;
  const tab = copy.value.joke && h >= SIDE_TAB_MIN_H ? tabH.value + 28 : 0;
  return comp === "left" || comp === "right" ? h - chrome - foot - 40 - tab : h * 0.5 - 36;
});
const fit = computed(() => (textH.value > roomH.value ? Math.max(FIT_MIN, roomH.value / textH.value) : 1));
const size = computed<StageSize>(() => ({ ...props.m.size, textH: textH.value * fit.value, tabH: tabH.value, heroTextH: heroTextH.value, slack: slack.value, joke: Boolean(copy.value.joke) }));

// 세로 글 장면에서 주인공이 구멍보다 작으면 남는 높이(slack)를 짜임에 넘겨 위아래로 나눈다. 주인공은 대개 폭에 묶여 구멍이 줄어도 크기가 그대로라
// 잰 차이를 더해 가면 몇 번 안에 멈춘다. 박자나 스테이지 크기가 바뀌면 처음부터 다시 잰다
const focalEl = ref<{ $el: HTMLElement } | null>(null);
const slack = ref(0);
/** 주인공 위아래에 남기는 틈(px) */
const SLACK_PAD = 20;
const slackTurns = ref(0);
watch([beat, () => props.m.size.w, () => props.m.size.h, () => props.m.look.comp], () => {
  slack.value = 0;
  slackTurns.value = 0;
});

// 판 대신 구멍을 채울 그림과 그 비율. 그림을 받기 전에는 판 짜임을 쓴다(미리 받아 두므로 대개 처음부터 있다)
const fillUrl = computed(() => {
  const f = view.value.focal;
  return view.value.layout === "text" && f.kind === "plate" && f.fill && f.art ? f.art : null;
});
const fillPic = ref<Art | null>(null);
watch(
  fillUrl,
  (url) => {
    fillPic.value = url ? (artNow(url) ?? null) : null;
    if (url && artNow(url) === undefined) void artOf(url).then((got) => fillUrl.value === url && (fillPic.value = got));
  },
  { immediate: true },
);
const fillArt = computed(() => (fillPic.value ? fillUrl.value : null));
const plays = computed(() => (props.m.scene.kind === "top1" ? props.m.scene.race.map((e) => e.plays) : []));
const lay = computed<StageLayout>(() => {
  const v = view.value;
  const z = size.value;
  if (v.layout === "bars")
    return barsLayout(
      v.bars.map((b) => b.value),
      props.m.look.comp,
      z,
      v.order,
    );
  if (v.layout === "pack") return packLayout(z);
  if (v.layout === "prompt") return promptLayout(props.m.look.comp, z);
  if (v.layout === "tease" || v.layout === "race" || v.layout === "hero") return top1Layout(v.layout, plays.value, z, v.layout === "hero" ? (v.sorted ?? v.order) : v.order);
  if (fillPic.value) return fillLayout(props.m.look.comp, z, fillPic.value.square ? 1 : fillPic.value.aspect);
  return textLayout(props.m.look.comp, z);
});
watch(
  [() => lay.value.art, textH, tabH],
  () => {
    const comp = props.m.look.comp;
    const root = focalEl.value?.$el;
    const art = lay.value.art;
    if (!root || !art || view.value.layout !== "text" || (comp !== "top" && comp !== "bottom") || slackTurns.value >= 4) return;
    // 주인공 칸은 격자 가운데 놓기라 흐름 안의 자식이 위아래로 쌓인다. 높이는 배치 크기로 잰다(들어오는 움직임의 변형에 흔들리지 않고, svg에는 offsetHeight가 없다)
    const used = [...root.children].filter((k) => getComputedStyle(k).position !== "absolute").reduce((n, k) => n + k.clientHeight, 0);
    const extra = art.h - used - 2 * SLACK_PAD;
    if (!used || !Number.isFinite(extra) || Math.abs(extra) < 4) return;
    slackTurns.value += 1;
    slack.value = Math.max(0, slack.value + extra);
  },
  { flush: "post" },
);
// 다 선 뒤 막대를 옮길 자리
const laySorted = computed<StageLayout | null>(() => {
  const v = view.value;
  if (!v.sorted) return null;
  if (v.layout === "bars")
    return barsLayout(
      v.bars.map((b) => b.value),
      props.m.look.comp,
      size.value,
      v.sorted,
    );
  if (v.layout === "race") return top1Layout("race", plays.value, size.value, v.sorted);
  return null;
});
const rest = computed(() => restFrame(size.value));
// 테두리 안 구멍(판이 자라기 전의 띠 안쪽)
const hole = computed<Box>(() => {
  const f = lay.value.frame;
  return { x: f.band.left, y: f.band.top, w: f.w - f.band.left - f.band.right, h: f.h - f.band.top - f.band.bottom };
});
const boxOf = (b: Box) => ({ left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
// 글은 구멍이나 탭 쪽에 붙는다(판 가운데나 먼 끝에 두면 주인공과 떨어진다). 가로 장면의 옆 띠는 주인공 칸의 세로 가운데에 놓인다
const bodyAlign = computed(() => {
  const comp = props.m.look.comp;
  if (view.value.layout === "bars") return "justify-center";
  if (view.value.layout === "prompt") return props.m.size.wide ? "justify-center" : comp === "top" ? "justify-end pb-6" : "justify-start pt-6";
  if (props.m.size.wide) return "justify-center";
  return comp === "bottom" ? "justify-start pt-4" : comp === "top" ? "justify-end pb-4" : "justify-center";
});
const bodyOrigin = computed(() => (props.m.look.comp === "bottom" ? "0 0" : "0 50%"));

// 판 위 탭은 읽는 차례를 따른다: 아래 판은 탭이 장면 이름(먼저 읽힘), 위 판과 가로 띠는 장면 이름을 판 머리로 올리고 탭이 장난 한 줄, 옆 판은 탭 없이 장면 이름을 판 머리에
type Placed = { eyebrow?: string; tab?: string; head: string; lines: string[]; joke?: string };
const placed = computed<Placed>(() => {
  const c = copy.value;
  const v = view.value;
  if (v.layout !== "text") return { eyebrow: c.tab, head: c.head, lines: c.lines, joke: c.joke };
  const comp = props.m.look.comp;
  if (comp === "side" || !lay.value.tab) return { eyebrow: c.tab, head: c.head, lines: c.lines, joke: c.joke };
  if (comp === "top" || comp === "left" || comp === "right") return { eyebrow: c.tab, tab: c.joke, head: c.head, lines: c.lines };
  return { tab: c.tab, head: c.head, lines: c.lines, joke: c.joke };
});

// 1위 공개의 아트를 미끼 사이에서 찾으면 아트가 정해진 뒤로 글이 그만큼 밀린다. heroAt: 찾지 않을 때보다 늦어지는 시간(ms)
const heroSearch = computed(() => (view.value.layout === "hero" && !props.m.still ? view.value.search : undefined));
const heroAt = computed(() => (heroSearch.value && !calm.value ? HERO_SEARCH_AT + searchEnd(heroSearch.value.mode) - 360 : 0));
// 시상대 판의 찾기: 판의 위치, 크기는 StageFocal과 같은 계산(plateOf)으로 정한다(어긋나면 판이 이어받을 때 튄다)
const searchPic = ref<Art | null>(null);
const searchUrl = computed(() => {
  const f = view.value.focal;
  return f.kind === "plate" && f.search && f.art && !f.round ? f.art : null;
});
watch(
  searchUrl,
  async (url) => {
    searchPic.value = null;
    if (!url) return;
    const got = await artOf(url);
    if (searchUrl.value === url) searchPic.value = got;
  },
  { immediate: true },
);
const plateSearch = computed(() => {
  const f = view.value.focal;
  const a = lay.value.art;
  const pic = searchPic.value;
  if (f.kind !== "plate" || !f.search || !a || !pic || fillArt.value || t.value >= SEARCH_AT + searchEnd(f.search.mode)) return null;
  const p = plateOf(a, pic);
  return { search: f.search, pic, plate: { x: a.x + (a.w - p.w) / 2, y: a.y + (a.h - p.h) / 2, w: p.w, h: p.h }, r: p.r };
});
// 되감기가 첫 곡에 선 칸. 다음 박자의 판이나 구멍을 채운 그림이 처음 놓일 때 이 칸에서 자라 나오고, 그 뒤로는 비운다
const grownFrom = ref<(Box & { r: number }) | null>(null);
watch(beat, () => (grownFrom.value = null), { flush: "post" });
// 되감기가 첫 곡에 멈추는 순간, 시상대와 1위 찾기가 그림을 찾아 판에 놓는 순간을 알린다(스테이지는 이때 붙잡아 둔 소리를 터뜨리고 곡 이름을 보인다)
const foundAt = computed(() => {
  const f = view.value.focal;
  if (view.value.rewind) return promptEnd.value + REWIND_STOP_MS;
  if (f.kind === "plate" && f.search) return SEARCH_AT + searchEnd(f.search.mode);
  if (heroSearch.value) return heroAt.value + 360;
  return null;
});
watch(t, (now, was) => {
  const at = foundAt.value;
  if (at === null || !props.active || calm.value || props.m.frozen || !Number.isFinite(now)) return;
  if (was < at && now >= at) emit("fx", "found");
});

// 공개 차례(ms): 글 머리, 둘째 줄, 숫자 세기. 장난 한 줄은 주인공의 공개가 끝난 뒤에 들어온다(먼저 보이면 웃음이 김빠진다)
const HEAD_AT = 260;
const LINES_AT = 440;
const COUNT_AT = 300;
const COUNT_MS = 1100;
const BAR_AT = 260;
/** 예고: 낱말 사이(ms), 굴러가는 숫자가 구르기 시작하는 때(ms) */
const WORD_MS = 110;
const words = computed(() => copy.value.head.split(/\s+/).filter(Boolean));
const ROLL_AT = computed(() => HEAD_AT + words.value.length * WORD_MS + 260);
/** 예고의 글과 굴러가는 숫자가 다 선 때(ms) */
const promptEnd = computed(() => (copy.value.roll ? rollEnd(copy.value.roll, ROLL_AT.value) : HEAD_AT + words.value.length * WORD_MS + 420));
const revealEnd = computed(() => {
  const v = view.value;
  if (showPlan.value) return showPlan.value.end;
  if (v.layout === "prompt") return promptEnd.value + (v.rewind ? REWIND_STOP_MS - 1000 : 0);
  if (v.layout === "hero") return heroAt.value + 1500;
  if (v.layout === "tease" || v.layout === "pack") return 500;
  if (copy.value.count) return COUNT_AT + COUNT_MS;
  return focalEnd(v.focal);
});
/** 주인공이 다 선 때(ms) */
function focalEnd(f: View["focal"]): number {
  if (f.kind === "calendar") return 200 + Math.min(1400, f.values.length * 45) + 300;
  if (f.kind === "list") return 180 + f.rows.length * 90 + 300;
  if (f.kind === "faces") return 160 + f.rows.length * 80 + 300;
  if (f.kind === "months") return monthsEnd(f.months.filter((x) => x.artist && x.artist === f.top).length);
  if (f.kind === "stamp") return 1300;
  if (f.kind === "slip") return SLIP_PRINT_MS + f.rows.length * SLIP_ROW_MS + 700;
  if (f.kind === "plate" && f.search) return SEARCH_AT + searchEnd(f.search.mode) + 900;
  if (f.kind === "plate" && f.place) return 1560;
  return 700;
}
/** 달 칸이 다 놓인 뒤 1위 가수의 칸이 하나씩 켜진다 */
const monthsEnd = (wins: number) => 120 + 12 * 50 + 300 + wins * 140;
const jokeAt = computed(() => Math.max(900, revealEnd.value + 250));
/** 장난 한 줄 뒤로 시계가 더 도는 길이(ms). 그 뒤에 켜지는 것(더 보기 jokeAt + 200, 소리 jokeAt + 400)까지 */
const CLOCK_TAIL_MS = 500;

// 큰 숫자는 박자에 들어올 때 카운트업된다
const shownHead = computed(() => {
  const c = copy.value.count;
  if (!c) return copy.value.head;
  const k = easeOutExpo(span(t.value, COUNT_AT, COUNT_MS));
  return `${formatNumber(Math.round(c.to * k))}${c.unit}`;
});

// 막대 공개: 함께 오르다 작은 것부터 멈추고, 둘이 나란히 멈칫한 뒤 1위가 치고 나간다(stage-show)
const showPlan = computed(() => {
  const v = view.value.layout;
  if (v !== "bars" && v !== "race") return null;
  return planShow(
    lay.value.bumps.map((b) => b.depth),
    BAR_AT,
    { race: v === "race", sort: Boolean(laySorted.value), floor: 96 },
  );
});
const show = computed(() => showPlan.value?.at(calm.value ? Number.POSITIVE_INFINITY : t.value) ?? null);
// 막대 장면의 머리는 답(가장 큰 막대)이라 1위가 치고 나간 뒤에 들어온다. 장면 이름(eyebrow)은 처음부터
// 찾기가 있는 판은 판이 정해진 뒤에 곡 이름이 들어온다(먼저 보이면 찾는 동안 답을 안다)
const answerAt = computed(() => {
  const f = view.value.focal;
  if (f.kind === "plate" && f.search) return SEARCH_AT + searchEnd(f.search.mode) + 80;
  return view.value.layout === "bars" ? showPlan.value?.doneAt : undefined;
});
// 이름은 그 막대가 멈춘 뒤에 붙는다(함께 오르는 동안은 어느 막대가 몇 위인지 모른다). 경쟁의 2위 이름과 1위의 물음표는 1위가 치고 나간 뒤에
const named = (i: number) => {
  const s = show.value;
  if (!s) return true;
  if (view.value.layout === "race" && i <= 1) return s.broken;
  return s.stopped[i] ?? true;
};
const leader = computed(() => {
  const bs = view.value.bars;
  return bs.reduce((best, b, i) => (b.value > (bs[best]?.value ?? -1) ? i : best), 0);
});
// 막대마다의 듣기 버튼은 공개가 다 끝난 뒤에 나온다(오르는 막대 위에서 누를 일이 없고, 먼저 보이면 답을 가린다)
const listenable = computed(() => props.active && !props.m.frozen && (!showPlan.value || calm.value || t.value >= showPlan.value.end));
// 더 보기 버튼은 장난 한 줄까지 들어온 뒤에, 가수 팩은 1위 카드가 뒤집힌 뒤에 누를 수 있다
const packShown = ref(false);
const moreReady = computed(() => props.active && !props.m.frozen && (props.m.scene.kind === "pack" ? packShown.value && props.m.inner === props.m.scene.cards.length : calm.value || t.value >= jokeAt.value + 200));
/** 더 보기 버튼(48px)의 아래 여백(px): 휴대폰은 아래 띠(높이 foot + 8)의 세로 가운데에 오게 한다 */
const moreBottom = computed(() => (props.m.size.foot ? (props.m.size.foot + 8 - 48) / 2 : 16));
const moreLines = computed(() => {
  const text = view.value.more?.button ?? "";
  const cut = text.indexOf(" ");
  return cut < 0 ? ["", text] : [text.slice(0, cut), text.slice(cut + 1)];
});
/** 세로 막대 안에 값, 이름, 버튼(LISTEN_TALL)이나 값과 이름(LABEL_TALL)을 위아래로 담는 데 드는 높이(px, 배율을 곱하기 전) */
const LISTEN_TALL = 116;
const LABEL_TALL = 64;
// 다 자란 막대 높이로 정한다(자라는 동안의 높이로 정하면 묶음이 막대 안팎을 오간다)
const above = (i: number) => (lay.value.bars?.[i]?.h ?? 0) / zoom.value < (view.value.bars[i]?.song ? LISTEN_TALL : LABEL_TALL);
// 막대가 멈추고 1위가 치고 나갈 때의 딸깍(소리는 스테이지가 낸다)
const stopsDone = computed(() => (show.value ? show.value.stopped.filter(Boolean).length + (show.value.broken ? 1 : 0) : 0));
watch(stopsDone, (now, old) => {
  if (!props.active || calm.value || props.m.frozen || now <= old) return;
  emit("fx", show.value?.broken && now === (show.value.stopped.length || 0) + 1 ? "break" : "stop");
});
// 판의 목표: 막대는 공개 차례의 높이와 자리, 장난 한 줄을 담는 탭은 장난이 들어올 때 자란다
const liveBumps = computed<Bump[]>(() => {
  const l = lay.value;
  const s = show.value;
  if (s) {
    // 자리 바꾸기는 정해진 시간 동안 고르게 미끄러진다(목표를 한 번에 바꾸면 스프링이 순식간에 옮겨 툭 바뀐다)
    const to = s.sort > 0 ? laySorted.value?.bumps : undefined;
    const k = s.sort;
    const mix = (a: number, z: number | undefined) => (z === undefined ? a : a + (z - a) * k);
    return l.bumps.map((b, i) => ({ ...b, from: mix(b.from, to?.[i]?.from), to: mix(b.to, to?.[i]?.to), depth: s.depth[i] ?? b.depth }));
  }
  if (view.value.layout === "text" && placed.value.tab && placed.value.tab === copy.value.joke && t.value < jokeAt.value) return l.bumps.map((b) => ({ ...b, depth: 0 }));
  return l.bumps;
});
// 공개가 다 끝나면(장난 한 줄까지) 스테이지에 알린다. 막대 공개 차례를 쓰니 그 정의 뒤에 둔다
watch(
  () => props.active && (calm.value || t.value >= jokeAt.value + 400),
  (done) => done && emit("ready"),
  { immediate: true },
);
// 판이 지금 있는 자리(스프링이 움직이는 동안의 실제 상자). 막대 머리의 글이 막대를 따라간다
const live = ref<Box[]>([]);
const barAt = (i: number): Box => {
  const target = lay.value.bars?.[i] ?? { x: 0, y: 0, w: 0, h: 0 };
  const now = live.value[i];
  return now && now.w > 0 && now.h > 0 ? now : { ...target, w: target.w, h: 0, y: target.y + target.h };
};
// 글 판이 자라는 동안 글은 판의 안쪽 가장자리를 따라온다(끝 자리에 먼저 서 있으면 아직 덜 자란 판 밖, 그림 위에 걸린다)
const liveBand = ref<Frame["band"] | null>(null);
const bodyShift = computed(() => {
  const now = liveBand.value;
  const to = lay.value.frame.band;
  if (!now || calm.value) return undefined;
  const comp = props.m.look.comp;
  const dx = comp === "right" ? to.right - now.right : comp === "left" ? now.left - to.left : 0;
  const dy = comp === "bottom" ? to.bottom - now.bottom : comp === "top" ? now.top - to.top : 0;
  return Math.abs(dx) + Math.abs(dy) > 0.5 ? `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)` : undefined;
});
// 지금 테두리 안쪽(판이 자라는 동안은 자라는 띠를 따른다)
const holeClip = computed(() => {
  const b = calm.value ? lay.value.frame.band : (liveBand.value ?? lay.value.frame.band);
  return { clipPath: `inset(${b.top}px ${b.right}px ${b.bottom}px ${b.left}px round ${lay.value.frame.radius}px)` };
});
// 탭 글은 자라는 탭 안에 담겨 탭의 앞 끝을 따라 나온다(끝 자리에 먼저 서 있으면 덜 자란 탭 밖, 아래 글 위에 걸린다)
const tabNow = computed(() => {
  const to = lay.value.tab;
  if (!to) return undefined;
  const edge = lay.value.bumps[0]?.edge;
  const now = calm.value ? to : (live.value[0] ?? { ...to, w: 0, h: 0 });
  const left = edge === "left" ? now.w - to.w : edge === "right" ? 0 : to.x - now.x;
  const top = edge === "top" ? now.h - to.h : edge === "bottom" ? 0 : to.y - now.y;
  return { outer: boxOf(now), inner: { left: `${left}px`, top: `${top}px`, width: `${to.w}px`, height: `${to.h}px` } };
});
// 막대 머리의 값: 막대가 자라는 만큼 카운트업된다. 높이를 값으로 읽는 눈금은 모든 막대가 같이 쓴다
// (막대마다 제 최종 높이에 견주면 나란히 선 막대의 값이 달라진다. 높이는 최소 높이가 있어 값에 비례하지 않는다)
const barNum = (text: string) => /^([\d,.]+)(.*)$/.exec(text);
const barText = (i: number) => {
  const b = view.value.bars[i];
  if (!b) return "";
  const m = barNum(b.text);
  if (!m) return b.text;
  const k = show.value?.rise[i] ?? 1;
  if (k >= 1) return b.text;
  const full = lay.value.bumps.map((x) => x.depth);
  const h = k * (full[i] ?? 0);
  // (최종 높이, 값)을 낮은 것부터 이은 꺾은선에서 지금 높이의 값
  const marks = view.value.bars.flatMap((x, j) => {
    const n = barNum(x.text);
    return n && full[j] ? [[full[j], Number(n[1]!.replaceAll(",", ""))] as const] : [];
  });
  marks.sort((a, c) => a[0] - c[0]);
  let [d0, v0] = [0, 0];
  let v = 0;
  for (const [d, n] of marks) {
    if (h <= d) {
      v = v0 + ((n - v0) * (h - d0)) / Math.max(1, d - d0);
      break;
    }
    [d0, v0, v] = [d, n, n];
  }
  // 최소 높이에 함께 선 막대들은 꺾은선에서 같은 값을 읽으니 제 값을 넘지 않게 한다(2%로 올랐다가 1%로 내려앉지 않게)
  return `${formatNumber(Math.round(Math.min(v, Number(m[1]!.replaceAll(",", "")))))}${m[2]}`;
};
// 가로 막대의 글자: 다 자란 막대 바깥에 자리가 있으면 머리 끝 바깥을 따라가고, 없으면 머리 끝을 따라가다 다 자란 막대 안의
// 제자리(머리 안쪽 16px)에 멈추고 막대가 그 아래로 지나간다. 글자 칸의 오른쪽 끝을 그 제자리에 두고 앞쪽 빈 칸이 줄어들며 글자를 멈춰 세운다.
// inside: 지금 글자가 막대에 얹혔는가(글자색), out: 다 자란 막대 바깥에 서는가(바깥이면 버튼이 막대에서 먼 쪽 끝에 선다)
const across = computed(() =>
  view.value.bars.map((b, i) => {
    const box = barAt(i);
    const full = lay.value.bars?.[i] ?? box;
    const end = box.x + box.w;
    const fullEnd = full.x + full.w;
    // 막대 사이 간격(px)이 글 묶음(버튼 32px)보다 좁으면 묶음을 함께 줄인다(낮은 창에서 막대가 가늘어져도 글이 옆 막대를 덮지 않게)
    const pitch = Math.min(...(lay.value.bars ?? []).filter((_, j) => j !== i).map((o) => Math.abs(o.y - full.y)));
    const k = Math.max(0.6, Math.min(1, (pitch * 0.92) / (36 * zoom.value)));
    const base = (estimate(b.text, 26 * 0.62) + estimate(b.label, 14 * 0.62) + 8 + (b.song ? 40 : 0)) * zoom.value;
    // 바깥 자리는 구멍의 오른쪽 끝까지다(옆의 글 판을 넘보지 않는다)
    const edge = props.m.size.w - lay.value.frame.band.right;
    const outRoom = edge - fullEnd - 24;
    const inRoom = full.w - 24;
    // 바깥, 안 차례로 들어가는 쪽에 둔다. 둘 다 모자라면 넓은 쪽에 두고 묶음을 그 자리에 맞게 줄인다(막대 끝에 걸쳐 카드 밖으로 밀리지 않게)
    const settle = outRoom < base * k && (inRoom >= base * k || inRoom > outRoom);
    const fit = Math.max(0.6, Math.min(k, (settle ? inRoom : outRoom) / base));
    const need = base * fit;
    const right = settle ? fullEnd - 16 : edge;
    const inside = settle && Math.min(end + 12, right - need) < end;
    return { inside, out: !settle, zoom: zoom.value * fit, style: { left: `${box.x}px`, top: `${box.y}px`, height: `${box.h}px`, width: `${Math.max(0, right - box.x)}px` } };
  }),
);
// 막대 글자의 불투명도: 막대가 제 최종 높이의 20%까지 오르는 동안 다 나타난다. 오르기 전에 0이 먼저 보이지 않게 한다
const barIn = (i: number) => Math.min(1, (show.value?.rise[i] ?? 1) * 5);
// 막대 안에 담는 값은 구멍 바닥 위로 솟은 막대가 값 한 줄(위 여백 12px와 글 30px)을 다 담은 뒤에 나타난다(바닥에서 기다리는 낮은 막대에 잘린 글자가 남지 않게)
const roomIn = (i: number) => {
  const risen = (props.m.size.h - lay.value.frame.band.bottom - barAt(i).y) / zoom.value;
  return Math.min(1, Math.max(0, (risen - 42) / 18));
};
const estimate = (text: string, em: number) => [...text].reduce((n, ch) => n + (/[ᄀ-ￜ]/.test(ch) ? em / 0.62 : em), 0);

// 큰 글자의 가장 긴 낱말이 칸 안쪽 너비에 들어가는 크기(px, zoom 전). 굵은 둥근 글꼴의 로마자, 숫자는 글자당 0.62em, 한자, 가나, 한글은 1em으로 어림한다.
// 좁은 스테이지에서 "Paradise", "10,736분"이 낱말 가운데서 끊기지 않게
function fitPx(text: string, base: number, room: number): number {
  const ems = Math.max(1, ...text.split(/\s+/).map((w) => [...w].reduce((n, ch) => n + (/[ᄀ-ￜ]/.test(ch) ? 1 : 0.62), 0)));
  return Math.max(18, Math.min(base, Math.floor(room / ems)));
}
// 글 판의 글은 두 종류다. 읽는 글(머리말, 문장 머리, 사실 줄, 장난)은 대시보드 글자 토큰 크기 그대로 두고 무대 배율을 받지 않는다.
// 큰 글자(세는 숫자, 짧은 답 낱말, 굴러가는 날짜, 그림이 채운 장면의 머리)는 그림처럼 무대 배율(zoom)을 곱한다
/** 머리가 이 글자 수 이하이면 문장이 아니라 답 낱말로 보고 큰 글자로 둔다 */
const ANSWER_CHARS = 8;
const headPx = computed(() => {
  const head = copy.value.count ? `${formatNumber(copy.value.count.to)}${copy.value.count.unit}` : copy.value.head;
  const n = [...head].length;
  const room = (lay.value.body?.w ?? size.value.w) - 40;
  if (fillArt.value && lay.value.body) return Math.round(fillHeadPx(head, room / zoom.value, (lay.value.body.h - FILL_REST_H) / zoom.value) * zoom.value);
  if (view.value.layout === "prompt") return fitPx(head, 24, room);
  if (copy.value.count) return fitPx(head, Math.round(68 * zoom.value), room);
  if (n <= ANSWER_CHARS) return fitPx(head, Math.round(36 * zoom.value), room);
  return fitPx(head, n > 28 ? 20 : 24, room);
});
const rollPx = computed(() => fitPx(copy.value.roll ?? "", Math.round(36 * zoom.value), (lay.value.body?.w ?? size.value.w) - 40));
/** 그림이 구멍을 채운 장면의 글 판에서 머리 말고 다른 줄(장면 이름, 사실, 장난)이 쓰는 높이(px) */
const FILL_REST_H = 120;
/** 그림이 채운 장면의 머리 최대 크기(px, 배율 1). 곡 이름이 장면 안에서 혼자 튀지 않을 만큼 */
const FILL_HEAD_MAX = 44;
// 그림이 구멍을 채운 장면의 머리: FILL_HEAD_MAX에서 시작해 세 줄과 판 높이(roomH) 안에 들 때까지 줄인다
function fillHeadPx(head: string, room: number, roomH: number): number {
  // 낱말 단위로 줄을 바꾸므로(break-keep) 낱말을 차례로 채워 줄 수를 센다
  const words = head.split(/\s+/).map((w) => [...w].reduce((n, ch) => n + (/[ᄀ-ￜ]/.test(ch) ? 1 : 0.62), 0));
  const lines = (px: number) => {
    let n = 1;
    let used = 0;
    for (const w of words) {
      const add = (used ? 0.3 : 0) + w;
      if (used && (used + add) * px > room) {
        n += 1;
        used = w;
      } else used += add;
    }
    return n;
  };
  let px = fitPx(head, FILL_HEAD_MAX, room);
  while (px > 24 && (lines(px) > 3 || lines(px) * px * 1.04 > roomH)) px -= 2;
  return px;
}
const heroPx = computed(() => {
  const head = copy.value.head;
  const room = props.m.size.wide ? parseFloat((heroText.value as { width?: string }).width ?? "0") : size.value.w - 48;
  return fitPx(head, Math.round((head.length > 18 ? 40 : 56) * zoom.value), room);
});
// 막대 이름의 붙임표(K-POP)에서 줄이 갈리지 않게
const unbroken = (label: string) => label.replaceAll("-", "‑");

// 장면 안에서 바탕이 바뀔 때(기록마다 색이 다른 넘은 기록)만 쓸어 넘긴다. 장면이 바뀌는 넘김은 스테이지가 장째로 맡는다
const wipeAt = ref(0);
type FieldShot = { at: number; paint: Record<string, string>; props: { w: number; h: number; family: Family; comp: Comp; shape: ShapeName; word: string } };
const prevField = ref<FieldShot | null>(null);
let wipeTimer = 0;
watch(
  () => ({ paint: props.m.paint, props: { w: props.m.size.w, h: props.m.size.h, family: props.m.look.family, comp: props.m.look.comp, shape: props.m.look.shape, word: props.m.view.word }, hero: lay.value.hero }),
  (now, old) => {
    const changed = now.paint["--field"] !== old.paint["--field"] || now.props.family !== old.props.family || now.props.word !== old.props.word;
    if (!changed || now.hero || calm.value || now.props.w !== old.props.w || now.props.h !== old.props.h) return;
    wipeAt.value += 1;
    prevField.value = { at: wipeAt.value, paint: old.paint, props: old.props };
    clearTimeout(wipeTimer);
    wipeTimer = stageAfter(600, () => (prevField.value = null));
  },
);

// 1위 공개
// 색이 번지기 시작하는 곳: 경쟁 박자의 1위 막대 머리
const floodAt = computed(() => {
  const race = top1Layout("race", plays.value, size.value, view.value.sorted ?? view.value.order);
  const b = race.bumps[0];
  const r = b ? bumpBox(race.frame, b) : { x: size.value.w * 0.8, w: 0 };
  return { x: r.x + r.w / 2, y: size.value.h * 0.45 };
});
// 1위 아트 판: 아트 칸 안에 그림 비율 그대로 둔다. 폰은 글 묶음 쪽(아래)에 붙이고 가로 화면은 세로 가운데에 둔다
const heroPlate = computed(() => {
  const a = lay.value.art ?? { x: 0, y: 0, w: 0, h: 0 };
  const pic = heroArt.value;
  const aspect = !pic || pic.square ? 1 : pic.aspect;
  // 폰의 아트 칸은 높이에 맞춘 정사각형이라, 가로로 긴 그림은 칸 높이가 모자라도 화면 폭까지 넓힌다(칸에 가두면 작게 한쪽에 붙는다)
  const wide = props.m.size.wide;
  const most = wide ? a.w : size.value.w - 48;
  const w = Math.min(most, a.h * aspect);
  const h = w / aspect;
  const square = Math.abs(aspect - 1) < 0.08;
  const x = w <= a.w ? a.x + (a.w - w) / 2 : Math.min(size.value.w - 24 - w, Math.max(24, props.m.size.side ? a.x + a.w - w : a.x));
  return { x, y: a.y + (wide ? (a.h - h) / 2 : a.h - h), w, h, r: square ? w * 0.18 : 28 };
});
// 그림이 없는 1위의 달력: 아트 칸 안에서 세로 가운데
const heroCal = computed(() => {
  const a = lay.value.art;
  const s = props.m.scene;
  if (!a || s.kind !== "top1") return {};
  const days = props.m.hero.days.length;
  const rows = props.m.hero.weeks ? 7 : Math.ceil((days + ((s.start + 4) % 7)) / 7);
  const cols = props.m.hero.weeks ? Math.ceil(days / 7) + 1 : 7;
  return { left: `${a.x}px`, top: `${a.y + (a.h - (a.w * rows) / cols) / 2}px`, width: `${a.w}px` };
});
const heroText = computed(() => {
  if (!props.m.size.wide) return { left: "24px", right: "24px", bottom: `${HERO_BOTTOM + props.m.size.foot}px` };
  const a = lay.value.art ?? { x: 0, y: 0, w: 0, h: 0 };
  const left = a.x + a.w / 2 > size.value.w / 2;
  const x = left ? 48 : a.x + a.w + 56;
  return { left: `${x}px`, width: `${(left ? a.x - 56 : size.value.w - 48) - x}px`, top: `${a.y}px`, height: `${a.h}px` };
});
</script>

<style scoped>
/* 장 가장자리는 테두리 면이다. 바탕을 면 색으로 두어야 줄어든 장의 모서리에서 무늬 바탕색이 실선처럼 새지 않는다(1위 공개는 테두리가 없어 바탕색) */
.page {
  background: var(--surface);
  color: var(--on-surface);
  /* 팩 색: 어두운 쪽은 강조색, 밝은 쪽은 큰 공개처럼 밝고 진한 색(파스텔 위에 짙은 덩어리를 두지 않는다) */
  --pack: var(--accent);
  --on-pack: var(--on-accent);
}
.page.bare {
  background: var(--field);
}
.more-button {
  background: var(--on-surface);
  color: var(--surface);
  transition:
    opacity 360ms ease-out,
    scale 200ms;
}
.more-button.waiting {
  opacity: 0;
  pointer-events: none;
}
.text-out-leave-active {
  transition:
    opacity 220ms ease-out,
    transform 220ms ease-out;
  pointer-events: none;
}
.text-out-leave-to {
  opacity: 0;
  transform: translateY(-10px);
}
.rewind-out-leave-active {
  transition: opacity 260ms ease-out;
}
.rewind-out-leave-to {
  opacity: 0;
}
/* 첫 곡의 칸은 다음 박자의 판이 그 자리에서 자라 나오므로 곧바로 감춘다(겹쳐 두 장으로 보이지 않게) */
.rewind-out-leave-active :deep(.chosen) {
  visibility: hidden;
}
/* 스테이지의 둥근 모서리(넓은 화면)에서도 층마다 따로 잘려 곡선을 따라 새므로 같은 곡선으로 2px 안쪽에서 자른다 */
.under {
  clip-path: inset(2px round calc(var(--radius-2xl) + 2px));
}
.frozen :deep(*),
.frozen :deep(*)::before,
.frozen :deep(*)::after {
  animation-play-state: paused !important;
}
.page.stage-light {
  --pack: var(--hero);
  --on-pack: var(--on-hero);
}
.shade {
  background: #000;
  opacity: var(--peek-shade, 0);
}
.on {
  color: var(--on-surface);
}
.muted {
  color: var(--muted);
}
.accent {
  color: var(--accent);
}
.on-field {
  color: var(--on-field);
}
.field-muted {
  color: var(--on-field-muted);
}
/* 글자색만 바꾼다. 묶음 안 듣기 버튼(button)은 나타날 때의 전환이 따로 있으니 건드리지 않는다 */
.tint,
.tint > span {
  transition: color 220ms ease;
}
.seal {
  background: var(--accent);
  color: var(--on-accent);
}
.seal-in {
  animation: stage-seal 520ms cubic-bezier(0.34, 1.8, 0.64, 1) both;
}
.lead {
  animation: stage-lead 460ms cubic-bezier(0.34, 1.8, 0.64, 1) both;
}
.landed {
  animation: stage-lead 420ms cubic-bezier(0.34, 1.8, 0.64, 1) both;
}
.plate {
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.25);
}
/* 눈금을 당긴 막대의 잘린 자리(물결 대신 기운 띠 하나) */
.cut {
  height: 7px;
  background: var(--field);
  transform: skewY(-9deg);
}
/* 1위가 치고 나간 순간 머리에서 퍼지는 고리 */
.burst {
  width: 120px;
  height: 120px;
  margin: -60px 0 0 -60px;
  border-radius: 50%;
  border: 3px solid var(--accent);
  animation: burst 640ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
  pointer-events: none;
}
@keyframes burst {
  from {
    transform: scale(0.2);
    opacity: 1;
  }
  to {
    transform: scale(2.2);
    opacity: 0;
  }
}
.on-hero-text {
  color: var(--on-hero);
}
.hero-cal {
  --day: var(--on-hero);
  --day-off: color-mix(in oklab, var(--on-hero) 35%, var(--hero));
}
.enter {
  animation: stage-enter 420ms cubic-bezier(0.05, 0.7, 0.1, 1) both;
}
.word {
  animation: stage-word 520ms cubic-bezier(0.2, 0.9, 0.3, 1.2) both;
}
@keyframes stage-word {
  from {
    opacity: 0;
    transform: translateY(0.6em) rotate(4deg);
  }
}
/* 장난 한 줄: 다른 글이 다 들어온 뒤 툭 튀어나온다 */
.punch {
  animation: stage-punch 520ms cubic-bezier(0.34, 1.56, 0.64, 1) both;
  transform-origin: 0 100%;
}
.pop {
  animation: stage-pop 560ms cubic-bezier(0.34, 1.36, 0.64, 1) both;
}
@keyframes stage-enter {
  from {
    opacity: 0;
    transform: translateY(18px);
  }
}
@keyframes stage-punch {
  from {
    opacity: 0;
    transform: translateY(10px) scale(0.86) rotate(-2deg);
  }
}
@keyframes stage-pop {
  from {
    opacity: 0;
    transform: scale(0.86) rotate(-4deg);
  }
}
@keyframes stage-seal {
  from {
    opacity: 0;
    transform: scale(0.2) rotate(-90deg);
  }
}
@keyframes stage-lead {
  40% {
    transform: scale(1.14);
  }
}
.wipe-up {
  animation: wipe-up 560ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
@keyframes wipe-up {
  from {
    clip-path: inset(100% 0 0 0);
  }
  to {
    clip-path: inset(0 0 0 0);
  }
}
.flood {
  background: var(--hero);
  animation:
    flood 560ms cubic-bezier(0.2, 0.8, 0.2, 1) both,
    flood-fade 260ms ease-out 560ms both;
}
/* 공개의 무늬는 색이 다 번진 뒤에 나온다: 옛 색의 무늬가 잠깐이라도 비치지 않게 */
.page.reveal :deep(.motif) {
  animation: motif-in 420ms ease-out 600ms both;
}
@keyframes motif-in {
  from {
    opacity: 0;
  }
}
@keyframes flood {
  from {
    clip-path: circle(0 at var(--fx) var(--fy));
  }
  to {
    clip-path: circle(150% at var(--fx) var(--fy));
  }
}
@keyframes flood-fade {
  to {
    opacity: 0;
  }
}
/* 바로 끝 모습으로 간다(동작 줄이기, 뒤로 넘겨 돌아온 박자, 눌러 건너뛴 박자). 계속 도는 움직임(loop: 재생 중 막대, 레코드판, 도장, 벽)은 남긴다(동작 줄이기는 각자 멈춘다) */
.instant :deep(*:not(.loop)),
.instant :deep(*)::before {
  animation: none !important;
}
@media (prefers-reduced-motion: reduce) {
  .enter,
  .word,
  .punch,
  .pop,
  .seal-in,
  .lead,
  .landed {
    animation: none;
  }
  .flood,
  .burst {
    display: none;
  }
}
</style>
