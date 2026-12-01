<!-- 리캡(서버 리캡, 내 리캡) 화면 그 자체. 화면을 덮는 스테이지에서 표지와 카드를 한 페이지씩 보여 준다(페이지 목록은 utils/recap-story, 데이터는 composables/recap-data).
     배치는 화면 크기마다 다르다: 휴대폰(넓이 768 미만이나 높이 600 미만)은 스테이지가 화면 전체, 태블릿과 좁은 노트북은 가운데 9:16 스테이지와 오른쪽 아이콘 줄,
     넓은 화면(1280 이상)은 흐린 배경화면 위에 왼쪽 판(누구의 리캡, 페이지 목록), 가운데 스테이지, 오른쪽 판(지금 곡, 넘김, 멈춤, 소리, 공유).
     페이지마다 rules/recap-look이 바탕 장면과 색 짜임(어두움, 밝음, 강한 색)을 정하고, 색조는 그 페이지 이미지에서 뽑는다(composables/story-palette). 페이지마다 그 페이지 곡을 깐다(composables/story-audio).
     넘김은 위아래 밀기(손가락을 따라 페이지가 움직이고 놓으면 넘기거나 돌아온다), 좌우 밀기, 휠(한 몸짓에 한 페이지), 화살표 키, 진행 바와 페이지 목록 누르기.
     화면 아무 곳이나 누르거나 Space, 멈춤 버튼은 멈춤이다: 페이지가 넘어가지 않고(넘겨도 멈춘 채) 소리는 그대로 흐르고 바탕 움직임은 선다. 누르고 있는 동안, 창이 열린 동안은 박자까지 모두 선다.
     페이지 안에는 박자가 있다: 먼저 머리 문장만 가운데에 두고(beat 0, data-tease), 페이지 시계로 TEASE_MS가 지나거나 다음으로 넘기려 하면 문장이 제자리로 올라가며 나머지가 들어온다(beat 1).
     시작은 누른 자리에서, 1위 곡 공개는 맞히기의 답 칸에서 원이 퍼지며 열린다. 열릴 때 스테이지가 커지며 들어오고 닫힐 때 줄며 나간다.
     열려 있는 동안 대시보드 알림은 미뤘다가 닫으면 띄운다. 색을 옮기는 동안 CSS 넘김을 끄는 전역 규칙에서 빠진다(data-shift-keep) -->
<template>
  <!-- 휴대폰은 화면 전체를 덮는 판(body로 옮긴다), 태블릿과 넓은 화면은 대시보드의 바탕화면 안에 창처럼 놓인다 -->
  <Teleport to="body" :disabled="layout !== 'phone'">
    <div ref="root" class="outline-none transition-opacity effects" :class="[layout === 'phone' ? 'fixed inset-0 z-180 bg-surface' : 'relative h-full flex items-stretch justify-center gap-(--gap-out) p-(--gap-out) pb-[calc(var(--gap-out)+var(--player))]', shown ? 'opacity-100' : 'opacity-0']" data-shift-keep :role="layout === 'phone' ? 'dialog' : 'region'" :aria-modal="layout === 'phone' || undefined" :aria-label="title" tabindex="-1" @keydown="onKey" @wheel="onWheel">
      <!-- 태블릿, 넓은 화면의 닫기: 대시보드 위 막대 왼쪽의 돌아가기(서버 리캡은 그 서버로, 내 리캡은 서버 목록으로). 휴대폰은 스테이지가 위 막대를 덮어 스테이지 안 닫기를 쓴다 -->
      <Teleport v-if="layout !== 'phone'" to="#topbar-start" defer>
        <button type="button" :class="TOPBAR_TEXT_BTN" :aria-label="backLabel" @click="leave('close')">
          <Icon name="arrow_back" /><span class="hidden md:inline text-sm font-semibold truncate">{{ backLabel }}</span>
        </button>
      </Teleport>
      <StoryRail v-if="layout === 'wide'" :icon="coverIcon" :title="title" :period="periodLong" :names="pageNames" :index="index" :clock="clock" :still="!page.ms" :label="S.progress" @go="jump">
        <template v-if="index > 0" #action>
          <button type="button" :class="iconButton(40)" :aria-pressed="switching === 'rail'" :aria-label="S.cover.pickPeriod" v-tooltip="S.cover.pickPeriod" @click.stop="switching = switching === 'rail' ? null : 'rail'"><Icon :name="switching === 'rail' ? 'close' : 'calendar_month'" /></button>
        </template>
        <template v-if="index === 0 || switching === 'rail'" #default>
          <RecapPeriodPicker class="flex-1" kinds periods guilds :kind="recap.kind.value" :period-key="recap.periodKey.value" :choices="recap.choices.value" :guild-filter="recap.guildFilter.value" :guild-options="recap.guildOptions.value" @kind="recap.pickKind($event)" @period="switchTo('period', $event)" @guild="switchTo('guild', $event)" />
        </template>
      </StoryRail>

      <section
        ref="stageEl"
        class="relative overflow-hidden @container/stage select-none touch-none overscroll-none bg-primary-container text-on-primary-container transition-transform spring"
        :class="[layout === 'phone' ? 'h-full w-full landscape:w-[min(100vw,max(30rem,56.25dvh))] mx-auto' : 'h-full max-w-full shrink-0 aspect-9/16 rounded-2xl [clip-path:inset(0_round_var(--radius-2xl))]', shown ? 'scale-100' : 'scale-95']"
        :data-paused="paused || frozen || undefined"
        :data-dir="dir"
        :data-dragging="dragging || undefined"
        :style="{ ...tintVars, '--drag': `${drag}px`, '--drag-from': `${dragFrom}px` }"
        @pointerdown="down"
        @pointermove="move"
        @pointerup="up"
        @pointercancel="cancel"
        @click.capture="swallowClick"
      >
        <!-- 끌어 넘기는 동안 다음(이전) 페이지 자리에 그 페이지 색을 미리 보여 준다 -->
        <div v-if="dragging && peek" class="absolute inset-0 bg-primary-container" :style="{ ...peek.vars, transform: `translateY(calc(${drag < 0 ? '100%' : '-100%'} + ${drag}px))` }" aria-hidden="true"></div>

        <Transition name="story-page">
          <div :key="`${pageKey}-${index}`" ref="pageBox" class="story-page absolute inset-0 bg-primary-container text-on-primary-container" :data-in="revealed || undefined" :data-tease-in="entered || undefined" :data-beat="beat" :style="{ '--story-ms': `${page.ms ?? 12000}ms`, '--ox': `${origin.x}px`, '--oy': `${origin.y}px`, ...tintVars }">
            <RecapStoryBackdrop v-if="page.kind !== 'cover' && look" :scene="look.scene" :variant="look.variant" :label="short" :quiet="DENSE.has(page.kind) || inQuiz" />

            <RecapStoryCover
              :style="fitStyle"
              v-if="page.kind === 'cover'"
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
              :entered="entered"
              :kind="recap.kind.value"
              :period-key="recap.periodKey.value"
              :choices="recap.choices.value"
              :guild-filter="recap.guildFilter.value"
              :guild-options="recap.guildOptions.value"
              :wide="layout === 'wide'"
              @start="start"
              @retry="recap.load()"
              @kind="recap.pickKind($event)"
              @period="recap.periodKey.value = $event"
              @guild="recap.guildFilter.value = $event"
              @picking="picking = $event"
            />
            <!-- 요약 페이지는 카드를 페이지 가득 놓으므로 다른 페이지의 여백 틀 밖에 둔다 -->
            <RecapStorySummary
              v-else-if="page.kind === 'summary' && recap.data.value"
              :recap="recap.data.value.recap"
              :scope="scope"
              :name="scope === 'guild' ? name : null"
              :period="short"
              :recap-period="period"
              :ongoing="Boolean(recap.data.value.ongoing)"
              v-model:card-style="cardStyle"
              :scheme="cardScheme"
              :brand="shell.botName"
              :brand-art="shell.botAvatar"
              :last="page.last"
              :can-edit="Boolean(recap.data.value.canExclude)"
              :card-url="cardUrl"
              :file-name="fileName"
              :wide="layout === 'wide'"
              :active="revealed"
              @details="leave('details')"
              @replay="replay"
              @edit="editing = true"
            />
            <!-- 위 여백은 위쪽 조작 영역(진행 바와 버튼, 72px)에 바닥 여백을 더한 값이라 내용이 조작 영역 아래와 바닥 사이 가운데에 온다(넘기는 법 안내는 겹쳐 뜬다) -->
            <div v-else class="relative px-6 @sm/stage:px-8 pt-28 pb-10 [@media(max-height:44rem)]:pt-24 [@media(max-height:44rem)]:pb-6 flex flex-col justify-center-safe" :style="bodyFitStyle" data-story-body>
              <RecapStoryTotal v-if="page.kind === 'total'" :card="page.card" :active="revealed" :scope="scope" :period="short" :name="name" :before-name="before" :first-art="art" />
              <!-- 1위 곡: 맞히기(남은 시간 막대)로 시작해 고르거나 시간이 다 되면 그 자리에서 공개 -->
              <RecapStoryQuiz v-else-if="page.kind === 'top' && inQuiz && page.quiz" :options="page.quiz.options" :answer="page.quiz.answer" :question="scope === 'guild' ? S.quiz.guild(short, name) : S.quiz.me(short)" :left="quizLeft" @next="revealTop" />
              <RecapStoryReveal v-else-if="page.kind === 'top'" :card="page.card" :period="short" :from="handoff" />
              <RecapStoryList v-else-if="page.kind === 'ranks' || page.kind === 'collection'" :page="page" :period="short" :before="before" :active="revealed" />
              <RecapStoryArtist v-else-if="page.kind === 'artist'" :card="page.card" :others="page.others" :ranks="page.ranks" :period="short" :active="revealed" />
              <RecapStoryLayers v-else-if="page.kind === 'bars'" :card="page.card" :also="page.also" />
              <RecapStoryMonths v-else-if="page.kind === 'months'" :card="page.card" />
              <RecapStoryBadge v-else-if="page.kind === 'personality'" :card="page.card" :scope="scope" :name="name" />
              <RecapStoryClock v-else-if="page.kind === 'day'" :card="page.card" />
              <RecapStoryMedals v-else-if="page.kind === 'milestones'" :card="page.card" :period="short" :time-zone="recap.data.value?.timeZone ?? 'UTC'" />
              <RecapStoryRoom v-else-if="page.kind === 'together'" :card="page.card" :period="short" :active="revealed" />
              <RecapStoryAwards v-else-if="page.kind === 'awards'" :card="page.card" :period-kind="period.kind" />
              <RecapStoryEnd v-else-if="page.kind === 'end'" :period="short" :can-edit="Boolean(recap.data.value?.canExclude)" @close="leave('close')" @details="leave('details')" @replay="replay" @edit="editing = true" />
            </div>
          </div>
        </Transition>

        <!-- 이야기 중에 기간(내 리캡은 서버까지)을 바꾸는 판. 고르면 그 기간의 표지로 간다 -->
        <RecapPickSheet v-if="index > 0" :open="switching === 'sheet' ? 'all' : null" :kind="recap.kind.value" :period-key="recap.periodKey.value" :choices="recap.choices.value" :guild-filter="recap.guildFilter.value" :guild-options="recap.guildOptions.value" @close="switching = null" @kind="recap.pickKind($event)" @period="switchTo('period', $event)" @guild="switchTo('guild', $event)" />

        <!-- 위: 페이지마다 한 칸인 진행 바(누르면 그 페이지로), 휴대폰은 그 아래에 누구의 리캡과 조작(누구의 리캡과 기간 글은 기간 바꾸기 버튼) -->
        <header v-if="index > 0" class="absolute top-0 inset-x-0 px-3 pt-2" data-story-controls>
          <StoryProgress :names="pageNames" :index="index" :clock="clock" :label="S.progress" :still="!page.ms" @go="jump" />
          <div class="flex items-center gap-1 min-h-10">
            <p class="flex-1 min-w-0 flex items-center gap-2 text-xs font-medium">
              <span v-if="paused" class="shrink-0 h-6 px-2 rounded-full bg-on-primary-container text-primary-container flex items-center gap-1"><Icon name="pause" :size="14" />{{ S.paused }}</span>
              <button v-if="layout === 'phone'" type="button" class="tap state-layer min-w-0 h-8 -ml-2 pl-2 pr-1 rounded-lg flex items-center gap-1 cursor-pointer" :aria-label="S.cover.pickPeriod" v-tooltip="S.cover.pickPeriod" @click.stop="switching = 'sheet'">
                <span class="truncate">{{ title }} {{ periodLong }}</span
                ><Icon name="expand_more" :size="18" class="shrink-0" />
              </button>
            </p>
            <button v-if="layout === 'compact'" type="button" :class="iconButton(40, 'plain')" :aria-label="S.cover.pickPeriod" v-tooltip="S.cover.pickPeriod" @click.stop="switching = 'sheet'"><Icon name="calendar_month" /></button>
            <template v-if="layout === 'phone'">
              <button type="button" :class="iconButton(40, 'plain')" :aria-pressed="paused" :aria-label="paused ? S.resume : S.pause" v-tooltip="paused ? S.resume : S.pause" @click.stop="togglePause"><Icon :name="paused ? 'play_arrow' : 'pause'" /></button>
              <button type="button" :class="iconButton(40, 'plain')" :aria-pressed="audio.muted.value" :aria-label="audio.muted.value ? S.soundOn : S.soundOff" v-tooltip="audio.muted.value ? S.soundOn : S.soundOff" @click.stop="toggleSound"><Icon :name="audio.muted.value ? 'volume_off' : 'volume_up'" /></button>
              <button v-if="recap.opened.value" type="button" :class="iconButton(40, 'plain')" :aria-label="S.share" v-tooltip="S.share" @click.stop="sharing = true"><Icon name="ios_share" /></button>
              <button type="button" :class="iconButton(40, 'plain')" :aria-label="S.close" v-tooltip="S.close" @click.stop="leave('close')"><Icon name="close" /></button>
            </template>
          </div>
        </header>
        <button v-else-if="layout === 'phone'" type="button" class="absolute top-2 right-2 bg-primary-container text-on-primary-container" :class="iconButton(40, 'plain')" :aria-label="S.close" v-tooltip="S.close" @click.stop="leave('close')"><Icon name="close" /></button>

        <Transition enter-from-class="opacity-0" leave-to-class="opacity-0" enter-active-class="transition-opacity effects" leave-active-class="transition-opacity effects">
          <StoryHint v-if="hinting && index === 1" :touch="coarse" :compact="(stageHeight || viewport.h) < SHORT_PX" />
        </Transition>

        <!-- 눌러서 멈추거나 다시 틀 때 잠깐 뜨는 표시 -->
        <Transition enter-from-class="opacity-0 scale-75" leave-to-class="opacity-0 scale-110" enter-active-class="transition-[opacity,transform] spring-fast" leave-active-class="transition-[opacity,transform] effects">
          <span v-if="flash" :key="flash" class="absolute inset-0 m-auto size-20 rounded-[50%] bg-on-primary-container/20 flex items-center justify-center pointer-events-none" aria-hidden="true"><Icon :name="flash === 'pause' ? 'pause' : 'play_arrow'" :size="40" /></span>
        </Transition>
        <p class="sr-only" aria-live="polite">{{ index > 0 ? S.page(index, pages.length - 1) : "" }}</p>
      </section>

      <StoryDock v-if="layout === 'wide' && index > 0" wide :song="song" :can-prev="index > 1" :can-next="index < pages.length - 1" :paused="paused" :muted="audio.muted.value" :can-share="recap.opened.value" @prev="go(-1)" @next="next" @pause="togglePause" @sound="toggleSound" @share="sharing = true" />
      <!-- 표지는 소리가 나지 않아 둘 조작이 없다. 오른쪽은 비워 스테이지를 가운데에 둔다 -->
      <div v-if="layout === 'wide' && index === 0" class="flex-1 min-w-64 max-w-96" aria-hidden="true"></div>
      <StoryDock v-else-if="layout === 'compact' && index > 0" :wide="false" :song="song" :can-prev="index > 1" :can-next="index < pages.length - 1" :paused="paused" :muted="audio.muted.value" :can-share="recap.opened.value" @prev="go(-1)" @next="next" @pause="togglePause" @sound="toggleSound" @share="sharing = true" />

      <RecapExcludeDialog :open="editing" :chapters="recap.chapters.value" :excluded="recap.data.value?.excluded ?? []" :save="recap.change" @close="editing = false" />
      <RecapShareSheet v-model:card-style="cardStyle" :open="sharing" :card-url="cardUrl" :file-name="fileName" @close="sharing = false" />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import Icon from "./BaseIcon.vue";
import RecapExcludeDialog from "./RecapExcludeDialog.vue";
import RecapShareSheet from "./RecapShareSheet.vue";
import RecapStoryArtist from "./RecapStoryArtist.vue";
import RecapStoryBackdrop from "./RecapStoryBackdrop.vue";
import RecapStoryCover from "./RecapStoryCover.vue";
import RecapStoryAwards from "./RecapStoryAwards.vue";
import RecapStoryBadge from "./RecapStoryBadge.vue";
import RecapStoryClock from "./RecapStoryClock.vue";
import RecapStoryEnd from "./RecapStoryEnd.vue";
import RecapStoryLayers from "./RecapStoryLayers.vue";
import RecapStoryMedals from "./RecapStoryMedals.vue";
import RecapStoryMonths from "./RecapStoryMonths.vue";
import RecapStoryRoom from "./RecapStoryRoom.vue";
import RecapStoryList from "./RecapStoryList.vue";
import RecapStoryQuiz from "./RecapStoryQuiz.vue";
import RecapStoryReveal from "./RecapStoryReveal.vue";
import RecapStorySummary from "./RecapStorySummary.vue";
import RecapStoryTotal from "./RecapStoryTotal.vue";
import StoryDock from "./StoryDock.vue";
import RecapPeriodPicker from "./RecapPeriodPicker.vue";
import RecapPickSheet from "./RecapPickSheet.vue";
import StoryHint from "./StoryHint.vue";
import StoryProgress from "./StoryProgress.vue";
import StoryRail from "./StoryRail.vue";
import { iconButton } from "../utils/icon-button.ts";
import { TOPBAR_TEXT_BTN } from "../utils/topbar.ts";
import { QUIZ_MS, carried, pageNameKey, storyPages } from "../utils/recap-story.ts";
import { readStored, writeStored } from "../utils/storage.ts";
import { useCloseLayer } from "../composables/close-layer.ts";
import { periodName, shortName, useRecapData } from "../composables/recap-data.ts";
import { useStoryAudio } from "../composables/story-audio.ts";
import { useStoryClock } from "../composables/story-clock.ts";
import { useStoryPalette } from "../composables/story-palette.ts";
import { markRecapSeen } from "../composables/recap-announce.ts";
import { holdToasts } from "../composables/toasts.ts";
import { useGuildsStore } from "../stores/guilds.ts";
import { useNowPlayingStore } from "../stores/now-playing.ts";
import { useUserStore } from "../stores/user.ts";
import { useResizeObserver } from "@vueuse/core";
import { brandSeed } from "../theme/theme.ts";
import { shell } from "../shell/shell-state.ts";
import { lookKey, pageLooks, storyScheme, type CardStyle } from "../../../src/rules/recap-look.ts";
import type { RecapEntry } from "../../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;

/** scope: 서버 리캡이나 내 리캡, guildId: 서버 리캡의 서버, guildName: 서버 이름, initialPeriod: 처음 열 기간의 키 */
const props = defineProps<{ scope: "guild" | "me"; guildId: string | null; guildName: string | null; initialPeriod?: string | null }>();
/** close: 닫기, details: 같은 기간의 통계로 */
const emit = defineEmits<{ close: []; details: [] }>();

const recap = useRecapData(props.scope, props.guildId, props.initialPeriod ?? null);
// 열린 리캡을 불러오면 그 기간은 본 것으로 적는다(새 리캡 알림의 점과 알림이 사라진다). 기간은 고른 값이 아니라 불러온 응답의 기간을 쓴다(바꾸는 사이에 앞 기간의 응답으로 적지 않게)
watch(
  () => recap.data.value,
  (reply) => reply?.recap.opened && markRecapSeen(props.scope, props.guildId, reply.period),
);
const guilds = useGuildsStore();
const user = useUserStore();
const np = useNowPlayingStore();
// 봇과 같은 음성 채널에서 곡이 흐르는 중이면 소리를 끈 채로 시작한다(저장한 선택이 없을 때)
const audio = useStoryAudio(Boolean(np.guildId && np.running));

/** 박자(머리 문장만 보이는 뜸 뒤에 공개)가 있는 페이지 */
const BEATS = new Set(["total", "ranks", "artist", "collection", "bars", "months", "personality", "day", "milestones", "together", "awards", "summary"]);
/** 글이 스테이지 아래까지 차는 페이지(바탕 장식을 옅고 낮게) */
const DENSE = new Set(["ranks", "collection", "artist", "bars", "months", "awards", "summary", "end"]);
/** 뜸에 머무는 시간(ms, 페이지 시계로). 머리 문장의 낱말이 다 올라오고 한 번 읽을 만큼 */
const TEASE_MS = 1200;
const FALLBACK: RecapPeriod = { kind: "month", y: 2000, m: 1 };
const period = computed(() => recap.period.value ?? FALLBACK);
const periodLong = computed(() => periodName(period.value));
const short = computed(() => shortName(period.value));
const name = computed(() => props.guildName ?? "");
// 돌아갈 곳의 이름(닫으면 호출하는 쪽이 그곳으로 보낸다): 서버 리캡은 그 서버, 내 리캡은 서버 목록
const backLabel = computed(() => (props.scope === "guild" ? props.guildName || text.listeningRecap.head.back : text.shell.serverList));
const title = computed(() => (props.scope === "me" ? S.cover.me : S.cover.guild(name.value)));
const before = computed(() => recap.beforeName.value);
const state = computed<"opened" | "closed" | "off">(() => (!recap.data.value?.recording ? "off" : recap.opened.value ? "opened" : "closed"));
const cardUrl = computed(() => recap.cardUrl.value);
const fileName = computed(() => `recap-${recap.periodKey.value}.jpg`);

// 화면 크기에 따른 배치. 높이가 낮으면(눕힌 휴대폰) 판을 두지 않는다
type Layout = "phone" | "compact" | "wide";
const viewport = ref({ w: window.innerWidth, h: window.innerHeight });
const onResize = () => (viewport.value = { w: window.innerWidth, h: window.innerHeight });
// 넓은 화면인지는 창이 아니라 바탕화면 안 자리로 판단한다(세로 막대를 펼치면 좁아진다). 9:16 스테이지 양옆에 SIDE_PX 폭의 창 둘과 틈이 들어가면 넓은 화면
const SIDE_PX = 256;
const SIDE_GAPS_PX = 32;
const box = ref({ w: 0, h: 0 });
const layout = computed<Layout>(() => (viewport.value.w < 768 || viewport.value.h < 600 ? "phone" : box.value.w >= (box.value.h * 9) / 16 + 2 * SIDE_PX + SIDE_GAPS_PX ? "wide" : "compact"));
const coarse = matchMedia("(pointer: coarse)").matches;
// 바탕화면 안에 놓일 때(태블릿, 넓은 화면)는 바탕화면 높이에 딱 맞추고 스크롤바 자리를 비우지 않는다
watch(layout, (at) => (shell.fitsDesk = at !== "phone"), { immediate: true });
// 스테이지가 낮으면(눕힌 휴대폰, 노트북 바탕화면 안) 페이지 안을 FIT_PX 높이로 짠 뒤 스테이지 높이에 맞게 줄여 표시한다(페이지마다 짜임은 그대로, 넘치지 않게).
// 줄인 만큼 상자를 크게 짜서 스테이지를 채운다. 거의 같은 높이(FIT_SLACK 안)면 줄이지 않는다. SHORT_PX는 넘기는 법 안내를 구석 알약으로 줄이는 높이
const SHORT_PX = 640;
const FIT_PX = 760;
const FIT_SLACK = 0.96;
/** 스테이지 위쪽 조작(진행 바와 버튼)의 높이와 줄여 그린 페이지의 바닥 여백(px) */
const CONTROLS_PX = 72;
const FIT_BOTTOM_PX = 24;
const stageEl = ref<HTMLElement | null>(null);
const stageHeight = ref(0);
useResizeObserver(stageEl, ([entry]) => (stageHeight.value = entry?.contentRect.height ?? 0));
const fitStyle = computed(() => {
  const k = Math.min(1, (stageHeight.value || viewport.value.h) / FIT_PX);
  if (k >= FIT_SLACK) return { height: "100%" };
  return { position: "absolute" as const, top: "0", left: "0", width: `${100 / k}%`, height: `${100 / k}%`, transform: `scale(${k})`, transformOrigin: "0 0" };
});
// 페이지 본문: 줄여 그릴 때 위쪽 조작 영역은 줄이지 않으므로 위 여백은 조작 높이를 축소 비율로 나눈 값에 바닥 여백을 더한다(내용이 조작 영역 아래와 바닥 사이 가운데에 오게)
const bodyFitStyle = computed(() => {
  const k = Math.min(1, (stageHeight.value || viewport.value.h) / FIT_PX);
  return k >= FIT_SLACK ? fitStyle.value : { ...fitStyle.value, paddingTop: `${CONTROLS_PX / k + FIT_BOTTOM_PX}px`, paddingBottom: `${FIT_BOTTOM_PX}px` };
});

// 표지의 작은 아이콘: 디스코드 이미지는 목록용 64px이라 큰 것으로 바꿔 받는다
const hiRes = (url: string | null | undefined) => (url ? url.replace(/([?&])size=\d+/, "$1size=256") : null);
const coverIcon = computed(() => hiRes(props.scope === "me" ? user.avatarUrl : guilds.guilds.find((g) => g.id === props.guildId)?.icon));

// 보기 차례는 기간마다 같게(다시 열어도 답의 자리가 같다)
const seed = computed(() => {
  const p = period.value;
  return p.y * 100 + (p.kind === "month" ? p.m : p.kind === "quarter" ? p.q : 0);
});
const playable = computed(() => new Set(Object.keys(recap.data.value?.clips ?? {})));
const pages = computed(() => (recap.opened.value ? storyPages(recap.chapters.value, null, seed.value, playable.value) : storyPages([], null)).filter((p, i, all) => recap.opened.value || i < all.length - 1));
const pageNames = computed(() => pages.value.slice(1).map((p) => S.pages[pageNameKey(p)] ?? ""));
const arts = computed(() =>
  carried(
    pages.value.map((p) => p.art),
    null as string | null,
  ),
);
const clips = computed(() =>
  carried(
    pages.value.map((p) => p.clip),
    null as string | null,
  ),
);
// 페이지마다 바탕 장면과 색 짜임. 리캡 주인과 기간(내 리캡은 고른 서버까지)이 같으면 늘 같다
const lookKeyNow = computed(() => lookKey(props.scope, props.scope === "guild" ? (props.guildId ?? "") : `${user.data?.id ?? ""}:${recap.guildFilter.value ?? ""}`, recap.periodKey.value));
const looks = computed(() =>
  pageLooks(
    lookKeyNow.value,
    pages.value.slice(1).map((p) => p.kind),
  ),
);
// 기간이나 서버를 고르면 표지부터. 리캡에서 제외할 항목을 바꿔 다시 불러왔을 때는 지금 페이지에 머문다(페이지가 줄었으면 마지막 페이지로)
const pageKey = ref(0);
watch([recap.periodKey, recap.guildFilter], () => {
  pageKey.value++;
  index.value = 0;
  switching.value = null;
});
watch(pages, (list) => {
  if (index.value > list.length - 1) index.value = list.length - 1;
});
// 표지의 앨범아트 벽(1위 곡은 빼고 많이 들은 곡, 가수, 방송의 이미지)
const wall = computed(() => {
  const cards = recap.chapters.value.flatMap((c) => c.cards);
  const top = cards.find((c) => c.kind === "topSong");
  const topArt = top && "entry" in top ? top.entry.thumbnail : null;
  const seenArt = new Set<string>();
  const out: string[] = [];
  for (const card of cards) {
    if (!("entries" in card) || !Array.isArray(card.entries)) continue;
    for (const e of card.entries as RecapEntry[]) {
      if (e.thumbnail && e.thumbnail !== topArt && !seenArt.has(e.thumbnail)) {
        seenArt.add(e.thumbnail);
        out.push(e.thumbnail);
      }
    }
  }
  return out.slice(0, 18);
});
const index = ref(0);
/** 1위 곡 페이지가 공개로 바뀌었다(맞히기가 끝났다) */
const topOpen = ref(false);
/** 넘기는 방향: 1 다음, -1 이전, 0 원이 퍼지며 열림 */
const dir = ref<1 | -1 | 0>(1);
const page = computed(() => pages.value[index.value] ?? pages.value[0]!);
const look = computed(() => (index.value > 0 ? (looks.value[index.value - 1] ?? null) : null));
const art = computed(() => arts.value[index.value] ?? null);
// 페이지 색을 뽑을 이미지: 자기 이미지가 없는 페이지(앞 페이지를 잇는 페이지 포함)는 표지 벽(1위 곡은 빠져 있다)의 이미지를 페이지마다 돌려 가며 빌려 쓴다
// 1위 곡 페이지는 맞히기 동안 그 곡의 앨범아트를 쓰지 않는다(색으로 답이 드러나지 않게)
const hidesArt = (at: number) => {
  const p = pages.value[at];
  return p?.kind === "top" && p.quiz !== null && !(at === index.value && topOpen.value);
};
const tintOf = (at: number) => (typeof pages.value[at]?.art === "string" && !hidesArt(at) ? arts.value[at] : null) ?? wall.value[at % Math.max(1, wall.value.length)] ?? null;
const tint = computed(() => tintOf(index.value));
const palette = useStoryPalette(() => brandSeed.value);
const polarityOf = (at: number) => (at > 0 ? (looks.value[at - 1]?.polarity ?? "surface") : "surface");
// 리캡마다 하나인 색 체계 변형
const scheme = computed(() => storyScheme(lookKeyNow.value));
// 카드의 색 체계 변형은 봇이 카드 이미지를 그릴 때와 같은 열쇠로(내 리캡은 서버 거르기 없이 사람 id) 정해 화면 카드와 공유 이미지가 같은 색이 된다
const cardScheme = computed(() => storyScheme(lookKey(props.scope, props.scope === "guild" ? (props.guildId ?? "") : (user.data?.id ?? ""), recap.periodKey.value)));
/** 끝 페이지 카드와 공유 창이 같이 쓰는 바탕 */
const cardStyle = ref<CardStyle>("art");
const tintVars = computed(() => palette.varsOf(tint.value, polarityOf(index.value), scheme.value));
// 다음, 이전 페이지 색은 미리 뽑아 둔다(끄는 동안 미리 보여 주고, 넘길 때 바로 칠한다)
watch(
  index,
  (at) => {
    palette.want(tintOf(at + 1));
    palette.want(tintOf(at - 1));
  },
  { immediate: true },
);

// 지금 나오는 곡(넓은 화면의 판). 서버가 소리 구간과 함께 알려 준 바로 그 곡이고, 맞히기 페이지는 이름을 가린다
const song = computed(() => {
  const key = clips.value[index.value];
  const clip = key ? recap.data.value?.clips[key] : undefined;
  if (!clip || index.value === 0) return null;
  return { title: text.bot.labels.songTitle(clip.title), artist: clip.artist, art: clip.thumbnail, hidden: muffledNow.value };
});

// 페이지 안 요소는 페이지가 붙은 다음 프레임에 들어오기 시작한다(처음 상태가 한 번 그려져야 CSS 넘김이 돈다)
const entered = ref(false);
// 다음으로 넘기려 해서 공개를 앞당긴 페이지
const skipped = ref(false);
watch(
  [index, pageKey],
  () => {
    entered.value = false;
    skipped.value = false;
    requestAnimationFrame(() => requestAnimationFrame(() => (entered.value = true)));
    // 누른 버튼(시작하기, 맞히기 보기)이 나가는 페이지와 함께 사라지면 포커스가 문서로 떨어져 키가 먹지 않는다.
    // 포커스가 문서나 나가는 페이지에 있을 때만 이야기로 옮긴다(다른 곳에 둔 포커스는 뺏지 않는다)
    void nextTick(() => {
      const at = document.activeElement;
      if (!at || at === document.body || at.closest(".story-page-leave-active")) root.value?.focus({ preventScroll: true });
    });
  },
  { immediate: true },
);

// 멈춤(넘기지 않기, 페이지를 넘겨도 남는다), 누르고 있음, 창(제외할 항목, 공유, 고르기 판), 눌러서 멈출 때 잠깐 뜨는 표시
const paused = ref(false);
const holding = ref(false);
const editing = ref(false);
const sharing = ref(false);
const picking = ref(false);
// 이야기 중에 기간을 고르는 곳(휴대폰, 좁은 화면의 판, 넓은 화면의 왼쪽 창). 고르면 새 기간의 표지로 가며 닫힌다
const switching = ref<"sheet" | "rail" | null>(null);
// 넓은 화면의 왼쪽 창에서 고르는 중이면 Esc, 기기의 뒤로가 그것부터 닫는다
useCloseLayer(
  computed(() => switching.value === "rail"),
  () => (switching.value = null),
);
function switchTo(what: "period" | "guild", value: string | null) {
  if (what === "period" && value) recap.periodKey.value = value;
  else if (what === "guild") recap.guildFilter.value = value;
  switching.value = null;
}
const flash = ref<"pause" | "play" | null>(null);
let flashTimer: ReturnType<typeof setTimeout> | undefined;
function togglePause() {
  paused.value = !paused.value;
  flash.value = paused.value ? "pause" : "play";
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => (flash.value = null), 600);
}
// 모두 멈춤(박자까지): 누르고 있음, 창이 열림
const frozen = computed(() => holding.value || editing.value || sharing.value || picking.value || switching.value !== null);
const duration = computed(() => page.value.ms);
const clock = useStoryClock(duration, frozen, paused, index, next);
const { elapsed } = clock;

// 1위 곡 페이지: 맞히기(QUIZ_MS, 페이지 길이의 앞부분)에서 공개로. 고르거나, 다음으로 넘기려 하거나, 맞히기 시간이 다 되면 그 자리에서 공개한다.
// 뒤쪽에서 돌아온 1위 곡 페이지는 처음부터 공개다(페이지 시계는 페이지가 바뀔 때마다 0부터 다시 재고, 그 watch가 아래 watch보다 먼저 돈다)
const quizShare = computed(() => (page.value.kind === "top" && page.value.quiz && page.value.ms ? QUIZ_MS / page.value.ms : 0));
const inQuiz = computed(() => page.value.kind === "top" && page.value.quiz !== null && !topOpen.value);
const quizLeft = computed(() => (quizShare.value ? Math.max(0, 1 - clock.progress.value / quizShare.value) : 0));
const muffledNow = computed(() => Boolean(page.value.muffled) && !topOpen.value);
watch(index, (at, before) => {
  topOpen.value = at < (before ?? 0);
  if (topOpen.value && quizShare.value) clock.progress.value = quizShare.value;
});
watch(quizLeft, (left) => {
  if (inQuiz.value && left <= 0) revealTop();
});
function revealTop() {
  if (!inQuiz.value) return;
  handoff.value = pageBox.value?.querySelector("[data-answer-art]")?.getBoundingClientRect() ?? null;
  topOpen.value = true;
  clock.progress.value = Math.max(clock.progress.value, quizShare.value);
  audio.unmuffle();
  // 공개 요소가 들어오는 움직임을 다시 한 번 돌린다(페이지에 처음 들어올 때처럼)
  revealed.value = false;
  void nextTick(() => requestAnimationFrame(() => requestAnimationFrame(() => (revealed.value = true))));
}

// 박자: 뜸(0)은 페이지 시계로 TEASE_MS 동안. 공개(revealed)는 박자 1이 그려진 다음 프레임부터(나머지 요소가 처음 상태로 한 번 그려져야 들어온다)
const beat = computed(() => (!BEATS.has(page.value.kind) || skipped.value || elapsed.value >= TEASE_MS ? 1 : 0));
const revealed = ref(false);
const pageBox = ref<HTMLElement | null>(null);
watch(
  [beat, entered],
  ([b, e], old) => {
    if (!e || b === 0) {
      revealed.value = false;
      return;
    }
    if (old?.[0] === 0 && old[1]) liftTease();
    requestAnimationFrame(() => requestAnimationFrame(() => (revealed.value = true)));
  },
  { flush: "pre" },
);
// 뜸에 보이던 것(머리 문장, 가수 거품 등 data-tease)이 가운데에서 제자리(나머지 요소가 들어선 자리)로 이동한다.
// 박자 1이 그려지기 전의 자리와 그린 뒤의 자리를 재고 그 차이만큼 되돌렸다 푼다
function liftTease() {
  const list = [...(pageBox.value?.querySelectorAll<HTMLElement>("[data-tease]") ?? [])];
  if (!list.length || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const from = list.map((el) => el.getBoundingClientRect());
  void nextTick(() => {
    const easing = getComputedStyle(document.documentElement).getPropertyValue("--ease-spring").trim() || "ease-out";
    list.forEach((el, i) => {
      const to = el.getBoundingClientRect();
      const was = from[i] as DOMRect;
      // 낮은 스테이지에서 줄여 그린 페이지 안이면 화면 px를 페이지 안의 px로 바꾼다
      const k = to.width / (el.offsetWidth || to.width) || 1;
      try {
        el.animate([{ transform: `translate(${(was.left - to.left) / k}px, ${(was.top - to.top) / k}px)` }, { transform: "none" }], { duration: 650, easing });
      } catch {
        // linear() 이징을 지원하지 않는 브라우저는 움직임 없이 제자리
      }
    });
  });
}

// 다음: 뜸 중이면 먼저 공개, 맞히기 중이면 그 자리에서 1위 곡 공개
function next() {
  if (index.value === 0) start();
  else if (beat.value === 0) skipped.value = true;
  else if (inQuiz.value) revealTop();
  else go(1);
}

function toggleSound() {
  audio.unlock();
  audio.setMuted(!audio.muted.value);
}

// 원이 퍼지며 열리는 페이지(시작 뒤 첫 페이지, 다시 보기)와 그 가운데(스테이지 안 px). handoff는 1위 곡 페이지에서 맞히기가 공개로 바뀔 때 답 칸의 앨범아트 자리
const wipe = ref(false);
const origin = ref({ x: 0, y: 0 });
const handoff = ref<DOMRect | null>(null);
let lastPress: { x: number; y: number } | null = null;
function stageBox() {
  return root.value?.querySelector("section")?.getBoundingClientRect() ?? null;
}
function openFrom(point: { x: number; y: number } | null) {
  const box = stageBox();
  if (!box) return;
  const at = point ?? { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  origin.value = { x: at.x - box.left, y: at.y - box.top };
  wipe.value = true;
  dir.value = 0;
}

// 끌기: drag는 지금 끈 길이(px), dragFrom은 끌어서 넘긴 순간의 길이(넘김 움직임의 출발점)
const drag = ref(0);
const dragFrom = ref(0);
const dragging = ref(false);

// 넘김을 처음 한 번 하면 안내를 다시 띄우지 않는다
const HINT_KEY = "recap:story-hint";
const hinting = ref(readStored(HINT_KEY) !== "seen");
// from: 끌어서 넘기면 끈 자리(px). 나가는 페이지가 그 자리에서 떠나고 새 페이지가 그 바로 뒤에서 들어온다
function go(step: number, from = 0) {
  dragFrom.value = from;
  const target = Math.min(Math.max(1, index.value + step), pages.value.length - 1);
  if (index.value === 0 && step < 0) return;
  if (target === index.value) return;
  wipe.value = false;
  handoff.value = null;
  if (!wipe.value) dir.value = step > 0 ? 1 : -1;
  if (index.value >= 1 && hinting.value) {
    hinting.value = false;
    writeStored(HINT_KEY, "seen");
  }
  index.value = target;
}
// 진행 바나 페이지 목록에서 그 페이지로
function jump(at: number) {
  if (at === index.value || index.value === 0) return;
  go(at - index.value);
}
// 다시 보기: 가운데에서 원이 퍼지며 첫 페이지가 열린다
function replay() {
  go(1 - index.value);
  openFrom(null);
}
function start() {
  audio.unlock();
  if (state.value !== "opened") return;
  go(1);
  openFrom(lastPress);
}

// 소리: 페이지의 곡으로 바꾸고 다음 페이지 곡을 미리 받는다. 표지에서는 조용히
watch(
  index,
  (at) => {
    void audio.play(at === 0 ? null : recap.clipUrl(clips.value[at]), muffledNow.value);
    audio.prefetch(recap.clipUrl(clips.value[at + 1]));
  },
  { immediate: true },
);

// 손가락 동작. 누르고 있으면(움직이지 않고 200ms) 그동안 모두 멈춤, 짧게 누르면 멈춤과 다시 재생.
// 위아래로 끌면 페이지가 손가락을 따라 움직이고, 놓을 때 높이의 DRAG_SHARE를 넘었거나 빠르게 밀었으면 넘기고 아니면 돌아온다. 좌우로 40px 넘게 밀어도 넘긴다.
// 조작(버튼, 고르기) 위에서 짧게 누르면 그 조작이 동작하고, 밀면 넘김이다(맞히기 페이지는 보기 칸이 스테이지 대부분을 덮는다). 민 뒤에는 그 조작의 click을 막는다.
// 표지에서는 끌지 않고 위로 밀면 시작한다. 소리는 누름이 끝날 때 켠다(터치에서 사용자 동작으로 치는 것은 pointerup이다)
const HOLD_MS = 200;
const MOVE_PX = 10;
const SWIPE_PX = 40;
/** 넘기는 끌기 길이(스테이지 높이에 대한 몫)와 빠르기(px/ms) */
const DRAG_SHARE = 0.18;
const FLICK_SPEED = 0.5;
let press: { x: number; y: number; t: number; axis: "x" | "y" | null; control: boolean; lastY: number; lastT: number; speed: number } | null = null;
let swiped = false;
let holdTimer: ReturnType<typeof setTimeout> | undefined;
const onControl = (e: Event) => Boolean((e.target as HTMLElement).closest("button, a, input, [data-story-controls]"));
// 끄는 페이지의 이웃(다음이나 이전) 색
const peek = computed(() => {
  const at = index.value + (drag.value < 0 ? 1 : -1);
  if (at < 1 || at > pages.value.length - 1) return null;
  return { vars: palette.varsOf(tintOf(at), polarityOf(at), scheme.value) };
});
function down(e: PointerEvent) {
  lastPress = { x: e.clientX, y: e.clientY };
  // 밀기 뒤에 click이 오지 않았으면(손가락을 다른 곳에서 뗐다) 새로 누를 때 지운다
  swiped = false;
  const control = onControl(e);
  press = { x: e.clientX, y: e.clientY, t: e.timeStamp, axis: null, control, lastY: e.clientY, lastT: e.timeStamp, speed: 0 };
  if (!control && index.value > 0) holdTimer = setTimeout(() => (holding.value = true), HOLD_MS);
}
function move(e: PointerEvent) {
  if (!press) return;
  const dx = e.clientX - press.x;
  const dy = e.clientY - press.y;
  if (!press.axis && Math.hypot(dx, dy) > MOVE_PX) {
    press.axis = Math.abs(dy) >= Math.abs(dx) ? "y" : "x";
    clearTimeout(holdTimer);
    holding.value = false;
  }
  if (press.axis !== "y" || index.value === 0) return;
  const dt = e.timeStamp - press.lastT;
  if (dt > 0) press.speed = (e.clientY - press.lastY) / dt;
  press.lastY = e.clientY;
  press.lastT = e.timeStamp;
  // 더 갈 페이지가 없는 끝에서는 덜 따라온다
  const edge = (dy < 0 && index.value >= pages.value.length - 1) || (dy > 0 && index.value <= 1);
  dragging.value = true;
  drag.value = edge ? dy * 0.25 : dy;
}
function up(e: PointerEvent) {
  audio.unlock();
  clearTimeout(holdTimer);
  const was = press;
  press = null;
  if (holding.value) {
    holding.value = false;
    return;
  }
  if (!was) return;
  const dx = e.clientX - was.x;
  const dy = e.clientY - was.y;
  if (was.axis === "y") {
    const height = stageBox()?.height ?? window.innerHeight;
    const far = Math.abs(dy) > height * DRAG_SHARE || Math.abs(was.speed) > FLICK_SPEED;
    swiped = was.control;
    release(far ? (dy < 0 ? 1 : -1) : 0);
    return;
  }
  if (was.axis === "x") swipeX(dx, was.control);
  else if (!was.control && index.value > 0) togglePause();
}
// 좌우 밀기: SWIPE_PX 넘게 밀었으면 왼쪽은 다음, 오른쪽은 이전
function swipeX(dx: number, control: boolean) {
  const far = Math.abs(dx) > SWIPE_PX;
  swiped = far && control;
  if (!far) return;
  if (dx < 0) next();
  else go(-1);
}
// 끌기를 놓는다: step이 0이면 제자리로, 뜸 중에 다음으로 놓으면 공개만 하고 제자리로
function release(step: number) {
  const from = drag.value;
  dragging.value = false;
  drag.value = 0;
  if (index.value === 0) {
    if (step > 0) start();
    return;
  }
  if (step > 0 && beat.value === 0) {
    skipped.value = true;
    return;
  }
  if (step > 0 && inQuiz.value) {
    revealTop();
    return;
  }
  const target = index.value + step;
  if (!step || target < 1 || target > pages.value.length - 1) return;
  go(step, from);
}
// 조작 위에서 시작한 밀기가 끝난 뒤 따라오는 click은 그 조작이 눌리지 않게 막는다
function swallowClick(e: MouseEvent) {
  if (!swiped) return;
  swiped = false;
  e.stopPropagation();
  e.preventDefault();
}
function cancel() {
  clearTimeout(holdTimer);
  press = null;
  holding.value = false;
  dragging.value = false;
  drag.value = 0;
}

// 휠과 트랙패드: 한 몸짓에 한 페이지. 관성으로 이어지는 휠 이벤트가 WHEEL_QUIET_MS 동안 끊길 때까지 다음 넘김을 막는다.
// 페이지 목록, 창처럼 스스로 굴러가는 곳 위의 휠은 넘김이 아니다
const WHEEL_PX = 40;
const WHEEL_QUIET_MS = 220;
let wheelSum = 0;
let wheelLocked = false;
let wheelTimer: ReturnType<typeof setTimeout> | undefined;
function onWheel(e: WheelEvent) {
  if (editing.value || sharing.value || picking.value || switching.value || (e.target as HTMLElement).closest("[data-scroll]")) return;
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => {
    wheelLocked = false;
    wheelSum = 0;
  }, WHEEL_QUIET_MS);
  if (wheelLocked) return;
  wheelSum += Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
  if (Math.abs(wheelSum) < WHEEL_PX) return;
  wheelLocked = true;
  if (wheelSum > 0) next();
  else go(-1);
}

function onKey(e: KeyboardEvent) {
  if (editing.value || sharing.value || picking.value || switching.value || ((e.target as HTMLElement).closest("button") && (e.key === " " || e.key === "Enter"))) return;
  const run = KEYS[e.key];
  if (!run) return;
  audio.unlock();
  run();
  e.preventDefault();
}
// 키별 동작. 맞히기 중에 다음 키를 누르면 공개(next)
const forward = () => next();
const back = () => go(-1);
const pause = () => index.value > 0 && togglePause();
const KEYS: Record<string, () => unknown> = { ArrowRight: forward, ArrowDown: forward, PageDown: forward, ArrowLeft: back, ArrowUp: back, PageUp: back, " ": pause, m: toggleSound, M: toggleSound };

onUnmounted(() => audio.close());

// 닫기는 Esc, 기기의 뒤로 가기 모두 맨 위 판 하나만(composables/close-layer). 제외할 항목 창이 열려 있으면 그 창이 먼저 닫힌다
useCloseLayer(ref(true), () => leave("close"));
// 처음 초점은 스테이지 전체에: 버튼에 있으면 Space가 그 버튼을 누른다
const root = ref<HTMLElement | null>(null);
useResizeObserver(root, ([entry]) => (box.value = { w: entry?.contentRect.width ?? 0, h: entry?.contentRect.height ?? 0 }));
// 열릴 때 스테이지가 커지며 들어오고, 닫힐 때 줄며 나간 뒤 호출한 쪽에 알린다. 열려 있는 동안 대시보드 알림과 문서 스크롤(당겨서 새로 고침)을 멈춘다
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
onUnmounted(() => {
  shell.fitsDesk = false;
  window.removeEventListener("resize", onResize);
  holdToasts(false);
  document.documentElement.style.overscrollBehavior = bodyOverscroll;
});
/** 닫히는 움직임(빠른 효과 160ms)이 끝난 뒤에 알린다 */
const LEAVE_MS = 180;
function leave(to: "close" | "details") {
  shown.value = false;
  audio.close();
  setTimeout(() => (to === "close" ? emit("close") : emit("details")), LEAVE_MS);
}
</script>
