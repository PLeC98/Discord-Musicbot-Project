<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 스테이지. 화면 배치(휴대폰, 태블릿, 넓은 화면), 표지, 요약 카드, 기간 고르기, 공유를 맡는다.
     표지와 요약 사이의 장면은 한 스테이지에 건다: 색 바탕과 무늬(StageField), 테두리 면과 거기서 자라는 판(StageSurface), 주인공(StageFocal, StagePack, 1위 공개), 판 위의 글.
     장면은 utils/story-plan이 고르고, utils/story-view가 박자마다 짜임, 무늬, 주인공, 색, 글(언어 폴더의 recap-story)을 정한다. 장면 한 장은 StagePage가 그린다.
     장면이 바뀌면 장이 통째로 넘어간다: 새 장이 아래에서 올라와 덮고 옛 장은 뒤로 물러난다(뒤로 가면 거꾸로). 장면 안의 박자는 같은 장 안에서 판이 바뀐다.
     장면은 저절로 넘기지 않는다(흐르는 장면(flow)만 안의 박자를 저절로 잇는다). 장면 넘김은 위아래다: 위아래 끌기(넘어갈 장이 손을 따라 덮거나 걷힌다), 다음 버튼, 휠, 화살표 키. 장면 안 박자가 있으면 박자부터 넘긴다.
     빈 곳을 눌러서는 넘기지 않는다(장 안의 조작, 팩과 1위 경쟁만 누름을 받는다).
     가수 팩만 좌우로 밀어 카드를 넘긴다(왼쪽은 다음, 오른쪽은 앞 카드).
     스테이지는 남는 폭을 다 받는다(양쪽 여백을 두지 않는다). 옆 창은 최소와 최대 폭 사이에서만 자라고, 스테이지가 정사각형보다 좁아질 창에서는 접는다.
     1위 곡은 1위 곡 장면의 공개 박자 전에는 어느 길로도(목록에서 건너뛰기, 지금 재생, 색) 나오지 않는다 -->
<template>
  <Teleport to="body" :disabled="layout !== 'phone'">
    <div
      ref="root"
      class="outline-none transition-opacity effects"
      :class="[layout === 'phone' ? (phoneSide ? 'fixed inset-0 z-180 bg-surface flex items-stretch gap-2 p-2' : 'fixed inset-0 z-180 bg-surface') : 'relative h-full flex items-stretch justify-center gap-(--gap-out) p-(--gap-out) pb-[calc(var(--gap-out)+var(--player))]', shown ? 'opacity-100' : 'opacity-0']"
      data-shift-keep
      :role="layout === 'phone' ? 'dialog' : 'region'"
      :aria-modal="layout === 'phone' || undefined"
      :aria-label="title"
      tabindex="-1"
      @keydown="onKey"
      @wheel="onWheel"
    >
      <Teleport v-if="layout !== 'phone'" to="#topbar-start" defer>
        <button type="button" :class="TOPBAR_TEXT_BTN" :aria-label="text.listeningRecap.head.back" @click="closeStory()">
          <Icon name="arrow_back" /><span class="hidden md:inline text-sm font-semibold truncate">{{ text.listeningRecap.head.back }}</span>
        </button>
      </Teleport>
      <StoryRail v-if="layout === 'wide'" :style="paneStyle" :icon="coverIcon" :title="title" :period="periodLong" :names="chapters.map((c) => c.name)" :index="chapterAt + 1" :clock="stillClock" :still="true" :label="S.progress" @go="jumpChapter($event - 1)">
        <template v-if="index > 0" #action>
          <button type="button" :class="iconButton(40)" :aria-pressed="switching === 'rail'" :aria-label="S.cover.pickPeriod" v-tooltip="S.cover.pickPeriod" @click.stop="switching = switching === 'rail' ? null : 'rail'"><Icon :name="switching === 'rail' ? 'close' : 'calendar_month'" /></button>
        </template>
        <template v-if="index === 0 || switching === 'rail'" #default>
          <RecapPeriodPicker v-if="pickable" class="flex-1" kinds :kind="recap.kind.value" :period-key="recap.periodKey.value" :choices="recap.choices.value" :fresh="fresh" @kind="recap.pickKind($event)" @period="switchTo" />
        </template>
      </StoryRail>

      <div ref="slotEl" class="h-full min-w-0 flex justify-center" :class="layout === 'phone' || !stageWidth ? 'w-full' : 'flex-none'" :style="stageWidth ? { width: `${stageWidth}px` } : undefined">
        <section ref="stageEl" class="stage relative h-full w-full overflow-hidden select-none touch-none overscroll-none transition-transform spring" :class="[layout === 'phone' && !phoneSide ? '' : 'rounded-2xl [clip-path:inset(0_round_var(--radius-2xl))]', shown ? 'scale-100' : 'scale-95', { grey: greyed, bare: onStage }]" :style="onStage ? paint : coverVars" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="cancel" @click.capture="swallowClick">
          <!-- 끄는 동안 넘어갈 장: 앞으로는 다음 장이 공개 전 모습으로 멈춘 채 밑에서 따라 올라오고, 뒤로는 앞 장이 물러나 있던 자리에서 다가온다 -->
          <StagePage v-if="peek?.model" :key="`peek-${pageKey}-${peek.at}`" class="pointer-events-none" :class="{ settle: !dragging }" :m="peek.model" :active="false" :style="peekStyle">
            <button v-if="sharesAt(peek.at, peekBeat)" type="button" tabindex="-1" aria-hidden="true" :class="{ 'on-hero': viewAt(peek.at, peekBeat).layout === 'hero' }" class="share-button absolute z-30 bottom-2 left-(--foot-x) -translate-x-1/2 h-12 px-5 rounded-full flex items-center gap-2 text-sm font-semibold motion-press"><Icon name="ios_share" :size="20" />{{ F.share.open }}</button>
          </StagePage>
          <div v-else-if="peek" class="absolute inset-0 pointer-events-none bg-primary-container" :class="{ settle: !dragging }" :style="[coverVars, peekStyle]"></div>
          <!-- 표지와 요약은 페이지, 그 사이 장면은 장 하나(StagePage). 장면이 바뀌면 두 장이 겹쳐 넘어간다.
               페이지는 표지 색을 직접 둔다. 무대에서 물려받으면 장면으로 넘어가는 순간 무대가 장면 색으로 바뀌면서 물러나는 페이지의 색도 함께 바뀐다 -->
          <Transition :css="false" @enter="pageIn" @leave="pageOut">
            <div v-if="!onStage" :key="`page-${pageKey}-${index}`" class="turned absolute inset-0 overflow-hidden bg-primary-container text-on-primary-container" :style="[coverVars, dragStyle]" :data-tease-in="teaseIn || undefined" :data-in="landed || undefined">
              <RecapStoryCover
                v-if="scene.kind === 'cover'"
                :style="fitStyle"
                :period="period"
                :ongoing="Boolean(recap.data.value?.ongoing)"
                :wall="wall"
                :icon="coverIcon"
                :title="title"
                :state="state"
                :loading="recap.loading.value"
                :error="recap.loadError.value"
                :heard-ms="recap.data.value?.recap.heardMs ?? 0"
                :need-ms="recap.data.value?.recap.needMs ?? 0"
                :entered="true"
                :kind="recap.kind.value"
                :period-key="recap.periodKey.value"
                :choices="recap.choices.value"
                :wide="layout === 'wide'"
                :side="coverSide"
                :fresh="fresh"
                :mine="scope === 'me'"
                @start="start"
                @details="leave('details')"
                @settings="leave('settings')"
                @retry="recap.load()"
                @kind="recap.pickKind($event)"
                @period="recap.periodKey.value = $event"
                @picking="picking = $event"
              />
              <RecapStorySummary
                ref="summaryEl"
                v-else-if="scene.kind === 'summary' && recap.data.value"
                :recap="recap.data.value.recap"
                :scope="scope"
                :name="scope === 'guild' ? name : null"
                :period="short"
                :recap-period="period"
                :ongoing="Boolean(recap.data.value.ongoing)"
                :card-style="themeStyle"
                :scheme="cardScheme"
                :brand="shell.botName"
                :brand-art="shell.botAvatar"
                :last="true"
                :wide="layout !== 'phone' || phoneSide"
                :extras="extras"
                :face="coverIcon"
                :face-key="owner"
                :habit="habit"
                :shot="landed"
                :still="still"
                @details="leave('details')"
                @replay="replay"
                @focus="director.focus()"
                @shutter="shutter"
              >
                <template #share="{ ready }">
                  <Transition name="share-pop">
                    <button v-if="ready && !switching" type="button" class="share-button h-12 px-5 rounded-full flex items-center gap-2 text-sm font-semibold motion-press" @click.stop="openShare($event)"><Icon name="ios_share" :size="20" />{{ F.share.open }}</button>
                  </Transition>
                </template>
              </RecapStorySummary>
              <div class="shade absolute inset-0 pointer-events-none" style="background: #000; opacity: 0"></div>
              <!-- 낮은 가로 스테이지: 요약 카드 묶음이 작아지므로 표지에서 미리 휴대폰을 세로로 돌리거나 창을 키우라고 알린다 -->
              <p v-if="scene.kind === 'cover' && cramped" class="pointer-events-none absolute z-10 left-1/2 top-3 -translate-x-1/2 w-max max-w-[90%] flex items-center gap-1.5 rounded-full bg-inverse-surface px-3 py-1.5 text-xs font-semibold text-inverse-on-surface" role="note"><Icon v-if="cramped === F.cramped.grow" name="open_in_full" :size="16" />{{ cramped }}</p>
            </div>
            <StagePage v-else :key="`page-${pageKey}-${index}`" class="turned" :m="pageModel" :active="true" :class="{ settle: !dragging }" :style="dragStyle" @open="next()" @turn="$event > 0 ? next() : swipeBack()" @ready="ready = true" @fx="stageFx" @pick="pick" @more="listing = pageModel.view.more ?? null" @busy="packBusy = $event">
              <!-- 공유 버튼은 장에 붙어 장과 함께 넘어간다. 공개가 끝나며 나타날 때만 따로 움직인다 -->
              <Transition name="share-pop">
                <button v-if="!switching && sharesAt(index, inner)" type="button" class="share-button absolute z-30 bottom-2 left-(--foot-x) -translate-x-1/2 h-12 px-5 rounded-full flex items-center gap-2 text-sm font-semibold motion-press" :class="{ 'on-hero': heroBeat }" @click.stop="openShare($event)"><Icon name="ios_share" :size="20" />{{ F.share.open }}</button>
              </Transition>
            </StagePage>
          </Transition>

          <!-- 넘기는 법: 첫 장의 공개가 끝나면 다음 장이 밑에서 조금 올라와 그 끝에 안내를 보이고 내려간다. 넘길 때까지 되풀이하고 한 번 넘긴 뒤로는 띄우지 않는다.
             움직임 줄이기에서는 장을 움직이지 않고 안내만 아래 띠 위에 둔다 -->
          <div v-if="guideOn && (lifted || still)" class="absolute inset-x-0 top-0 z-4 flex justify-center pointer-events-none" :class="{ settle: !dragging }" :style="guideStyle" aria-hidden="true">
            <div class="pane-menu flex items-center gap-2 h-12 rounded-[1.5rem] pl-3 pr-4 guide-pill">
              <Icon name="swipe_up" :size="20" /><span class="text-sm font-medium">{{ S.hint.touch }}</span>
            </div>
          </div>

          <!-- 세로 휴대폰의 아래 띠: 다음 버튼(공개가 끝나면 한 번 톡 튄다). 고르기 레이어가 열린 동안은 숨는다(레이어가 띠 아래에 깔린다) -->
          <div v-if="footed && index > 0 && scene.kind !== 'summary' && !switching" class="absolute z-30 inset-x-0 bottom-0 flex items-center justify-end gap-3 px-3 chrome pointer-events-none" :class="{ 'on-hero': onStage && heroBeat }" :style="{ height: `${FOOT_PHONE + 8}px` }" data-story-controls>
            <button type="button" class="pointer-events-auto next-button" :class="[THUMB_BUTTON, { nudge }]" :aria-label="S.next" @click.stop="next()"><Icon name="arrow_downward" /></button>
          </div>

          <StoryShareSheet :deck="sharing ? shareDeck : null" :styles="{ value: cardStyle, order: styleOrder, swatches }" :float="layout !== 'phone' || phoneSide" :origin="shareFrom" :style="shareTint" :title="title" :period="periodLong" :icon="coverIcon" :brand="shell.botName ?? ''" :brand-art="shell.botAvatar" :file="shareFile" @close="sharing = false" @style="pickedStyle = $event">
            <template v-if="scene.kind === 'summary' && recap.data.value" #card="{ index }">
              <SummaryCardView v-if="summaryDeck[index]" :card="summaryDeck[index]" :seed="summaryEl?.seeds[index] ?? 0" :recap="recap.data.value.recap" :scope="scope" :name="scope === 'guild' ? name : null" :recap-period="period" :ongoing="Boolean(recap.data.value.ongoing)" :scheme="cardScheme" :card-style="cardStyle" :brand="shell.botName" :brand-art="shell.botAvatar" :habit="habit" :play="true" />
            </template>
          </StoryShareSheet>
          <StageMore :more="listing" :playing="clipKey" :sheet="layout === 'phone'" @close="listing = null" @pick="pick" />
          <RecapPickSheet v-if="index > 0 || layout === 'compact' || phoneSide" :open="switching === 'sheet' ? 'all' : null" :kind="recap.kind.value" :period-key="recap.periodKey.value" :choices="recap.choices.value" :fresh="fresh" @close="switching = null" @kind="recap.pickKind($event)" @period="switchTo" />

          <!-- 위 띠: 진행, 지금 나오는 곡(휴대폰), 기간, 소리, 공유, 닫기. 넓은 화면은 진행만(곡과 조작은 옆 창).
             스테이지 모서리가 둥근 화면은 양옆을 모서리 반지름(radius-2xl)만큼 비워 진행 막대가 곡선 위에 놓이지 않게 한다 -->
          <header v-if="index > 0" ref="headerEl" class="absolute z-30 inset-x-0 top-0 pt-2.5 flex flex-col gap-3 chrome" :class="[layout === 'phone' && !phoneSide ? 'px-3' : 'px-(--radius-2xl)', { 'on-hero': onStage && heroBeat }]" data-story-controls>
            <!-- 진행 막대. 챕터마다 한 칸이고 클릭하면 그 챕터의 첫 페이지로 이동한다(넓은 화면 왼쪽 목록과 같은 jumpChapter).
               막대는 4px이고 클릭 영역은 위아래로 넓힌다.
               키보드에서는 방향키로 넘길 수 있어 각 칸을 탭 순서에서 뺀다 -->
            <nav class="flex gap-1" :aria-label="S.progress">
              <button v-for="(c, i) in chapters" :key="i" type="button" tabindex="-1" class="group flex-1 h-4 -my-1.5 flex items-center cursor-pointer" :aria-label="`${i + 1}. ${c.name}`" :aria-current="i === chapterAt ? 'step' : undefined" v-tooltip="c.name" @click.stop="jumpChapter(i)">
                <span class="block w-full h-1 group-hover:h-1.5 rounded-full overflow-hidden track">
                  <span class="block h-full rounded-full fill" :style="fillStyle(i)"></span>
                </span>
              </button>
            </nav>
            <div v-if="layout === 'phone' && !phoneSide" class="flex items-center gap-1 h-10">
              <!-- 소리를 부르는 동안(soundCall)은 들리지 않는 곡 이름 대신 소리 켜기를 강조색으로 보인다 -->
              <button v-if="soundCall" type="button" class="flex items-center gap-2 h-10 pl-1 pr-3.5 rounded-full min-w-0 sound-chip" @click.stop="toggleSound">
                <span class="size-8 rounded-full shrink-0 grid place-items-center sound-chip-icon"><Icon name="volume_off" :size="18" /></span>
                <span class="text-xs font-semibold whitespace-nowrap">{{ F.soundOff }}</span>
              </button>
              <div v-else class="flex items-center gap-2 h-10 pl-1 pr-3.5 rounded-full min-w-0 pill">
                <img v-if="song?.art" :src="song.art" alt="" class="size-8 rounded-full object-cover shrink-0" />
                <div v-else class="size-8 rounded-full shrink-0 art-none grid place-items-center"><Icon :name="song ? 'music_note' : 'music_off'" :size="18" /></div>
                <div class="min-w-0 leading-tight">
                  <div class="text-xs font-semibold truncate">{{ song?.title ?? F.idle }}</div>
                  <div v-if="song?.artist" class="text-2xs truncate opacity-75">{{ song.artist }}</div>
                </div>
              </div>
              <span class="flex-1"></span>
              <button v-if="!footed && scene.kind !== 'summary'" type="button" class="next-button" :class="[iconButton(40, 'plain'), { nudge }]" :aria-label="S.next" @click.stop="next()"><Icon name="arrow_downward" :size="20" /></button>
              <button type="button" :class="iconButton(40, 'plain')" :aria-label="S.cover.pickPeriod" @click.stop="switching = 'sheet'"><Icon name="calendar_month" :size="20" /></button>
              <span class="relative">
                <button type="button" :class="iconButton(40, 'plain')" :aria-pressed="quiet" :aria-label="quiet ? S.soundOn : S.soundOff" @click.stop="toggleSound"><Icon :name="quiet ? 'volume_off' : 'volume_up'" /></button>
              </span>
              <button type="button" :class="iconButton(40, 'plain')" :aria-label="S.close" @click.stop="closeStory()"><Icon name="close" /></button>
            </div>
          </header>
          <!-- 표지의 닫기 버튼(세로 휴대폰. 가로 휴대폰은 아이콘 줄) -->
          <button v-else-if="layout === 'phone' && !phoneSide" type="button" class="absolute z-30 top-2 right-2 bg-primary-container text-on-primary-container" :class="iconButton(40, 'plain')" data-story-controls :aria-label="S.close" @click.stop="closeStory()"><Icon name="close" /></button>
          <p class="sr-only" aria-live="polite">{{ index > 0 ? `${S.page(index, scenes.length - 1)} ${liveText}` : "" }}</p>
        </section>
      </div>

      <StoryDock v-if="layout !== 'phone' || phoneSide" :wide="layout === 'wide'" :style="layout === 'wide' ? paneStyle : undefined" :song="song" :can-prev="index > 1 || inner > 0" :can-next="index === 0 ? state === 'opened' : index < scenes.length - 1 || inner < scene.steps - 1" :muted="quiet" :note="soundCall" :tint="dockTint" :period="pickable" :close="phoneSide" @close="closeStory()" @prev="back" @next="next()" @sound="toggleSound" @period="switching = 'sheet'" />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import Icon from "./BaseIcon.vue";
import RecapStoryCover from "./RecapStoryCover.vue";
import RecapStorySummary from "./RecapStorySummary.vue";
import RecapPeriodPicker from "./RecapPeriodPicker.vue";
import RecapPickSheet from "./RecapPickSheet.vue";
import StageMore from "./stage/StageMore.vue";
import StoryRail from "./StoryRail.vue";
import StoryDock from "./StoryDock.vue";
import StoryShareSheet from "./StoryShareSheet.vue";
import SummaryCardView from "./summary/SummaryCardView.vue";
import { setShareArtTokens } from "../utils/share-image.ts";
import { summaryCards } from "../utils/summary-cards.ts";
import { FOOT_PX, FRAME, HEAD_PX } from "./StorySharePreview.vue";
import StagePage, { type PageModel } from "./stage/StagePage.vue";
import { artOf, type Art } from "./stage/stage-art.ts";
import { seedOfText, stageColors, type Variant } from "./stage/stage-colors.ts";
import type { Comp } from "./stage/stage-layout.ts";
import { stageAfter } from "./stage/stage-time.ts";
import { liveArt } from "../utils/big-art.ts";
import { iconButton } from "../utils/icon-button.ts";
import { formatNumber } from "../utils/locale.ts";
import { TOPBAR_TEXT_BTN } from "../utils/topbar.ts";
import { preloadGlyphs } from "../utils/font-glyphs.ts";
import { useCloseLayer } from "../composables/close-layer.ts";
import { periodName, shortName, useRecapData } from "../composables/recap-data.ts";
import { useStoryPalette, varsOfSeed } from "../composables/story-palette.ts";
import { markRecapSeen, useRecapFresh } from "../composables/recap-announce.ts";
import { coverTop, holdToasts } from "../composables/toasts.ts";
import { useGuildsStore } from "../stores/guilds.ts";
import { useNowPlayingStore } from "../stores/now-playing.ts";
import { useUserStore } from "../stores/user.ts";
import { useElementBounding, useEventListener, useResizeObserver } from "@vueuse/core";
import { brandSeed, dark } from "../theme/theme.ts";
import { recapCardContent, seedArtOf } from "../../../src/rules/recap-card-content.ts";
import type { StoryScheme } from "../../../src/rules/palette.ts";
import { shell } from "../shell/shell-state.ts";
import { CARD_STYLES, TONE_OF_STYLE, lookKey, storyScheme, type CardStyle } from "../../../src/rules/recap-look.ts";
import type { RecapEntry } from "../../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { ShapeName } from "../../../src/rules/recap-shapes.ts";
import { text } from "../text/index.ts";
const F = text.recapStory.frame;
import { useStoryDirector } from "../composables/story-director.ts";
import { beatClips, periodIndex, storyScenes, type CopyContext, type StoryScene } from "../utils/story-plan.ts";
import { viewOf, type Family, type More, type View } from "../utils/story-view.ts";
const S = text.listeningRecap.story;

const props = defineProps<{ scope: "guild" | "me"; guildId: string | null; guildName: string | null; initialPeriod?: string | null }>();
const emit = defineEmits<{ close: []; settings: []; details: [period: string] }>();

const recap = useRecapData(props.scope, props.guildId, props.initialPeriod ?? null);
watch(
  () => recap.data.value?.arts,
  (arts) => setShareArtTokens(arts),
  { immediate: true },
);
watch(
  () => recap.data.value,
  (reply) => reply?.recap.opened && markRecapSeen(props.scope, props.guildId, reply.period),
);
const fresh = useRecapFresh(props.scope, props.guildId);
const guilds = useGuildsStore();
const user = useUserStore();
const np = useNowPlayingStore();
const director = useStoryDirector(Boolean(np.guildId && np.running));

const FALLBACK: RecapPeriod = { kind: "month", y: 2000, m: 1 };
const period = computed(() => recap.period.value ?? FALLBACK);
const periodLong = computed(() => periodName(period.value));
const short = computed(() => shortName(period.value));
const name = computed(() => props.guildName ?? "");
const title = computed(() => (props.scope === "me" ? S.cover.me : S.cover.guild(name.value)));
const state = computed<"opened" | "closed" | "off">(() => (!recap.data.value?.recording ? "off" : recap.opened.value ? "opened" : "closed"));
// 기록이 꺼져 있으면 고를 기간이 없다
const pickable = computed(() => state.value !== "off" || recap.loading.value || recap.loadError.value !== null);
/** 공유 이미지의 파일 이름(확장자 없이). 기간 열쇠의 쌍점은 파일 이름에 쓸 수 없어 바꾼다 */
const shareFile = computed(() => `recap-${recap.periodKey.value.replace(/[^\w-]+/g, "-")}`);
const extras = computed(() => recap.data.value?.extras ?? null);
const timeZone = computed(() => recap.data.value?.timeZone ?? "UTC");
/** 요약의 정체성 카드에 쓰는 듣는 습관 장면의 띠 문구와 이름(장면이 없으면 null) */
const habit = computed(() => {
  const s = scenes.value.find((one) => one.kind === "place");
  if (!s) return null;
  // 첫 박자는 예고라 결과 박자(마지막)의 문구를 쓴다
  const copy = text.recapStory.copyOf(s, s.steps - 1, ctx.value, timeZone.value);
  return copy.tab ? { label: copy.tab, name: copy.head } : null;
});
const owner = computed(() => (props.scope === "guild" ? (props.guildId ?? "") : (user.data?.id ?? "")));
const pIndex = computed(() => periodIndex(period.value, `${props.scope}:${owner.value}`));

// 화면 배치. 넓은 배치(wide)는 양옆 창, 좁은 배치(compact)는 오른쪽 조작 칸 하나
type Layout = "phone" | "compact" | "wide";
const viewport = ref({ w: window.innerWidth, h: window.innerHeight });
const onResize = () => (viewport.value = { w: window.innerWidth, h: window.innerHeight });
/** 넓은 배치의 옆 창 폭(px). 창이 넓어지면 최소에서 최대까지 자라고, 그 뒤의 남는 폭은 스테이지가 받는다 */
const SIDE_MIN_PX = 280;
const SIDE_MAX_PX = 320;
/** 스테이지 양옆 간격의 합(px, --gap-out의 두 배) */
const SIDE_GAPS_PX = 24;
/** 스테이지 폭의 상한(높이의 배, 휴대폰 가로보다 조금 넓은 정도). 그 아래 어떤 폭이든 짜임이 받는다(STAGE_LANDSCAPE배부터 글 판이 옆 띠가 된다) */
const STAGE_MAX = 2.4;
const STAGE_LANDSCAPE = 1;
/** 넓은 배치의 스테이지 최소 폭(px). 낮은 스테이지도 가로로 두어야 글과 목록이 줄지 않는다 */
const LOW_STAGE_PX = 680;
/** 좁은 배치의 조작 칸 폭(px, 버튼 한 줄) */
const DOCK_PX = 48;
const box = ref({ w: 0, h: 0 });
/**
 * 넓은 배치에서 스테이지가 가져야 하는 최소 폭(px): 정사각형 이상. 옆 창이 나타나면 스테이지가 양옆 창 폭만큼 갑자기 좁아지므로,
 * 바뀐 뒤에도 스테이지가 정사각형 이상으로 남는 폭에서만 옆 창을 연다
 */
const stageFloor = (h: number) => Math.max(h, LOW_STAGE_PX);
// 넓은 배치는 양옆 창을 최소 폭으로 두고도 스테이지가 최소 폭 이상일 때. 아니면 옆 창을 접고 조작 칸 하나(compact)로 스테이지에 폭을 준다
const layout = computed<Layout>(() => (viewport.value.w < 768 || viewport.value.h < 600 ? "phone" : box.value.w - 2 * SIDE_MIN_PX - SIDE_GAPS_PX >= stageFloor(box.value.h) ? "wide" : "compact"));
watch(layout, (at) => (shell.fitsDesk = at !== "phone"), { immediate: true });
// 가로 휴대폰: 위 머리줄(지금 곡, 조작)이 낮은 화면의 높이를 차지하지 않게 PC 좁은 배치처럼 오른쪽 아이콘 줄에 조작을 두고 위에는 진행만 둔다
const phoneSide = computed(() => layout.value === "phone" && viewport.value.w > viewport.value.h);
// 휴대폰의 표지는 FIT_PX 높이로 짠 뒤 낮은 스테이지에서 줄여 그린다. 휴대폰이 아니면 기간 고르기가 옆 창이나 조작 칸의 고르기 레이어에 있어 표지가 낮은 스테이지에도 들어가므로 줄이지 않는다
const FIT_PX = 760;
const FIT_SLACK = 0.96;
/** 가로 스테이지가 이 높이(px)보다 낮으면 요약 카드가 360px 높이 아래로 작아져, 표지에서 휴대폰을 세로로 돌리거나 창을 키우라고 알린다 */
const CRAMPED_PX = 520;
const cramped = computed(() => (stageBox.value.h >= CRAMPED_PX || stageBox.value.w <= stageBox.value.h ? null : layout.value === "phone" && TOUCH && screenLandscape.value ? F.cramped.rotate : F.cramped.grow));
/** 표지의 고르기와 시작하기 칸(320px) 옆에 큰 기간 글자 칸이 300px쯤 남는 스테이지 너비(px). 이보다 좁으면 아래로 쌓는다(낮을 때는 그래도 옆에 둔다) */
const SIDE_COVER_PX = 720;
// 표지가 고르기를 품는 배치는 가로 스테이지면 고르기를 오른쪽 칸에 둔다(아래로 쌓으면 버튼이 스테이지 너비로 늘어진다). 넓은 배치는 낮을 때만
const coverSide = computed(() => Boolean(cramped.value) || (layout.value !== "wide" && stageBox.value.w > stageBox.value.h && stageBox.value.w >= SIDE_COVER_PX));
// 돌릴 수 있는 기기(터치)의 화면 전체가 가로일 때만 돌리라고 하고, 그 밖(낮은 PC 창, 화면 나누기로 작아진 창)에는 창을 키우라고 한다.
// 화면 나누기는 기기를 돌려도 창이 크게 바뀌지 않는다. screen.orientation이 없는 옛 브라우저는 화면의 가로세로로 본다
const TOUCH = window.matchMedia?.("(pointer: coarse)").matches ?? false;
const landscapeNow = () => (screen.orientation?.type ? screen.orientation.type.startsWith("landscape") : screen.width > screen.height);
const screenLandscape = ref(landscapeNow());
useEventListener(window, "resize", () => (screenLandscape.value = landscapeNow()));
if (screen.orientation) useEventListener(screen.orientation, "change", () => (screenLandscape.value = landscapeNow()));
const stageEl = ref<HTMLElement | null>(null);
const stageBox = ref({ w: window.innerWidth, h: window.innerHeight });
const slotEl = ref<HTMLElement | null>(null);
const slotBox = ref({ w: 0, h: 0 });
useResizeObserver(slotEl, ([entry]) => {
  if (entry) slotBox.value = { w: Math.round(entry.contentRect.width), h: Math.round(entry.contentRect.height) };
});
/** 넓은 배치의 옆 창 폭(px): 스테이지를 최소 폭으로 두고 남는 폭을 나누되 최소, 최대 안에서. 스테이지가 STAGE_MAX를 넘을 만큼 넓은 창에서만 최대를 넘는다 */
const sideWidth = computed(() => {
  const h = slotBox.value.h;
  const rest = box.value.w - SIDE_GAPS_PX;
  const side = Math.min(SIDE_MAX_PX, Math.max(SIDE_MIN_PX, (rest - stageFloor(h)) / 2));
  return Math.round(Math.max(side, (rest - h * STAGE_MAX) / 2));
});
/** 스테이지 칸 폭(px). 넓은 배치는 옆 창을 뺀 나머지, 좁은 배치는 조작 칸을 뺀 나머지(STAGE_MAX까지) */
const stageWidth = computed(() => {
  const h = slotBox.value.h;
  if (layout.value === "phone" || !h) return null;
  if (layout.value === "wide") return box.value.w - 2 * sideWidth.value - SIDE_GAPS_PX;
  return Math.round(Math.min(box.value.w - DOCK_PX - SIDE_GAPS_PX / 2, h * STAGE_MAX));
});
// 옆 창 컴포넌트가 가진 최대 폭은 풀어 둔다(아주 넓고 낮은 창에서는 옆 창이 최대를 넘어 남는 폭을 받는다)
const paneStyle = computed(() => ({ width: `${sideWidth.value}px`, flex: "none", maxWidth: "none" }));
useResizeObserver(stageEl, ([entry]) => {
  if (entry) stageBox.value = { w: Math.round(entry.contentRect.width), h: Math.round(entry.contentRect.height) };
});
const fitStyle = computed(() => {
  const k = layout.value !== "phone" || phoneSide.value ? 1 : Math.min(1, (stageBox.value.h || viewport.value.h) / FIT_PX);
  if (k >= FIT_SLACK) return { height: "100%" };
  return { position: "absolute" as const, top: "0", left: "0", width: `${100 / k}%`, height: `${100 / k}%`, transform: `scale(${k})`, transformOrigin: "0 0" };
});

const hiRes = (url: string | null | undefined) => (url ? url.replace(/([?&])size=\d+/, "$1size=256") : null);
const coverIcon = computed(() => hiRes(props.scope === "me" ? user.avatarUrl : guilds.guilds.find((g) => g.id === props.guildId)?.icon));

const playable = computed(() => new Set(Object.keys(recap.data.value?.clips ?? {})));
// 1위 곡인지는 줄 키만으로 보지 않는다(가수 줄의 소리 구간이 그 가수의 1위 곡일 수 있다). 소리 구간의 곡 이름과 가수로도 견준다
const songId = (key: string | null | undefined) => {
  const clip = key ? recap.data.value?.clips[key] : undefined;
  return clip ? `${clip.title ?? ""}\0${clip.artist ?? ""}`.toLowerCase() : null;
};
// 1위 곡은 카드에서 바로 읽는다(장면 고르기가 1위 곡과 같은 소리인지를 물어 오므로 장면에서 읽으면 돌고 돈다)
const allCards = computed(() => recap.chapters.value.flatMap((c) => c.cards));
const topKey = computed(() => {
  const top = allCards.value.find((c) => c.kind === "topSong");
  return top && "entry" in top ? top.entry.key : null;
});
const scenes = computed<StoryScene[]>(() => {
  const data = recap.data.value;
  if (!recap.opened.value || !data) return storyScenes([], null, { index: 0, playable: new Set(), songOf: () => null, guild: false, range: [0, 0], now: Date.now() });
  return storyScenes(recap.chapters.value, extras.value, { index: pIndex.value, playable: playable.value, songOf: songId, guild: props.scope === "guild", range: [data.from, data.to], now: Date.now() });
});
function pageName(s: StoryScene): string {
  if (s.kind === "rank") return F.rankPage(s.places.map((p) => text.recapStory.view.rank(p)).join(", "));
  if (s.kind === "corner") return F.pages.corner[s.corner.kind];
  if (s.kind === "milestones" && s.late) return F.pages.lateMilestones;
  if (s.kind === "award") return F.awards[s.award.kind];
  if (s.kind === "trophies") return F.chapters.moments;
  return F.pages[s.kind];
}
const pageNames = computed(() => scenes.value.slice(1).map(pageName));
// 목차와 진행 막대는 이어진 장면을 챕터 하나로 묶는다(가수 팩과 상위 가수, 3위부터 상위 곡까지, 숨은 주인공과 모은 장). first: 챕터의 첫 장면 차례
const CHAPTER_OF: Partial<Record<StoryScene["kind"], keyof typeof F.chapters>> = { pack: "artists", roster: "artists", rank: "songs", top1: "songs", mixtape: "songs", award: "moments", trophies: "moments" };
const chapters = computed(() => {
  const out: Array<{ key: string; name: string; first: number; count: number }> = [];
  scenes.value.forEach((s, at) => {
    if (at === 0) return;
    const group = CHAPTER_OF[s.kind];
    const last = out.at(-1);
    if (group && last?.key === group) last.count++;
    else out.push({ key: group ?? `${s.kind}:${at}`, name: group ? F.chapters[group] : (pageNames.value[at - 1] ?? ""), first: at, count: 1 });
  });
  return out;
});
/** 지금 장면이 든 챕터(표지면 -1) */
const chapterAt = computed(() => chapters.value.findIndex((c) => index.value >= c.first && index.value < c.first + c.count));
const top1At = computed(() => scenes.value.findIndex((s) => s.kind === "top1"));
const isTop = (key: string | null | undefined) => Boolean(key && topKey.value && (key === topKey.value || (songId(key) !== null && songId(key) === songId(topKey.value))));
const clips = computed(() => beatClips(scenes.value));

const pageKey = ref(0);
const index = ref(0);
const inner = ref(0);
watch(recap.periodKey, () => {
  pageKey.value++;
  index.value = 0;
  inner.value = 0;
  topSeen.value = false;
  switching.value = null;
});
// 표시할 수 있는 이미지인가(사라진 영상의 대체 이미지가 아니다). 판정 전이면 불러와 확인하고, 판정이 나면 이를 읽은 계산이 다시 실행된다
const shows = (url: string) => liveArt(url) !== null;
// 표지의 앨범 아트 벽(1위 곡, 사라진 영상은 빼고)
const WALL_MAX = 18;
const wall = computed(() => {
  const top = allCards.value.find((c) => c.kind === "topSong");
  const topArt = top && "entry" in top ? top.entry.thumbnail : null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const card of allCards.value) {
    if (!("entries" in card) || !Array.isArray(card.entries)) continue;
    for (const e of card.entries as RecapEntry[]) {
      if (out.length < WALL_MAX && e.thumbnail && e.thumbnail !== topArt && !seen.has(e.thumbnail) && shows(e.thumbnail)) {
        seen.add(e.thumbnail);
        out.push(e.thumbnail);
      }
    }
  }
  return out;
});
const scene = computed(() => scenes.value[index.value] ?? scenes.value[0]!);
const onStage = computed(() => scene.value.kind !== "cover" && scene.value.kind !== "summary");
/** 1위 곡을 공개했다(1위 곡 장면의 공개 박자에 닿았거나 그 뒤로 건너뛰었다). 공개 전에는 앞 장면에서 1위 곡의 소리를 틀지 않는다 */
const topSeen = ref(false);
const topOpen = computed(() => topSeen.value || (top1At.value > 0 && index.value > top1At.value));
watch([index, inner], ([at, step]) => {
  const s = scenes.value[at];
  if (s?.kind === "top1" && step === s.steps - 1) topSeen.value = true;
});

// 글의 재료
const songsCard = computed(() => {
  const c = allCards.value.find((x) => x.kind === "songs");
  return c && "entries" in c ? (c.entries as RecapEntry[]) : [];
});
const ctx = computed<CopyContext>(() => {
  const fresh = allCards.value.find((x) => x.kind === "newSongs");
  return {
    period: period.value,
    name: short.value,
    guild: props.scope === "guild",
    index: pIndex.value,
    ongoing: Boolean(recap.data.value?.ongoing),
    start: recap.data.value?.from ?? 0,
    recordedBefore: extras.value?.recordedBefore ?? null,
    byTime: [...songsCard.value].sort((a, b) => b.heardMs - a.heardMs),
    fresh: new Set(fresh && "entries" in fresh ? (fresh.entries as RecapEntry[]).map((e) => e.key) : []),
    genre: (key) => text.bot.recapCard.genres[key] ?? key,
  };
});
const weeksOf = (key: string) => extras.value?.entries[key]?.buckets ?? null;
const viewAt = (at: number, step: number): View => viewOf(scenes.value[at] ?? scenes.value[0]!, step, at, { ctx: ctx.value, timeZone: timeZone.value, weeksOf, shows });
const view = computed(() => viewAt(index.value, inner.value));
const heroBeat = computed(() => view.value.layout === "hero");
/** 끄는 동안 따라오는 장의 박자(뒤로 끌면 그 장면의 끝 박자) */
const peekBeat = computed(() => (peek.value?.back ? scenes.value[peek.value.at]!.steps - 1 : 0));
const liveText = computed(() => {
  const c = view.value.copy;
  const head = c.count ? `${formatNumber(c.count.to)}${c.count.unit}` : c.head;
  return [c.tab, head, ...c.lines, c.joke].filter(Boolean).join(". ");
});
watch(scenes, (list) => preloadGlyphs(list.map((s) => Array.from({ length: s.steps }, (_, k) => JSON.stringify(text.recapStory.copyOf(s, k, ctx.value, timeZone.value))).join("")).join("")), { immediate: true });

// 스테이지 크기와 글자 배율: 폰(390x844)이 1, 큰 스테이지는 높이를 따라 키우되 1.35 배까지
const wide = computed(() => stageBox.value.w >= stageBox.value.h * STAGE_LANDSCAPE);
const zoom = computed(() => Math.min(1.35, Math.max(1, wide.value ? stageBox.value.h / 700 : Math.min(stageBox.value.w / 390, stageBox.value.h / 844))));
/** 세로 휴대폰의 위 띠 높이(px): 진행 막대와 곡 줄(합쳐 66)에 장면과의 틈 12를 더한 값 */
const CHROME_PHONE = 78;
const CHROME_DESK = 28;
/** 세로 휴대폰의 아래 띠(px): 다음 버튼 자리. 가로 휴대폰은 위 띠에, 넓은 화면은 옆 창에 다음 버튼이 있다 */
const FOOT_PHONE = 56;
/** 아래 띠의 버튼(다음, 공유)과 장면 사이에 더하는 틈(px) */
const FOOT_GAP = 8;
// 아래 띠의 다음 버튼은 엄지가 누르는 자리라 48px
const THUMB_BUTTON = iconButton(40, "plain").replace("size-10", "size-12");
const footed = computed(() => layout.value === "phone" && !wide.value);
/** 아래 띠가 없는 화면에서 더 보기 버튼이나 공유 버튼이 있는 장면이 아래에 비워 두는 높이(px). 버튼(48)이 위아래 8px 틈을 두고 판, 글, 막대와 겹치지 않게 장면 전체에서 비운다. 카드 팩은 비우지 않는다(가운데 카드와 버튼이 겹치지 않고, 낮은 화면에서 카드가 그만큼 커진다) */
const MORE_FOOT = 56;
const size = computed(() => ({ w: stageBox.value.w, h: stageBox.value.h, wide: wide.value, zoom: zoom.value, chrome: layout.value === "phone" && !phoneSide.value ? CHROME_PHONE : CHROME_DESK, foot: footed.value ? FOOT_PHONE + FOOT_GAP : 0, side: pIndex.value % 2 }));
/** 지금 박자의 공개가 끝났다(다음 버튼이 한 번 톡 튄다) */
const ready = ref(false);
watch([index, inner], () => (ready.value = false));

// 변주: 색 변형, 모양은 기간 번호로. 1위 공개의 무늬는 도장, 모양, 제목 낱말을 돈다. 가로 화면의 글 판은 장면마다 왼쪽, 오른쪽을 번갈아
const VARIANTS: Variant[] = ["tonalspot", "vibrant", "expressive", "fidelity", "content"];
const SHAPES: ShapeName[] = ["cookie9", "clover4", "sunny", "flower", "cookie12", "softBurst", "puffy"];
const HERO_FAMILIES: Family[] = ["stamps", "shape", "type"];
const WIDE_COMPS: Comp[] = ["left", "right"];
/** motif: 무늬 계열 안의 그리는 방식(0부터) */
type Look = { family: Family; comp: Comp; variant: Variant; shape: ShapeName; motif: number };
// 색 변형, 모양, 무늬 방식은 기간 번호(n)와 장면 차례(at)를 섞어 고른다. 기간만 따르면 한 기간의 장면이 모두 같은 틀로 보이고,
// 장면만 따르면 다음 기간에 같은 장면이 같은 모습으로 돌아온다. 모양은 7, 색 변형은 5와 서로소인 간격으로 건너뛰어 이웃 장면끼리 겹치지 않게 한다
/** sideways: 글을 옆에 두는 넓은 짜임을 쓸지(공유 틀은 화면이 넓어도 세로라 쓰지 않는다) */
function lookAt(v: View, at: number, broad = wide.value): Look {
  const n = pIndex.value;
  const family = v.layout === "hero" ? (HERO_FAMILIES[n % HERO_FAMILIES.length] as Family) : v.family;
  const sideways = broad && (v.layout === "text" || v.layout === "bars" || v.layout === "prompt");
  const comp = sideways ? (WIDE_COMPS[(n + at) % 2] as Comp) : (v.comps[n % v.comps.length] as Comp);
  return { family, comp, variant: VARIANTS[(n + at * 2) % VARIANTS.length] as Variant, shape: SHAPES[(n + at * 3) % SHAPES.length] as ShapeName, motif: n + at };
}
const look = computed(() => lookAt(view.value, index.value));
const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const still = computed(() => REDUCED);
const greyed = computed(() => new URLSearchParams(location.search).get("grey") === "1");

// 색: 장면의 색 출처(아트, 글자 열쇠, 누른 그달 색)에서 역할 색을 만든다. 아트 색은 표지에서 미리 뽑아 둔다(1위 먼저)
const palette = useStoryPalette(() => NaN);
const scheme = computed(() => storyScheme(lookKey(props.scope, owner.value, recap.periodKey.value)));
const cardScheme = scheme;
// 공유 이미지의 배경: 고르기 전에는 지금 테마의 색(보고 있는 모습 그대로). 고르기 줄은 지금 테마, 반대 테마, 대표 색 순서
const themeStyle = computed<CardStyle>(() => (dark.value ? "dark" : "light"));
const styleOrder = computed<CardStyle[]>(() => [themeStyle.value, themeStyle.value === "dark" ? "light" : "dark", "art"]);
const pickedStyle = ref<CardStyle | null>(null);
const cardStyle = computed<CardStyle>(() => pickedStyle.value ?? themeStyle.value);
const coverVars = computed(() => palette.varsOf(wall.value[0], "surface", scheme.value));
// 오른쪽 창은 장면과 같은 시드, 변형의 색 체계를 따른다(무대 옆에 다른 색의 창이 붙어 보이지 않게). 곡의 색은 창의 아트와 그 뒤 흐린 배경이 낸다.
// 표지와 요약은 지금 곡 아트의 색(곡이 없으면 표지 색)
const STORY_SCHEME_OF: Partial<Record<Variant, StoryScheme>> = { tonalspot: "tonalSpot", vibrant: "vibrant", expressive: "expressive" };
const tintAt = (v: View, lk: Look) => varsOfSeed(seedOf(v.color), "surface", STORY_SCHEME_OF[lk.variant] ?? "tonalSpot");
const sceneTint = computed(() => tintAt(view.value, look.value));
const dockTint = computed(() => (onStage.value ? sceneTint.value : song.value?.art ? palette.varsOf(song.value.art, "surface", scheme.value) : coverVars.value));
/** 공유 메뉴의 색: 나갈 장면의 색을 따른다(요약 페이지도 재생 중인 곡이 아니라 그 페이지의 색) */
const shareTint = computed(() => (scene.value.kind === "summary" ? sceneTint.value : dockTint.value));
function seedOf(c: { key: string; art: string | null }): number {
  const got = c.art ? palette.seedFor(c.art) : NaN;
  return Number.isNaN(got) || got === 0 ? seedOfText(c.key) : got;
}
/** style: 공유 이미지로 고른 배경(없으면 화면 테마를 따른다) */
function paintAt(v: View, lk: Look, style?: CardStyle): Record<string, string> {
  const c = v.color;
  const night = style ? style === "dark" : dark.value;
  const colors: Record<string, string> = { ...stageColors(seedOf(c), lk.variant, night, c.calm, style === "art") };
  colors["--day"] = (night ? colors["--hero"] : colors["--accent"]) as string;
  return v.layout === "hero" ? { ...colors, "--field": colors["--hero"]!, "--motif": colors["--hero-motif"]!, "--motif-2": colors["--hero-motif"]! } : colors;
}
const paint = computed(() => paintAt(view.value, look.value));
watch(
  scenes,
  (list) => {
    // 색과 판의 그림을 미리 받아 둔다(1위부터). 장면에 닿은 뒤에 받으면 판이 비어 있다가 뜬다.
    // 미끼, 팩 카드, 목록의 그림은 사라진 영상인지만 미리 확인한다(장면에서 미끼 수가 바뀌거나 회색 칸이 잠깐 떴다가 사라지지 않게)
    const warm = (url: string | null | undefined) => {
      if (!url) return;
      palette.want(url);
      void artOf(url);
    };
    warm(list.find((s) => s.kind === "top1")?.art);
    for (const s of list) {
      warm(s.art);
      if (s.kind === "milestones") for (const m of s.items) warm(m.song?.thumbnail);
      if ("decoys" in s) for (const url of s.decoys) liveArt(url);
      if ("entries" in s) for (const e of s.entries) if ("thumbnail" in e) liveArt(e.thumbnail);
      if (s.kind === "lineup") for (const url of s.arts) liveArt(url);
      if (s.kind === "pack") for (const c of s.cards) liveArt(c.art);
    }
  },
  { immediate: true },
);

// 1위 공개. 아트는 1위 곡 장면에 닿기 전(바로 앞 장면에서 끌 때)에 받아 둔다
const heroArts = ref<Record<string, Art>>({});
watch(
  [index, scenes],
  () => {
    for (const s of scenes.value.slice(Math.max(0, index.value - 1), index.value + 2)) {
      const url = s.kind === "top1" ? s.card.entry.thumbnail : null;
      if (url && !heroArts.value[url]) void artOf(url).then((got) => got && (heroArts.value = { ...heroArts.value, [url]: got }));
    }
  },
  { immediate: true },
);
function heroOf(s: StoryScene): PageModel["hero"] {
  if (s.kind !== "top1") return { art: null, by: "", days: [], weeks: false };
  const max = Math.max(1, ...s.days);
  const days = s.days.slice(0, s.elapsed).map((v) => v / max);
  return { art: (s.card.entry.thumbnail && heroArts.value[s.card.entry.thumbnail]) || null, by: s.card.entry.artists[0] ?? s.card.entry.uploader ?? "", days, weeks: days.length > 42 };
}
// 팩
const PACK_TILT = [0, -5, 4];
const PACK_FACES = ["window", "badge"] as const;
const taglineOf = (s: StoryScene) => (s.kind === "pack" ? (text.recapStory.copyOf(s, 0, ctx.value, timeZone.value).joke ?? "") : "");

// 장의 재료(StagePage). 넘어가는 동안 나가는 장은 마지막 재료를 쥐고 있다. 끄는 동안 따라오는 장도 같은 함수로 만들어 손을 떼면 진짜 장과 같은 모습이다
const instant = ref(false);
function modelAt(at: number, step: number, opts: { instant: boolean; frozen?: boolean; size?: PageModel["size"]; style?: CardStyle }): PageModel {
  const s = scenes.value[at] ?? scenes.value[0]!;
  const v = viewAt(at, step);
  const lk = lookAt(v, at, opts.size ? opts.size.wide : wide.value);
  const sized = opts.size ?? (!footed.value && s.kind !== "pack" && (viewAt(at, s.steps - 1).more || SHARED.has(s.kind)) ? { ...size.value, foot: MORE_FOOT } : size.value);
  return {
    scene: s,
    index: at,
    inner: step,
    view: v,
    look: lk,
    paint: paintAt(v, lk, opts.style),
    size: sized,
    name: short.value,
    packTagline: taglineOf(s),
    tilt: PACK_TILT[pIndex.value % PACK_TILT.length]!,
    packFace: PACK_FACES[pIndex.value % PACK_FACES.length]!,
    hero: heroOf(s),
    still: still.value,
    instant: opts.instant,
    frozen: opts.frozen,
    packCopies: s.kind === "pack" ? Array.from({ length: s.steps }, (_, k) => text.recapStory.copyOf(s, k, ctx.value, timeZone.value)) : undefined,
    playing: at === index.value && step === inner.value ? clipKey.value : null,
    packRush: at === index.value ? packRush.value : 0,
  };
}
const pageModel = computed<PageModel>(() => modelAt(index.value, inner.value, { instant: instant.value }));
// 공유 메뉴의 미리보기: 지금 장면의 끝 박자를 나갈 이미지 틀(9:16)에 다시 짠다. 위아래는 누구의 리캡 띠와 서명이 차지한다
/** 공유 버튼을 다는 장면. 공개하는 장면(3, 2, 1위 곡), 공유하기에 알맞지 않은 장면(멀어진 가수), 모음 페이지가 대신하는 장면(가수 카드, 숨은 주인공이 둘 이상일 때의 하나하나)은 뺀다 */
const SHARED = new Set<StoryScene["kind"]>(["first", "minutes", "together", "airwaves", "channels", "era", "tuner", "place", "fresh", "met", "roster", "lineup", "rank", "top1", "mixtape", "busiest", "trophies", "mine", "server", "found", "months"]);
/** at 장면의 beat 박자에 공유 버튼이 있는가(공개가 끝난 뒤) */
const sharesAt = (at: number, beat: number) => {
  const s = scenes.value[at];
  // 숨은 주인공이 한 곡이면 모음 페이지가 없어 그 곡의 장이 공유를 맡는다
  const lone = s?.kind === "award" && !scenes.value.some((x) => x.kind === "trophies");
  return Boolean(s && (SHARED.has(s.kind) || lone) && beat >= settleAt(s));
};
// 미리보기는 지금 보는 박자(서버와 나는 박자마다 다른 곡을 보인다). 공유 버튼은 공개가 끝난 뒤에만 보여 티저 박자는 오지 않는다
/**
 * 공유 메뉴의 장 묶음. 지금 장면과, 그 장면이 모아 보이는 하나하나(숨은 주인공의 상)나 박자마다 다른 장(서버와 나)을 함께 싣는다.
 * 상위 곡, 1위, 2위, 3위는 장면마다 따로 공유한다.
 * 장은 나갈 이미지 틀(FRAME)로 다시 짠다. start: 처음 고른 장(지금 보는 것)
 */
const shareDeck = computed(() => {
  const at = index.value;
  const s = scene.value;
  const frame = (i: number, beat: number) => modelAt(i, beat, { instant: true, frozen: true, size: { ...size.value, w: FRAME.w, h: FRAME.h, wide: false, zoom: 1, chrome: HEAD_PX, foot: FOOT_PX }, style: cardStyle.value });
  const name = (i: number) => pageNames.value[i - 1] ?? "";
  const whole = (ids: number[], start = 0) => ({ models: ids.map((i) => frame(i, scenes.value[i]!.steps - 1)), names: ids.map(name), start });
  const ids = (pick: (x: StoryScene) => boolean) => scenes.value.flatMap((x, i) => (pick(x) ? [i] : []));
  if (s.kind === "trophies") return whole([at, ...ids((x) => x.kind === "award")]);
  if (s.kind === "summary") return { models: null, names: summaryDeck.value.map((_, i, all) => text.recapStory.summary.cardAt(i + 1, all.length)), start: summaryEl.value?.front ?? 0 };
  if (s.kind === "server" && s.steps > 1) return { models: Array.from({ length: s.steps }, (_, b) => frame(at, b)), names: Array.from({ length: s.steps }, () => name(at)), start: inner.value };
  return { models: [frame(at, inner.value)], names: [name(at)], start: 0 };
});
/** 요약 페이지의 카드(공유 메뉴가 요약 페이지와 같은 카드와 색을 그린다)와 배경 견본(그 배경으로 그린 바탕색. 요약은 결산 카드, 그 밖은 지금 장면) */
const summaryDeck = computed(() => (recap.data.value ? summaryCards(recap.data.value.recap, extras.value, props.scope === "guild", coverIcon.value) : []));
const cardPalette = useStoryPalette(() => brandSeed.value);
const swatches = computed(() => {
  if (scene.value.kind !== "summary") return Object.fromEntries(CARD_STYLES.map((one) => [one, paintAt(view.value, look.value, one)["--field"]])) as Record<CardStyle, string>;
  const c = recap.data.value ? recapCardContent(recap.data.value.recap) : null;
  const art = c
    ? seedArtOf(
        c.songs.map((e) => e.thumbnail ?? null),
        c.extraArts,
      )
    : null;
  return Object.fromEntries(CARD_STYLES.map((one) => [one, cardPalette.cardPaintOf(art, TONE_OF_STYLE[one], cardScheme.value).field])) as Record<CardStyle, string>;
});

// 지금 까는 곡. 1위 곡 장면은 공개 박자 전에 앞에서 깔던 곡을 잇는다(박자마다의 곡이 앞 박자를 잇는다)
const clipAt = (at: number, step: number) => clips.value[at]?.[Math.min(step, (clips.value[at]?.length ?? 1) - 1)] ?? null;
// 장르, 연대 막대에서 눌러 고른 곡은 그 박자 동안 깔던 곡을 대신한다(박자가 바뀌면 풀린다)
const chosen = ref<{ at: string; key: string } | null>(null);
const beatId = computed(() => `${index.value}.${inner.value}`);
// 더 보기 레이어(열린 동안 저절로 넘기지 않되 소리를 줄이지 않는다. 그 안에서 곡을 골라 듣는다)
const listing = ref<More | null>(null);
/** 팩이 열리는 중이거나 1위 카드가 뒤집히기 전인가, 팩에 보낸 서두르기 신호 수 */
const packBusy = ref(false);
const packRush = ref(0);
watch(beatId, () => {
  chosen.value = null;
  listing.value = null;
});
function pick(key: string) {
  if (isTop(key) && !topOpen.value) return;
  chosen.value = { at: beatId.value, key };
  // 누름이 곧 듣겠다는 뜻이라 막힌 소리를 풀고 꺼 둔 소리도 켠다
  director.unlock();
  if (director.muted.value) director.setMuted(false);
}
// 여는 첫 곡은 예고부터 흐르되 되감기가 첫 곡에 설 때까지 먹먹하게 붙잡고, 지금 나오는 곡 칸에도 이름을 내지 않는다.
// 시상대와 1위 찾기도 그림을 찾을 때까지 같게 가린다(곡 이름이 보이면 찾기 전에 답을 안다).
// 답을 찾는 순간(found) 터뜨리고, 찾기 전에 결과 박자로 넘기면 그때 터뜨린다. 한 번 터뜨리면 박자를 떠나기 전까지 다시 붙잡지 않는다
const found = ref(false);
watch([index, inner], () => (found.value = false));
const searching = computed(() => (view.value.focal.kind === "plate" && Boolean(view.value.focal.search)) || (view.value.layout === "hero" && Boolean(view.value.search)));
const veiled = computed(() => {
  const s = scene.value;
  if (found.value || instant.value || still.value) return false;
  // 첫 곡의 소리가 그 곡이 아니면(찾지 못해 다른 곡을 깔면) 붙잡았다 터뜨리지 않는다. 터지는 순간 들리는 곡이 첫 곡인 척하게 된다
  const own = s.kind === "first" && s.clip === s.entry.key;
  return (own && Boolean(s.tease) && inner.value === 0) || searching.value;
});
watch(veiled, (on) => (on ? director.hold(true) : scene.value.kind === "first" || searching.value ? director.drop() : director.hold(false)), { immediate: true });
const clipKey = computed(() => {
  if (index.value === 0) return null;
  if (chosen.value?.at === beatId.value) return chosen.value.key;
  const want = clipAt(index.value, inner.value);
  return want && isTop(want) && !topOpen.value ? null : want;
});
const song = computed(() => {
  const key = clipKey.value;
  const clip = key ? recap.data.value?.clips[key] : undefined;
  if (!clip || index.value === 0) return null;
  // 가리는 동안도 곡은 먹먹하게 흐르니 "나오는 곡이 없다"고 하지 않고 이름만 감춘다
  if (veiled.value) return { title: F.veiled, artist: null, art: null };
  return { title: text.bot.labels.songTitle(clip.title), artist: clip.artist, art: liveArt(clip.thumbnail) };
});
watch(
  () => song.value?.art,
  (url) => url && palette.want(url),
  { immediate: true },
);
// 개발 서버의 시험용: 지금 재생 중인 구간이 어느 줄인지(녹화 스크립트가 1위 곡이 공개 전에 재생되지 않았는지 본다)
if (import.meta.env.DEV) {
  const keyOfUrl = (url: string | null) => (url ? (Object.keys(recap.data.value?.clips ?? {}).find((k) => recap.clipUrl(k) === url) ?? url) : null);
  const heard: string[] = [];
  (window as unknown as { __recapLevel?: unknown }).__recapLevel = director.level;
  watch(director.playing, (url) => {
    const key = keyOfUrl(url);
    if (key) heard.push(`${index.value}.${inner.value}:${key}:${isTop(key) ? "TOP" : "-"}:${topOpen.value ? "open" : "closed"}`);
    (window as unknown as { __recapSound?: unknown }).__recapSound = { playing: key, heard: [...heard], top: topKey.value, topOpen: topOpen.value };
  });
}
let revealedTop = false;
watch(
  [clipKey, index, inner],
  ([key, at]) => {
    const s = scenes.value[at];
    if (at === 0) void director.play(null);
    else if (s?.kind === "top1" && key === topKey.value && !revealedTop) {
      revealedTop = true;
      void director.reveal(recap.clipUrl(key));
    } else void director.play(recap.clipUrl(key));
    // 다음 박자, 다음 장면의 곡을 미리 받는다(1위 곡은 공개 전에는 받지 않는다. 1위 곡 장면에서만 따로 받는다)
    for (const ahead of [clipAt(at, inner.value + 1), clipAt(at + 1, 0)]) if (ahead && (!isTop(ahead) || topOpen.value)) director.prefetch(recap.clipUrl(ahead));
    // 1위 곡 장면의 예고에서는 1위 곡을 받아 풀어만 둔다(울리지 않는다). 공개의 정적이 받는 시간만큼 늘어나지 않게
    if (s?.kind === "top1") director.prefetch(recap.clipUrl(topKey.value));
    // 풀어 둔 소리는 앞뒤 장면의 곡만 남긴다. 멀리 되돌아가면 그 곡은 다시 푸느라 0.3초쯤 늦게 나온다(그동안 이전 곡이 계속 흐른다)
    const near = [at - 1, at, at + 1].flatMap((k) => clips.value[k] ?? []).map((k) => recap.clipUrl(k));
    director.keep(s?.kind === "top1" ? [...near, recap.clipUrl(topKey.value)] : near);
  },
  { immediate: true },
);
watch(recap.periodKey, () => (revealedTop = false));

// 표지와 요약은 페이지 규칙(style.css)을 따른다: 머리 문장이 먼저(data-tease-in), TEASE_MS 뒤에 나머지가 들어온다(data-in).
// 처음 상태가 한 번 그려진 다음 프레임에 붙여야 들어오는 움직임이 보인다
const TEASE_MS = 1200;
const teaseIn = ref(false);
const landed = ref(false);
let landing: ReturnType<typeof setTimeout> | undefined;
const summaryEl = ref<InstanceType<typeof RecapStorySummary> | null>(null);
watch(
  [index, pageKey],
  () => {
    clearTimeout(landing);
    teaseIn.value = false;
    landed.value = false;
    if (onStage.value) return;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        teaseIn.value = true;
        if (still.value || scene.value.kind !== "summary") landed.value = true;
        else landing = setTimeout(() => (landed.value = true), TEASE_MS);
      }),
    );
  },
  { immediate: true },
);
onUnmounted(() => clearTimeout(landing));
// 요약 카드를 찍는 순간은 소리 없이 진동만
function shutter() {
  navigator.vibrate?.(16);
}

// 박자가 바뀌면 초점을 스테이지로(넘김 뒤 스크린 리더가 새 글을 읽게)
watch([index, pageKey], () => {
  void nextTick(() => {
    const at = document.activeElement;
    if (!at || at === document.body) root.value?.focus({ preventScroll: true });
  });
});

const sharing = ref(false);
/** 공유 메뉴를 연 버튼(가운데 창이 그 버튼에서 커져 나온다) */
const shareFrom = ref<HTMLElement | null>(null);
function openShare(e: MouseEvent) {
  shareFrom.value = e.currentTarget as HTMLElement;
  sharing.value = true;
}
const picking = ref(false);
const switching = ref<"sheet" | "rail" | null>(null);
useCloseLayer(
  computed(() => switching.value === "rail"),
  () => (switching.value = null),
);
function switchTo(key: string) {
  recap.periodKey.value = key;
  switching.value = null;
}
// 창이 열린 동안 소리를 밀어 둔다
watch([sharing, picking, switching], ([a, b, c]) => director.duck(Boolean(a || b || c)));
// 위 진행 막대. 칸 i는 챕터 i이고 barAt은 지금까지 찬 칸 수(지금 칸은 챕터 안 페이지와 박자만큼)다.
// 여러 칸을 건너뛰면 칸들이 동시에 차지 않고 하나로 이어진 막대처럼 앞 칸부터 차례로 차고 빈다(칸마다 지연 시간과 길이를 나눈다)
const barAt = computed(() => {
  const c = chapters.value[chapterAt.value];
  if (index.value < 1 || !c) return 0;
  return chapterAt.value + (index.value - c.first + (inner.value + 1) / (scene.value.steps || 1)) / c.count;
});
const sweep = ref({ from: 0, to: 0 });
watch(barAt, (to, from) => (sweep.value = { from, to }));
/** 한 칸 안의 전환은 SWEEP_MS, 건너뛰는 칸마다 SWEEP_PAGE_MS씩 늘고 SWEEP_MAX_MS를 넘지 않는다(ms) */
const SWEEP_MS = 220;
const SWEEP_PAGE_MS = 30;
const SWEEP_MAX_MS = 480;
function fillStyle(i: number) {
  const width = `${Math.min(1, Math.max(0, barAt.value - i)) * 100}%`;
  const { from, to } = sweep.value;
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const a = Math.max(i, lo);
  const b = Math.min(i + 1, hi);
  if (b <= a || Math.ceil(hi) - Math.floor(lo) <= 1) return { width };
  const total = Math.min(SWEEP_MAX_MS, SWEEP_MS + SWEEP_PAGE_MS * (hi - lo));
  const ms = (d: number) => `${Math.round((d / (hi - lo)) * total)}ms`;
  const forward = to > from;
  const first = forward ? a === lo : b === hi;
  const last = forward ? b === hi : a === lo;
  // 처음 칸은 가속, 마지막 칸은 감속, 가운데는 일정한 속도라 이음매 없이 한 번에 움직이는 것처럼 보인다
  const easing = last ? "cubic-bezier(0.22, 1, 0.36, 1)" : first ? "cubic-bezier(0.5, 0, 1, 1)" : "linear";
  return { width, transitionDuration: ms(b - a), transitionDelay: ms(forward ? a - lo : hi - b), transitionTimingFunction: easing };
}
// 넓은 화면 목록 줄은 저절로 차오르지 않는다(가득 채워 둔다)
const stillClock = { progress: ref(1) };

// 넘김. 장면이 바뀌면 장이 넘어가고(pageIn, pageOut), 장면 안 박자는 같은 장에서 바뀐다.
// 뒤로 넘겨 돌아온 박자는 공개를 다시 하지 않고 끝 모습으로 보인다
let travel: "next" | "back" = "next";
/**
 * 손을 뗀 순간 끈 거리(px, 위로 끌면 음수). 넘어가는 움직임이 그 자리에서 이어진다.
 * 옛 장(pageOut)에서 먼저 읽고 새 장(pageIn)에서 읽은 뒤 값을 지운다
 */
let releasedAt = 0;
function go(step: number) {
  const target = Math.min(Math.max(1, index.value + step), scenes.value.length - 1);
  if (index.value === 0 && step < 0) return;
  if (target === index.value) return;
  const back = target < index.value;
  travel = back ? "back" : "next";
  instant.value = back;
  index.value = target;
  inner.value = back ? Math.max(0, (scenes.value[target]?.steps ?? 1) - 1) : 0;
}
/** 저절로 흐르는 앞 박자가 끝나 손으로 넘기기 시작하는 박자: flow면 마지막 박자, 예고만 있으면 첫 결과 박자, 둘 다 없으면 0 */
const settleAt = (s: StoryScene) => (s.flow ? s.steps - 1 : s.tease ? 1 : 0);
// 넘기는 법을 봤다는 표시(첫 장을 넘기면 기기에 남긴다)
const GUIDED = "recap:guided";
const guided = ref(Boolean(window.localStorage?.getItem(GUIDED)));
function guide() {
  if (guided.value) return;
  guided.value = true;
  try {
    localStorage.setItem(GUIDED, "1");
  } catch {
    // 저장소를 막은 브라우저는 리캡을 닫을 때까지만 기억한다
  }
}
/** force: 팩이 움직이는 중에도 박자를 넘긴다(테스트에서 장면을 옮길 때) */
function next(force = false) {
  if (index.value === 0) return start();
  // 팩이 열리는 중이거나 1위 카드가 뒤집히는 중에는 카드를 넘기지 않고 그 움직임을 서두른다
  if (scene.value.kind === "pack" && packBusy.value && !force) {
    packRush.value++;
    return;
  }
  if (inner.value < scene.value.steps - 1) {
    instant.value = false;
    // 저절로 흐르는 박자(예고, 1위 경쟁)는 누르면 결과로 바로 간다
    inner.value = Math.max(inner.value + 1, settleAt(scene.value));
    return;
  }
  go(1);
}
// 저절로 흐르는 장면(예고, 1위 곡의 경쟁)은 박자의 공개가 다 끝난 뒤(ready) 읽을 틈(FLOW_REST)을 두고 다음 박자로 잇는다.
// 창이 열린 동안은 멈춰 있다가 닫으면 그 박자를 처음부터 기다린다
const FLOW_REST: Partial<Record<View["layout"], number>> = { prompt: 1300, tease: 1900, race: 700 };
/** 움직임을 줄이면 공개가 처음부터 끝난 상태라 읽을 시간을 더 준다(ms) */
const FLOW_STILL = 3600;
let autoTimer = 0;
watch([index, inner, pageKey, () => Boolean(sharing.value || picking.value || switching.value || listing.value), ready], ([at, step, , held, done]) => {
  clearTimeout(autoTimer);
  const s = scenes.value[at];
  if (!s || step >= settleAt(s) || instant.value || held || !done) return;
  autoTimer = stageAfter(still.value ? FLOW_STILL : (FLOW_REST[view.value.layout] ?? 1300), () => {
    if (index.value === at && inner.value === step) inner.value++;
  });
});
onUnmounted(() => clearTimeout(autoTimer));
// 다음 버튼의 재촉: 공개가 저절로 끝난 박자에서 NUDGE_IDLE_MS 동안 아무 입력이 없으면 화살표가 까딱이며 재촉한다(박자마다 한 번).
// 저절로 흐르는 박자, 끝 모습으로 보인 박자(뒤로 돌아옴, 눌러 건너뜀), 다른 일을 하는 동안은 재촉하지 않는다
const NUDGE_IDLE_MS = 2500;
const nudge = ref(false);
let nudgeTimer = 0;
function idleNudge() {
  clearTimeout(nudgeTimer);
  nudge.value = false;
  const s = scene.value;
  if (!ready.value || instant.value || still.value || index.value === 0 || s.kind === "summary" || inner.value < settleAt(s) || guideOn.value) return;
  nudgeTimer = stageAfter(NUDGE_IDLE_MS, () => (nudge.value = !(sharing.value || picking.value || switching.value || listing.value || packBusy.value)));
}
watch([ready, beatId], idleNudge);
onUnmounted(() => clearTimeout(nudgeTimer));
// 팩이 뜯기고 카드가 뒤집히는 순간, 막대가 멈추고 1위가 치고 나가는 순간의 소리와 진동. 1위 카드는 한 번 더 세게
function stageFx(kind: "tear" | "flip" | "top" | "stop" | "break" | "found") {
  if (kind === "found") {
    if (!veiled.value) return;
    found.value = true;
    navigator.vibrate?.(24);
    return;
  }
  if (kind === "tear") director.snap();
  else director.tick(kind === "top" || kind === "break" ? 1 : kind === "stop" ? 0.15 : 0.4);
  if (kind === "tear" || kind === "top" || kind === "break") navigator.vibrate?.(kind === "tear" ? 22 : [18, 40, 28]);
}
// 팩에서 앞 카드로 돌아온 박자는 끝 모습이 아니라 카드가 돌아와 내려앉는 움직임으로 보인다(밀기, 휠, 키, 버튼 모두)
function swipeBack(): void {
  if (inner.value === 0) return back();
  instant.value = false;
  inner.value--;
}
function back(): void {
  if (scene.value.kind === "pack" && inner.value > 0) return swipeBack();
  // 저절로 흐르는 박자는 그 뒤 첫 박자와 한 박자로 친다(흐르는 박자로 돌아가면 다시 저절로 넘어와 뒤로 가기가 먹히지 않는다)
  if (inner.value > settleAt(scene.value)) {
    instant.value = true;
    inner.value--;
    return;
  }
  go(-1);
}

// 장 넘김: 새 장이 아래에서 올라와 옛 장을 덮는다. 옛 장은 크기를 그대로 둔 채 조금만 밀려 올라가며 어두워진다(뒤로 가면 거꾸로).
// 두 장이 늘 겹친다. 장은 제자리를 지나쳤다 돌아오지 않는다(지나치면 덮는 장의 끝이 들려 바탕이 비친다). 끌다가 놓거나 넘기는 중에 다시 넘기면 지금 보이는 자리에서 이어서 넘어간다
const PAGE_MS = 520;
/** 감속만 하는 곡선(M3 emphasized decelerate) */
const PAGE_EASE = "cubic-bezier(0.05, 0.7, 0.1, 1)";
/** 덮이는 장이 밀려나는 몫(덮는 장이 움직인 거리에 대한 비율)과 다 덮였을 때의 어둡기(불투명도) */
const PARALLAX = 0.25;
const SHADE = 0.45;
// 넘긴 순간 메인 스레드 부담을 줄이려 지금 장면의 남은 박자와 다음 장면의 색을 미리 셈해 둔다(stageColors, varsOfSeed가 기억한다).
// 넘김이 끝난 뒤 박자를 하나씩 따로 셈한다. 브라우저가 한가할 때를 기다리면 장면이 계속 움직여 다음 넘김까지 차례가 오지 않는다
/** 넘김이 끝난 뒤 미리 셈하기를 시작하기까지 더 기다리는 시간(ms) */
const WARM_AFTER_MS = 100;
let warming = 0;
watch(
  [index, scenes, dark],
  () => {
    const run = ++warming;
    const at = index.value;
    const beats = [...Array.from({ length: (scenes.value[at]?.steps ?? 0) - inner.value - 1 }, (_, k) => [at, inner.value + 1 + k] as const), ...Array.from({ length: scenes.value[at + 1]?.steps ?? 0 }, (_, k) => [at + 1, k] as const)];
    const warm = async () => {
      for (const [a, b] of beats) {
        if (run !== warming) return;
        const v = viewAt(a, b);
        // 아트 색을 다 뽑은 뒤에 셈한다(그 전에 셈하면 글자 열쇠 색으로 기억되어 넘길 때 다시 셈한다)
        await palette.seeded(v.color.art);
        if (run !== warming) return;
        const lk = lookAt(v, a);
        paintAt(v, lk);
        tintAt(v, lk);
        await new Promise((done) => setTimeout(done));
      }
    };
    setTimeout(() => void warm(), PAGE_MS + WARM_AFTER_MS);
  },
  { immediate: true },
);
/** 덮이는 장의 모습. near: 덮는 장이 덮은 몫(0 ~ 1) */
const underAt = (near: number, h: number) => `translateY(${-PARALLAX * h * near}px)`;
/** 덮는 장의 위 모서리(px). 다 덮으면 0 */
const lipAt = (near: number) => `${Math.round(28 * Math.min(1, (1 - near) * 4))}px ${Math.round(28 * Math.min(1, (1 - near) * 4))}px 0 0`;
/**
 * 덮이며 물러나고 있는 옛 장의 상태(세로 위치 px, 어둡기). 끝나기 전에 뒤로 넘기면 Vue가 그 장을 바로 떼어 내고
 * 같은 장을 새로 붙이므로, 새 장이 이 값을 이어받아 제자리로 돌아온다
 */
let receding: { run: Animation; from: number; to: number; shade: number } | null = null;
/** 넘어가고 있는 장의 현재 상태(세로 위치 px, 위쪽 모서리 둥글기). 움직이지 않으면 null */
function poseNow(node: HTMLElement): { y: number; lip: string } | null {
  if (node.getAnimations().length === 0) return null;
  const css = getComputedStyle(node);
  return { y: new DOMMatrix(css.transform).m42, lip: css.borderTopLeftRadius };
}
/**
 * 장을 움직이고 그 이동(transform)의 Animation을 돌려준다. 위 모서리 둥글기는 따로 움직인다.
 * 한 효과에 border-radius가 섞이면 이동까지 합성 스레드로 가지 못해, 새 장을 그리느라 메인 스레드가 바쁜 동안 넘김이 끊긴다
 */
function turn(node: HTMLElement, frames: Keyframe[], timing: KeyframeAnimationOptions): Animation {
  const lips = frames.map((f) => ({ borderRadius: f.borderRadius }));
  const moves = frames.map(({ borderRadius: _, ...move }) => move);
  if (lips.every((f) => f.borderRadius !== undefined)) node.animate(lips, timing);
  return node.animate(moves, timing);
}
function pageIn(el: Element, done: () => void) {
  const node = el as HTMLElement;
  const rel = releasedAt;
  releasedAt = 0;
  if (still.value) return done();
  const h = stageBox.value.h || window.innerHeight;
  const shade = node.querySelector<HTMLElement>(":scope > .shade");
  node.style.zIndex = travel === "next" ? "2" : "1";
  // 앞으로: 끌려 올라온 자리에서 덮는다. 뒤로: 밀려나 있던 자리(끌린 만큼 돌아온)에서 제자리로
  const near = Math.min(1, Math.abs(rel) / h);
  let fromY = -PARALLAX * h * (1 - near);
  let fromShade = SHADE * (1 - near);
  const was = receding?.run.playState === "running" ? receding : null;
  if (travel === "back" && was) {
    const p = was.run.effect?.getComputedTiming().progress ?? 1;
    fromY = was.from + (was.to - was.from) * p;
    fromShade = was.shade + (SHADE - was.shade) * p;
  }
  const frames: Keyframe[] =
    travel === "next"
      ? [
          { transform: `translateY(${h + rel}px)`, borderRadius: lipAt(near) },
          { transform: "none", borderRadius: "0px" },
        ]
      : [{ transform: `translateY(${fromY}px)` }, { transform: "none" }];
  const run = turn(node, frames, { duration: PAGE_MS, easing: PAGE_EASE });
  if (shade && travel === "back") shade.animate([{ opacity: fromShade }, { opacity: 0 }], { duration: PAGE_MS, easing: PAGE_EASE });
  // z 순서는 풀지 않는다. 물러나는 장이 한 프레임 늦게 치워지면 그 사이 위로 올라와 깜빡인다(다음 넘김이 다시 정한다)
  run.onfinish = () => done();
}
function pageOut(el: Element, done: () => void) {
  const node = el as HTMLElement;
  if (still.value) return done();
  const h = stageBox.value.h || window.innerHeight;
  const shade = node.querySelector<HTMLElement>(":scope > .shade");
  const near = Math.min(1, Math.abs(releasedAt) / h);
  // 들어오던 장이 다 들어오기 전에 다시 넘기면 들어오던 움직임을 멈추고 그 자리에서 바로 물러난다
  const pose = poseNow(node);
  const fromShade = pose && shade ? Number(getComputedStyle(shade).opacity) : SHADE * near;
  for (const a of [...node.getAnimations(), ...(shade?.getAnimations() ?? [])]) a.cancel();
  node.style.zIndex = travel === "next" ? "1" : "2";
  const { frames, fromY } = outFrames(pose, h, near);
  const run = turn(node, frames, { duration: PAGE_MS, easing: PAGE_EASE, fill: "forwards" });
  if (shade && travel === "next") shade.animate([{ opacity: fromShade }, { opacity: SHADE }], { duration: PAGE_MS, easing: PAGE_EASE, fill: "forwards" });
  if (travel === "next") receding = { run, from: fromY, to: -PARALLAX * h, shade: fromShade };
  run.onfinish = () => {
    // 다 물러난 장은 Vue가 떼어 낸다. 붙잡아 두면 떼어 낸 장의 DOM이 다음 넘김까지 메모리에 남는다
    if (receding?.run === run) receding = null;
    done();
  };
}
// 물러나는 장의 움직임: 앞으로 넘기면 새 장 밑으로 가라앉고, 뒤로 넘기면 아래로 빠진다. 움직이던 장(pose)은 그 자리에서 시작한다
function outFrames(pose: ReturnType<typeof poseNow>, h: number, near: number): { frames: Keyframe[]; fromY: number } {
  const ahead = travel === "next";
  const fromY = pose ? pose.y : ahead ? -PARALLAX * h * near : releasedAt;
  const fromLip = pose ? `${pose.lip} ${pose.lip} 0 0` : ahead ? "0px" : lipAt(1 - near);
  const to = ahead ? { transform: underAt(1, h), borderRadius: "0px" } : { transform: `translateY(${h}px)`, borderRadius: lipAt(0) };
  return { frames: [{ transform: `translateY(${fromY}px)`, borderRadius: fromLip }, to], fromY };
}
function jump(at: number) {
  if (at === index.value || index.value === 0) return;
  go(at - index.value);
}
function jumpChapter(i: number) {
  const c = chapters.value[i];
  if (c && i !== chapterAt.value) jump(c.first);
}
// 개발 서버의 테스트 순회용: 장면 종류로 옮기기(n: 그 종류의 몇 번째), 지금 장면 목록
if (import.meta.env.DEV) {
  Object.assign(window as unknown as Record<string, unknown>, {
    __recapGo: (kind: string, n = 0, step = 0) => {
      if (index.value === 0) start();
      const at = scenes.value.map((s, i) => (s.kind === kind ? i : -1)).filter((i) => i >= 0)[n];
      if (at !== undefined) jump(at);
      if (at === index.value) inner.value = 0;
      for (let i = 0; i < step && inner.value < scene.value.steps - 1; i++) next(true);
      return { index: index.value, inner: inner.value, kind: scene.value.kind };
    },
    __recapNext: () => next(),
    __recapBack: () => back(),
    __recapScenes: () => scenes.value.map((s) => `${s.kind}:${s.steps}`),
    __recapAt: () => ({ index: index.value, inner: inner.value, kind: scene.value.kind }),
    __recapCopy: () => scenes.value.map((s) => ({ kind: s.kind, beats: Array.from({ length: s.steps }, (_, k) => text.recapStory.copyOf(s, k, ctx.value, timeZone.value)) })),
  });
}
function replay() {
  travel = "next";
  instant.value = false;
  index.value = 1;
  inner.value = 0;
}
function start() {
  director.unlock();
  if (state.value !== "opened") return;
  go(1);
}
// 브라우저가 소리를 막고 있으면 소리 버튼은 끄기가 아니라 켜기다(꺼진 모양으로 보인다)
const quiet = computed(() => director.muted.value || director.blocked.value);
// 소리 부르기: 고른 적 없이 꺼진 소리(봇이 곡을 트는 중이라 꺼 두고 시작)는 첫 장을 넘길 때까지, 브라우저가 막은 소리는 풀릴 때까지
// 소리 켜는 자리를 강조해 둔다. 사용자가 끈 소리에는 소리 부르기를 하지 않는다(버튼 모양으로 이미 알 수 있다)
const pastFirst = ref(false);
watch(index, (now, was) => {
  if (now === 0) pastFirst.value = false;
  else if (was === 1 && now > 1) {
    pastFirst.value = true;
    guide();
  }
});
const soundCall = computed(() => index.value > 0 && ((director.blocked.value && !director.muted.value) || (director.muted.value && !director.chose.value && !pastFirst.value)));
function toggleSound() {
  const opening = director.blocked.value || director.justWoke();
  director.unlock();
  if (!opening) director.setMuted(!director.muted.value);
}

// 손가락: 위로 끌면 다음 장이 손을 따라 밑에서 올라와 덮고, 아래로 끌면 지금 장이 손을 따라 내려가 앞 장을 드러낸다. 놓으면 넘기거나 돌아온다.
// 장면 안 박자로 넘어가거나 넘길 곳이 없으면 장은 움직이지 않는다(조금 따라왔다 튕겨 돌아오면 움찔하는 것처럼 보인다). 좌우로 미는 것은 팩이 맡는다.
// 동작 줄이기 설정에서는 장이 손을 따라오지 않고 놓을 때 넘긴다
const DRAG_SHARE = 0.18;
const FLICK_SPEED = 0.5;
const MOVE_PX = 10;
const drag = ref(0);
const dragging = ref(false);
let press: { x: number; y: number; axis: "x" | "y" | null; control: boolean; lastY: number; lastT: number; speed: number; beat: string } | null = null;
let swiped = false;
const onControl = (e: Event) => Boolean((e.target as HTMLElement).closest("button, a, input, [data-story-controls]"));
// 끄는 쪽으로 넘어가면 장이 바뀌는가(아니면 장면 안 박자이거나 끝)
const turnsPage = (up: boolean) => (up ? inner.value >= scene.value.steps - 1 && index.value < scenes.value.length - 1 : inner.value <= settleAt(scene.value) && index.value > 1);
const shownDrag = computed(() => (turnsPage(drag.value < 0) ? drag.value : 0));
// 끄는 동안 지금 장: 위로 끌면 덮이는 장처럼 조금만 밀리며 어두워지고, 아래로 끌면 손을 1:1로 따라 내려가며 앞 장을 드러낸다
const dragStyle = computed(() => {
  if ((!dragging.value && !lifted.value) || !shownDrag.value || still.value) return undefined;
  const h = stageBox.value.h || window.innerHeight;
  const near = Math.min(1, Math.abs(shownDrag.value) / h);
  if (shownDrag.value < 0) return { transform: underAt(near, h), "--peek-shade": String(SHADE * near) };
  return { transform: `translateY(${shownDrag.value}px)`, borderRadius: lipAt(1 - near), zIndex: 2 };
});
// 끄는 동안 따라오는 장. 앞으로는 다음 장면의 공개 전 모습(손을 떼면 진짜 장이 그 자리, 그 모습에서 이어받는다), 뒤로는 앞 장면의 끝 모습.
// 요약은 장이 아니라 페이지라 같은 바탕색의 빈 장이 따라온다. 넘기지 않고 놓으면 제자리로 돌아간 뒤 치운다
const peek = ref<{ at: number; back: boolean; model: PageModel | null } | null>(null);
let peekTimer = 0;
function wantPeek(up: boolean) {
  const at = index.value + (up ? 1 : -1);
  const s = turnsPage(up) ? scenes.value[at] : undefined;
  if (!s || s.kind === "cover" || still.value) return void (peek.value = null);
  if (peek.value?.at === at) return;
  clearTimeout(peekTimer);
  peek.value = { at, back: !up, model: s.kind === "summary" ? null : modelAt(at, up ? 0 : s.steps - 1, { instant: !up, frozen: up }) };
}
const peekNear = computed(() => Math.min(1, Math.max(0, shownDrag.value / (stageBox.value.h || window.innerHeight))));
const peekStyle = computed(() => {
  const h = stageBox.value.h || window.innerHeight;
  if (!peek.value?.back) {
    const near = Math.min(1, Math.max(0, -shownDrag.value / h));
    return { transform: `translateY(${h + Math.min(0, shownDrag.value)}px)`, borderRadius: lipAt(near), zIndex: 3 };
  }
  const near = peekNear.value;
  return { transform: underAt(1 - near, h), "--peek-shade": String(SHADE * (1 - near)), zIndex: 1 };
});
function dropPeek(now: boolean) {
  clearTimeout(peekTimer);
  if (now) peek.value = null;
  else peekTimer = stageAfter(460, () => !dragging.value && (peek.value = null));
}
// 넘기는 법의 시연: 끌기와 같은 경로로 다음 장을 GUIDE_LIFT만큼 올렸다가 내린다(소리의 끌기 반응, 넘김 기록은 건드리지 않는다)
const GUIDE_LIFT = 0.2; // 스테이지 높이에 대한 몫
const GUIDE_HOLD_MS = 1400;
const GUIDE_EVERY_MS = 3500;
const lifted = ref(false);
let liftTimer = 0;
// 움직임 줄이기에서는 장이 처음부터 끝 모습이라 공개가 끝나기(ready)를 기다리지 않는다
const guideOn = computed(() => layout.value === "phone" && index.value === 1 && !guided.value && (ready.value || still.value) && turnsPage(true) && !listing.value && !switching.value && !sharing.value);
function lift() {
  if (!guideOn.value || dragging.value || still.value) return;
  wantPeek(true);
  if (!peek.value) return;
  lifted.value = true;
  // 따라올 장이 아래에 붙은 뒤 다음 프레임에 올려야 넘김(settle)이 걸린다
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (!lifted.value || dragging.value) return;
      drag.value = -(stageBox.value.h || window.innerHeight) * GUIDE_LIFT;
      liftTimer = stageAfter(GUIDE_HOLD_MS, () => {
        drag.value = 0;
        liftTimer = stageAfter(460, () => {
          lifted.value = false;
          if (!dragging.value) peek.value = null;
          liftTimer = stageAfter(GUIDE_EVERY_MS, lift);
        });
      });
    }),
  );
}
function stopLift() {
  clearTimeout(liftTimer);
  if (!lifted.value) return;
  lifted.value = false;
  if (dragging.value) return;
  drag.value = 0;
  dropPeek(false);
}
watch(guideOn, (on) => {
  stopLift();
  if (on) liftTimer = stageAfter(600, lift);
});
onUnmounted(() => clearTimeout(liftTimer));
const guideStyle = computed(() => {
  const h = stageBox.value.h || window.innerHeight;
  return { transform: `translateY(${still.value ? h - FOOT_PHONE - 8 - 64 : h + Math.min(0, shownDrag.value) + 16}px)` };
});
// data-scroll 칸은 자기가 스크롤하는 축(값이 "x"면 가로, 없으면 세로)의 제스처만 가져간다. 다른 축은 이야기 넘기기로 넘어간다
function scrollsItself(target: EventTarget | null, axis: "x" | "y"): boolean {
  const box = (target as HTMLElement | null)?.closest("[data-scroll]");
  return !!box && (box.getAttribute("data-scroll") === "x" ? "x" : "y") === axis;
}
function down(e: PointerEvent) {
  idleNudge();
  swiped = false;
  stopLift();
  press = { x: e.clientX, y: e.clientY, axis: null, control: onControl(e), lastY: e.clientY, lastT: e.timeStamp, speed: 0, beat: beatId.value };
}
function move(e: PointerEvent) {
  if (!press) return;
  const dx = e.clientX - press.x;
  const dy = e.clientY - press.y;
  if (!press.axis && Math.hypot(dx, dy) > MOVE_PX) press.axis = Math.abs(dy) >= Math.abs(dx) ? "y" : "x";
  if (press.axis !== "y" || index.value === 0 || scrollsItself(e.target, "y")) return;
  const dt = e.timeStamp - press.lastT;
  if (dt > 0) press.speed = (e.clientY - press.lastY) / dt;
  press.lastY = e.clientY;
  press.lastT = e.timeStamp;
  dragging.value = true;
  drag.value = dy;
  wantPeek(dy < 0);
  director.dragTo(Math.min(1, Math.abs(shownDrag.value) / ((stageBox.value.h || window.innerHeight) * 0.5)));
}
function up(e: PointerEvent) {
  director.unlock();
  const was = press;
  press = null;
  if (!was) return;
  const dy = e.clientY - was.y;
  if (was.axis === "y") return releaseY(was, dy);
  // 같은 누르기를 장 안(팩의 카드 넘기기)에서 이미 받아 박자가 바뀌었으면 새 박자를 건드리지 않는다
  if (was.axis === "x" || was.control || was.beat !== beatId.value) return;
  // 누르기는 장을 넘기지 않는다. 공개 중이면 남은 움직임을 건너뛰어 끝 모습을 보이고, 저절로 흐르는 박자(예고, 1위 경쟁)는 결과로 바로 간다
  if (inner.value < settleAt(scene.value)) return next();
  skip();
}
// 위아래 끌기를 놓았을 때: 충분히 끌었거나 튕겼으면 넘기고, 아니면 제자리로
function releaseY(was: NonNullable<typeof press>, dy: number) {
  const height = stageBox.value.h || window.innerHeight;
  const far = Math.abs(dy) > height * DRAG_SHARE || Math.abs(was.speed) > FLICK_SPEED;
  swiped = was.control;
  const moved = shownDrag.value;
  dragging.value = false;
  drag.value = 0;
  director.dragTo(0);
  if (index.value === 0) {
    if (far && dy < 0) start();
    return;
  }
  releasedAt = far && turnsPage(dy < 0) ? moved : 0;
  const page = index.value;
  if (far && dy < 0) next();
  else if (far) back();
  // 같은 장 안에서 박자만 바뀌면 장이 넘어가지 않으니 끌린 거리를 남기지 않는다
  if (index.value === page) {
    releasedAt = 0;
  }
  // 넘어갔으면 진짜 장이 따라오던 장의 자리에서 이어받는다
  dropPeek(index.value !== page);
}
/** 이 박자의 공개를 끝 모습으로 건너뛴다. 팩은 누르기를 직접 받아 열리는 움직임을 서두른다 */
function skip() {
  if (scene.value.kind === "summary") return skipShot();
  if (index.value === 0 || ready.value || instant.value || still.value || scene.value.kind === "pack") return;
  instant.value = true;
}
// 요약은 머리 문장과 찍기를 건너뛰고 카드가 놓인 모습으로 간다
function skipShot() {
  if (still.value || !summaryEl.value) return;
  clearTimeout(landing);
  summaryEl.value.finish();
  landed.value = true;
}
function swallowClick(e: MouseEvent) {
  if (!swiped) return;
  swiped = false;
  e.stopPropagation();
  e.preventDefault();
}
function cancel() {
  press = null;
  dragging.value = false;
  drag.value = 0;
  dropPeek(false);
  director.dragTo(0);
}

const WHEEL_PX = 40;
const WHEEL_QUIET_MS = 220;
let wheelSum = 0;
let wheelLocked = false;
let wheelTimer: ReturnType<typeof setTimeout> | undefined;
function onWheel(e: WheelEvent) {
  idleNudge();
  if (sharing.value || picking.value || switching.value || listing.value || scrollsItself(e.target, Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? "y" : "x")) return;
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => {
    wheelLocked = false;
    wheelSum = 0;
  }, WHEEL_QUIET_MS);
  if (wheelLocked) return;
  wheelSum += Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
  if (Math.abs(wheelSum) < WHEEL_PX) return;
  wheelLocked = true;
  director.unlock();
  if (wheelSum > 0) next();
  else back();
}
function onKey(e: KeyboardEvent) {
  idleNudge();
  if (sharing.value || picking.value || switching.value || listing.value || ((e.target as HTMLElement).closest("button, [role=slider]") && (e.key === " " || e.key === "Enter" || e.key.startsWith("Arrow")))) return;
  const run = KEYS[e.key];
  if (!run) return;
  director.unlock();
  run();
  e.preventDefault();
}
const forward = () => next();
const backward = () => back();
const KEYS: Record<string, () => unknown> = { ArrowRight: forward, ArrowDown: forward, PageDown: forward, " ": forward, ArrowLeft: backward, ArrowUp: backward, PageUp: backward, m: toggleSound, M: toggleSound };

useCloseLayer(ref(true), closeStory);
const root = ref<HTMLElement | null>(null);
useResizeObserver(root, ([entry]) => (box.value = { w: entry?.contentRect.width ?? 0, h: entry?.contentRect.height ?? 0 }));
const shown = ref(false);
let bodyOverscroll = "";
onMounted(() => {
  requestAnimationFrame(() => requestAnimationFrame(() => (shown.value = true)));
  void nextTick(() => root.value?.focus());
  window.addEventListener("resize", onResize);
  holdToasts(true);
  bodyOverscroll = document.documentElement.style.overscrollBehavior;
  document.documentElement.style.overscrollBehavior = "none";
});
// 휴대폰은 이야기가 위 막대를 덮으니 알림 서랍(미루지 않는 세션 띠)을 이야기 머리줄 아래에 막 없이 띄운다. 표지에는 머리줄이 없어 닫기 버튼(위 8px, 40px) 아래에 둔다
const headerEl = ref<HTMLElement | null>(null);
const { bottom: headerBottom } = useElementBounding(headerEl);
const COVER_TOP = 56;
watch([layout, headerBottom, index, phoneSide], () => (coverTop.value = layout.value === "phone" && !phoneSide.value ? (index.value > 0 && headerBottom.value > 0 ? headerBottom.value : COVER_TOP) : null), { immediate: true });
onUnmounted(() => {
  coverTop.value = null;
  shell.fitsDesk = false;
  window.removeEventListener("resize", onResize);
  holdToasts(false);
  document.documentElement.style.overscrollBehavior = bodyOverscroll;
  director.close();
});
const LEAVE_MS = 180;
// 위 막대의 뒤로 가기 버튼, 닫기 버튼, Esc: 장면을 보는 중이면 표지로 돌아가고 표지에서만 리캡 화면을 나간다
function closeStory() {
  if (index.value === 0) return leave("close");
  travel = "back";
  instant.value = true;
  index.value = 0;
  inner.value = 0;
}
function leave(to: "close" | "details" | "settings") {
  shown.value = false;
  director.close();
  setTimeout(() => (to === "details" ? emit("details", recap.periodKey.value) : to === "settings" ? emit("settings") : emit("close")), LEAVE_MS);
}
</script>

<style scoped>
/* 넘기는 장은 멈춰 있을 때도 따로 레이어로 유지한다. 넘김이 끝나 레이어가 해제되면 장 전체를 바탕 레이어에 다시 그리는데, 저사양 GPU에서는 그사이 몇 프레임이 빈 타일로 나가 화면이 깜빡인다 */
.turned {
  will-change: transform;
}
/* 장 뒤의 바탕은 들어오는 장의 바탕색이다. 큰 장은 첫 프레임이 늦게 그려져 넘김이 시작될 때 바탕이 잠깐 비친다 */
.stage {
  background: var(--field, var(--md-primary-container));
  color: var(--on-surface, var(--md-on-surface));
}
/* 장면 장은 바탕을 직접 칠한다. 스테이지까지 칠하면 소수점 위치의 가장자리 픽셀 때문에 그 색이 장 밖으로 실선처럼 샌다 */
.stage.bare {
  background: none;
}
.grey {
  filter: grayscale(1);
}
/* 다음 버튼: 띠 글자색을 옅게 깐 동그라미. 재촉할 때는 버튼을 그대로 두고 화살표만 넘기는 쪽(아래)으로 두 번 까딱거린다 */
.next-button {
  background: color-mix(in oklab, currentColor 16%, transparent);
}
/* 공유 버튼은 장면의 강조색으로 채운다(다음 버튼보다 앞선 조작). 장 안에 있어 장을 넘기면 장과 함께 들어오고 나간다.
   공개가 끝나며 나타날 때는 조금 아래에서 떠오르며 서서히, 장 안에서 사라질 때는 빨리 흐려진다.
   motion-press 의 transition 을 덮으므로 누름의 scale 도 여기 함께 둔다. 가로 가운데 맞춤이 translate 를 쓰므로 떠오름은 transform 으로 */
.share-button {
  background: var(--accent, var(--md-primary));
  color: var(--on-accent, var(--md-on-primary));
  transition:
    scale 390ms var(--ease-spring-fast),
    background-color 300ms var(--ease-effects),
    color 300ms var(--ease-effects),
    opacity 160ms var(--ease-effects);
}
/* 1위 공개처럼 바탕이 강조색인 박자에서는 강조색 버튼이 묻혀 바탕 위 글자색으로 채운다 */
.share-button.on-hero {
  background: var(--on-hero);
  color: var(--hero);
}
.share-button.share-pop-enter-active {
  transition:
    scale 390ms var(--ease-spring-fast),
    opacity 600ms var(--ease-effects),
    transform 700ms var(--ease-spring);
}
.share-pop-enter-from {
  opacity: 0;
  transform: translateY(16px);
}
.share-pop-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .share-pop-enter-from {
    transform: none;
  }
}
.next-button.nudge > * {
  animation: nudge 900ms cubic-bezier(0.3, 0, 0.2, 1);
}
@keyframes nudge {
  20%,
  60% {
    transform: translateY(4px);
  }
  40%,
  80% {
    transform: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .next-button.nudge > * {
    animation: none;
  }
}
/* 끌다 놓았는데 넘기지 않으면 장이 제자리로 돌아온다(넘치지 않는다. 넘치면 장 끝이 들려 바탕이 비친다) */
.settle {
  transition:
    transform 320ms cubic-bezier(0.2, 0, 0, 1),
    border-radius 320ms;
}
/* 넘기는 법: 알림과 같은 면(pane-menu)에 장의 색을 깐다 */
.guide-pill {
  background-color: var(--chip);
  color: var(--on-chip);
}
/* 소리 부르기: 곡 이름 칩 자리를 장의 강조색으로 채운다 */
.sound-chip {
  background: var(--accent);
  color: var(--on-accent);
}
.sound-chip-icon {
  background: color-mix(in oklab, var(--on-accent) 16%, transparent);
}
.chrome {
  color: var(--on-surface, var(--md-on-primary-container));
  transition: color 300ms;
}
.chrome .track {
  background: color-mix(in oklab, currentColor 18%, transparent);
  transition: height 150ms var(--ease-effects);
}
.chrome .fill {
  background: currentColor;
  transition: width 320ms cubic-bezier(0.22, 1, 0.36, 1);
}
.chrome .pill {
  background: var(--chip, color-mix(in oklab, currentColor 12%, transparent));
  color: var(--on-chip, currentColor);
}
.chrome.on-hero {
  color: var(--on-hero);
}
.chrome.on-hero .pill {
  background: color-mix(in oklab, var(--on-hero) 14%, var(--hero));
  color: var(--on-hero);
}
.art-none {
  background: var(--motif-2, color-mix(in oklab, currentColor 20%, transparent));
}
</style>

<style>
/* 소리 꺼짐 알림이 나타나고 사라지는 전환(이야기와 오른쪽 창이 같이 쓴다) */
.sound-note-enter-active,
.sound-note-leave-active {
  transition:
    opacity 150ms var(--ease-effects),
    scale 150ms var(--ease-effects);
}
.sound-note-enter-from,
.sound-note-leave-to {
  opacity: 0;
  scale: 0.9;
}
@media (prefers-reduced-motion: reduce) {
  .sound-note-enter-active,
  .sound-note-leave-active {
    transition: none;
  }
}
</style>
