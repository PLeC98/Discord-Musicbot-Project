<!-- 리캡(서버 리캡, 내 리캡) 화면 그 자체. 화면을 덮는 무대에서 표지와 카드를 한 쪽씩 보여 준다(쪽 목록은 utils/recap-story, 데이터는 composables/recap-data).
     휴대폰은 화면 전체, 넓은 화면은 가운데 9:16 무대이고 무대 밖은 그 쪽 그림으로 만든 배경화면. 쪽마다 그 쪽 그림에서 화면 색을 뽑고 그 쪽 곡을 깐다(composables/story-audio).
     쪽은 저절로 넘어간다(머무는 시간은 쪽 종류마다 다르다). 자동 넘김을 끄면 박자와 소리는 계속 돌고 넘기지만 않으며, 이 설정은 그 브라우저에 저장한다.
     화면 아무 곳이나 누르거나 Space, 위쪽 멈춤 버튼으로 멈추고 다시 재생한다(박자, 움직임, 소리 모두). 누르고 있는 동안에도 멈춘다. 쪽을 넘기면 멈춤이 풀린다.
     넘김은 밀기(왼쪽이나 위로 다음, 오른쪽이나 아래로 이전), ← →, 넓은 화면의 양옆 버튼.
     쪽 안에는 박자가 있다: 먼저 머리 문장만 가운데에 두고(beat 0, data-tease), 쪽 시계로 TEASE_MS가 지나거나 다음으로 넘기면 문장이 제자리로 올라가며 나머지가 들어온다(beat 1).
     쪽마다 그 쪽 그림의 색을 쪽 상자에 깔아(composables/story-palette) 넘길 때 두 쪽의 색이 다르다. 시작은 누른 자리에서, 1위 곡 공개는 맞히기의 답 칸에서 원이 퍼지며 열린다.
     열릴 때 무대가 커지며 들어오고 닫힐 때 줄며 나간다.
     색을 옮기는 동안 CSS 넘김을 끄는 전역 규칙에서 빠진다(data-shift-keep): 무대 안의 움직임은 transform, opacity, clip-path로만 하고 색에는 CSS 넘김을 걸지 않는다.
     글자는 모두 on-primary-container 하나를 바탕 primary-container 위에 쓴다 -->
<template>
  <Teleport to="body">
    <div ref="root" class="fixed inset-0 z-180 flex items-center justify-center gap-6 outline-none transition-opacity effects" :class="shown ? 'opacity-100' : 'opacity-0'" data-shift-keep role="dialog" aria-modal="true" :aria-label="title" tabindex="-1" @keydown="onKey">
      <AppWallpaper />
      <div class="absolute inset-0 bg-black/45" aria-hidden="true"></div>

      <!-- 넓은 화면: 무대 양옆의 이전, 다음 -->
      <button v-if="index > 0" type="button" class="relative hidden md:flex text-white" :class="iconButton(40, 'plain')" :disabled="index <= 1" :aria-label="S.prev" v-tooltip="S.prev" @click="go(-1)"><Icon name="chevron_left" :size="32" /></button>

      <section class="relative w-full h-full md:w-auto md:h-[min(100dvh-3rem,60rem)] md:aspect-[9/16] md:rounded-2xl overflow-hidden @container/stage select-none touch-none bg-primary-container text-on-primary-container transition-transform spring" :class="shown ? 'scale-100' : 'scale-90'" :data-paused="frozen || undefined" :data-dir="dir" :style="palette.varsOf(tint)" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="cancel" @click.capture="swallowClick">
        <Transition name="story-page">
          <div :key="`${pageKey}-${index}`" ref="pageBox" class="absolute inset-0 bg-primary-container text-on-primary-container" :data-in="revealed || undefined" :data-tease-in="entered || undefined" :data-beat="beat" :style="{ '--story-ms': `${page.ms ?? 12000}ms`, '--ox': `${origin.x}px`, '--oy': `${origin.y}px`, ...palette.varsOf(tint) }">
            <RecapStoryBackdrop v-if="page.kind !== 'cover'" :seed="index" :beat="beat" />

            <RecapStoryCover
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
              :pages="pages.length - 1"
              :entered="entered"
              :kind="recap.kind.value"
              :period-key="recap.periodKey.value"
              :choices="recap.choices.value"
              :guild-filter="recap.guildFilter.value"
              :guild-options="recap.guildOptions.value"
              @start="start"
              @retry="recap.load()"
              @kind="recap.pickKind($event)"
              @period="recap.periodKey.value = $event"
              @guild="recap.guildFilter.value = $event"
            />
            <div v-else class="relative h-full px-6 @sm/stage:px-8 pt-24 pb-20 [@media(max-height:44rem)]:pt-20 [@media(max-height:44rem)]:pb-8 flex flex-col [justify-content:safe_center]" data-story-body>
              <RecapStoryTotal v-if="page.kind === 'total'" :card="page.card" :active="revealed" :scope="scope" :period="short" :name="name" :before-name="before" :first-art="art" />
              <RecapStoryQuiz v-else-if="page.kind === 'quiz'" :options="page.options" :answer="page.answer" :question="scope === 'guild' ? S.quiz.guild(short, name) : S.quiz.me(short)" @next="go(1)" />
              <RecapStoryReveal v-else-if="page.kind === 'reveal'" :card="page.card" :period="short" :from="handoff" />
              <RecapStoryList v-else-if="page.kind === 'ranks' || page.kind === 'collection'" :page="page" :period="short" :before="before" :active="revealed" />
              <RecapStoryArtist v-else-if="page.kind === 'artist'" :card="page.card" :others="page.others" :ranks="page.ranks" :period="short" :active="revealed" />
              <RecapStoryLayers v-else-if="page.kind === 'bars'" :card="page.card" :also="page.also" />
              <RecapStoryMonths v-else-if="page.kind === 'months'" :card="page.card" />
              <RecapStoryBadge v-else-if="page.kind === 'personality'" :card="page.card" :scope="scope" :name="name" />
              <RecapStoryClock v-else-if="page.kind === 'day'" :card="page.card" />
              <RecapStoryMedals v-else-if="page.kind === 'milestones'" :card="page.card" :period="short" :time-zone="recap.data.value?.timeZone ?? 'UTC'" />
              <RecapStoryRoom v-else-if="page.kind === 'together'" :card="page.card" :period="short" :active="revealed" />
              <RecapStoryAwards v-else-if="page.kind === 'awards'" :card="page.card" :period-kind="period.kind" />
              <RecapStorySummary v-else-if="page.kind === 'summary'" :card="page.card" :period="short" :seen="seen" :last="page.last" :can-edit="Boolean(recap.data.value?.canExclude)" :card-url="recap.cardUrl.value" @close="leave('close')" @details="leave('details')" @replay="replay" @edit="editing = true" />
              <RecapStoryEnd v-else-if="page.kind === 'end'" :period="short" :can-edit="Boolean(recap.data.value?.canExclude)" @close="leave('close')" @details="leave('details')" @replay="replay" @edit="editing = true" />
            </div>
          </div>
        </Transition>

        <!-- 위: 쪽마다 한 칸인 진행 막대와 조작 -->
        <header class="absolute top-0 inset-x-0 px-4 pt-3" data-story-controls>
          <div v-if="index > 0" class="flex gap-0.5" aria-hidden="true">
            <span v-for="(fill, i) in segments" :key="i" class="flex-1 h-1 rounded-xs bg-current/25 overflow-hidden">
              <span class="block h-full w-full origin-left bg-current" :style="{ transform: `scaleX(${fill})` }"></span>
            </span>
          </div>
          <div class="mt-2 flex items-center gap-1">
            <p class="flex-1 min-w-0 text-xs font-medium truncate">
              <template v-if="index > 0">{{ title }} {{ periodLong }}</template>
            </p>
            <button v-if="index > 0" type="button" :class="iconButton(40, 'plain')" :aria-label="audio.muted.value ? S.soundOn : S.soundOff" v-tooltip="audio.muted.value ? S.soundOn : S.soundOff" @click.stop="toggleSound"><Icon :name="audio.muted.value ? 'volume_off' : 'volume_up'" /></button>
            <button v-if="index > 0" type="button" :class="[iconButton(40, 'plain'), !autoOff && 'bg-current/15']" :aria-pressed="!autoOff" :aria-label="autoOff ? S.autoOn : S.autoOff" v-tooltip="autoOff ? S.autoOn : S.autoOff" @click.stop="toggleAuto"><Icon name="timer" /></button>
            <button v-if="index > 0" type="button" :class="iconButton(40, 'plain')" :aria-label="tapPaused ? S.resume : S.pause" v-tooltip="tapPaused ? S.resume : S.pause" @click.stop="togglePause"><Icon :name="tapPaused ? 'play_arrow' : 'pause'" /></button>
            <button type="button" :class="iconButton(40, 'plain')" :aria-label="S.close" v-tooltip="S.close" @click.stop="leave('close')"><Icon name="close" /></button>
          </div>
        </header>

        <!-- 눌러서 멈추거나 다시 틀 때 잠깐 뜨는 표시 -->
        <Transition enter-from-class="opacity-0 scale-75" leave-to-class="opacity-0 scale-110" enter-active-class="transition-[opacity,transform] spring-fast" leave-active-class="transition-[opacity,transform] effects">
          <span v-if="flash" :key="flash" class="absolute inset-0 m-auto size-20 rounded-[50%] bg-on-primary-container/20 flex items-center justify-center pointer-events-none" aria-hidden="true"><Icon :name="flash === 'pause' ? 'pause' : 'play_arrow'" :size="40" /></span>
        </Transition>
        <p class="sr-only" aria-live="polite">{{ index > 0 ? S.page(index, pages.length - 1) : "" }}</p>
      </section>

      <button v-if="index > 0" type="button" class="relative hidden md:flex text-white" :class="iconButton(40, 'plain')" :disabled="index >= pages.length - 1" :aria-label="S.next" v-tooltip="S.next" @click="next()"><Icon name="chevron_right" :size="32" /></button>

      <RecapExcludeDialog :open="editing" :chapters="recap.chapters.value" :excluded="recap.data.value?.excluded ?? []" :save="recap.change" @close="editing = false" />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import AppWallpaper from "./AppWallpaper.vue";
import Icon from "./BaseIcon.vue";
import RecapExcludeDialog from "./RecapExcludeDialog.vue";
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
import { iconButton } from "../utils/icon-button.ts";
import { carried, storyPages } from "../utils/recap-story.ts";
import { readStored, writeStored } from "../utils/storage.ts";
import { useCloseLayer } from "../composables/close-layer.ts";
import { periodName, shortName, useRecapData } from "../composables/recap-data.ts";
import { useStoryAudio } from "../composables/story-audio.ts";
import { useStoryClock } from "../composables/story-clock.ts";
import { useStoryPalette } from "../composables/story-palette.ts";
import { markRecapSeen } from "../composables/recap-announce.ts";
import { useGuildsStore } from "../stores/guilds.ts";
import { useNowPlayingStore } from "../stores/now-playing.ts";
import { useUserStore } from "../stores/user.ts";
import { NO_ART, releasePageArt, setPageArt } from "../theme/theme.ts";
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

/** 박자(머리 문장만 보이는 뜸 뒤에 공개)가 있는 쪽 */
const BEATS = new Set(["total", "ranks", "artist", "collection", "bars", "months", "personality", "day", "milestones", "together", "awards", "summary"]);
/** 뜸에 머무는 시간(ms, 쪽 시계로). 머리 문장의 낱말이 다 올라오고 한 번 읽을 만큼 */
const TEASE_MS = 1800;
const FALLBACK: RecapPeriod = { kind: "month", y: 2000, m: 1 };
const period = computed(() => recap.period.value ?? FALLBACK);
const periodLong = computed(() => periodName(period.value));
const short = computed(() => shortName(period.value));
const name = computed(() => props.guildName ?? "");
const title = computed(() => (props.scope === "me" ? S.cover.me : S.cover.guild(name.value)));
const before = computed(() => recap.beforeName.value);
const state = computed<"opened" | "closed" | "off">(() => (!recap.data.value?.recording ? "off" : recap.opened.value ? "opened" : "closed"));

// 표지의 작은 아이콘: 디스코드 그림은 목록용 64px이라 큰 것으로 바꿔 받는다
const hiRes = (url: string | null | undefined) => (url ? url.replace(/([?&])size=\d+/, "$1size=256") : null);
const coverIcon = computed(() => hiRes(props.scope === "me" ? user.avatarUrl : guilds.guilds.find((g) => g.id === props.guildId)?.icon));

// 보기 차례는 기간마다 같게(다시 열어도 답의 자리가 같다)
const seed = computed(() => {
  const p = period.value;
  return p.y * 100 + (p.kind === "month" ? p.m : p.kind === "quarter" ? p.q : 0);
});
const playable = computed(() => new Set(Object.keys(recap.data.value?.clips ?? {})));
const pages = computed(() => (recap.opened.value ? storyPages(recap.chapters.value, null, seed.value, playable.value) : storyPages([], null)).filter((p, i, all) => recap.opened.value || i < all.length - 1));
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
// 기간이나 서버를 고르면 표지부터. 리캡에서 뺄 항목을 바꿔 다시 불러왔을 때는 지금 쪽에 머문다(쪽이 줄었으면 마지막 쪽으로)
const pageKey = ref(0);
watch([recap.periodKey, recap.guildFilter], () => {
  pageKey.value++;
  index.value = 0;
});
watch(pages, (list) => {
  if (index.value > list.length - 1) index.value = list.length - 1;
});
// 표지의 앨범아트 벽(1위 곡은 빼고 많이 들은 곡, 가수, 방송의 그림)
const wall = computed(() => {
  const cards = recap.chapters.value.flatMap((c) => c.cards);
  const top = cards.find((c) => c.kind === "topSong");
  const topArt = top && "entry" in top ? top.entry.thumbnail : null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const card of cards) {
    if (!("entries" in card) || !Array.isArray(card.entries)) continue;
    for (const e of card.entries as RecapEntry[]) {
      if (e.thumbnail && e.thumbnail !== topArt && !seen.has(e.thumbnail)) {
        seen.add(e.thumbnail);
        out.push(e.thumbnail);
      }
    }
  }
  return out.slice(0, 18);
});

const index = ref(0);
/** 넘기는 방향: 1 다음, -1 이전, 0 원이 퍼지며 열림 */
const dir = ref<1 | -1 | 0>(1);
const page = computed(() => pages.value[index.value] ?? pages.value[0]!);
const art = computed(() => arts.value[index.value] ?? null);
// 지금 쪽까지 지나온 쪽의 그림(차례대로, 한 번씩). 요약 쪽이 모아 보여 준다
const seen = computed(() => [...new Set(pages.value.slice(1, index.value).flatMap((p) => (typeof p.art === "string" ? [p.art] : [])))]);
// 쪽 색을 뽑을 그림: 자기 그림이 없는 쪽(앞 쪽을 잇는 쪽 포함)은 표지 벽(1위 곡은 빠져 있다)의 그림을 쪽마다 돌려 가며 빌려 쓴다
const tintOf = (at: number) => (typeof pages.value[at]?.art === "string" ? arts.value[at] : null) ?? wall.value[at % Math.max(1, wall.value.length)] ?? null;
const tint = computed(() => tintOf(index.value));

// 쪽 안 요소는 쪽이 붙은 다음 프레임에 들어오기 시작한다(처음 상태가 한 번 그려져야 CSS 넘김이 돈다)
const entered = ref(false);
// 다음으로 넘기려 해서 공개를 앞당긴 쪽
const skipped = ref(false);
watch(
  [index, pageKey],
  () => {
    entered.value = false;
    skipped.value = false;
    requestAnimationFrame(() => requestAnimationFrame(() => (entered.value = true)));
  },
  { immediate: true },
);

// 자동 넘김을 끔(기억), 누르고 있음, 뺄 항목 창, 눌러서 멈춤과 그때 잠깐 뜨는 표시
const AUTO_KEY = "recap:story-auto";
const autoOff = ref(readStored(AUTO_KEY) === "off");
function toggleAuto() {
  autoOff.value = !autoOff.value;
  writeStored(AUTO_KEY, autoOff.value ? "off" : "on");
}
const holding = ref(false);
const editing = ref(false);
const tapPaused = ref(false);
const flash = ref<"pause" | "play" | null>(null);
let flashTimer: ReturnType<typeof setTimeout> | undefined;
function togglePause() {
  tapPaused.value = !tapPaused.value;
  flash.value = tapPaused.value ? "pause" : "play";
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => (flash.value = null), 600);
}
// 멈춤(박자, 움직임, 소리 모두)
const frozen = computed(() => tapPaused.value || holding.value || editing.value);
const duration = computed(() => page.value.ms);
const { progress, elapsed } = useStoryClock(duration, frozen, autoOff, index, next);
watch(frozen, (on) => audio.hold(on));

// 박자: 뜸(0)은 쪽 시계로 TEASE_MS 동안. 공개(revealed)는 박자 1이 그려진 다음 프레임부터(나머지 요소가 처음 상태로 한 번 그려져야 들어온다)
const beat = computed(() => (!BEATS.has(page.value.kind) || skipped.value || elapsed.value >= TEASE_MS ? 1 : 0));
const revealed = ref(false);
const pageBox = ref<HTMLElement | null>(null);
watch(
  [beat, entered],
  ([b, e], before) => {
    if (!e || b === 0) {
      revealed.value = false;
      return;
    }
    if (before?.[0] === 0 && before[1]) liftTease();
    requestAnimationFrame(() => requestAnimationFrame(() => (revealed.value = true)));
  },
  { flush: "pre" },
);
// 뜸에 보이던 것(머리 문장, 가수 거품 등 data-tease)이 가운데에서 제자리(나머지 요소가 들어선 자리)로 옮겨 간다.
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
      try {
        el.animate([{ transform: `translate(${was.left - to.left}px, ${was.top - to.top}px)` }, { transform: "none" }], { duration: 650, easing });
      } catch {
        // linear() 이징을 지원하지 않는 브라우저는 움직임 없이 제자리
      }
    });
  });
}

// 다음: 뜸 중이면 먼저 공개
function next() {
  if (beat.value === 0) skipped.value = true;
  else go(1);
}

function toggleSound() {
  audio.unlock();
  audio.setMuted(!audio.muted.value);
}

// 원이 퍼지며 열리는 쪽(시작 뒤 첫 쪽, 1위 곡 공개)과 그 가운데(무대 안 px). 맞히기에서 공개로 갈 때는 답 칸의 그림 자리를 넘겨준다(handoff)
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

function go(step: number) {
  const target = Math.min(Math.max(1, index.value + step), pages.value.length - 1);
  if (index.value === 0 && step < 0) return;
  if (target === index.value) return;
  wipe.value = false;
  handoff.value = null;
  if (page.value.kind === "quiz" && step > 0) {
    const art = pageBox.value?.querySelector("[data-answer-art]")?.getBoundingClientRect() ?? null;
    handoff.value = art;
    openFrom(art ? { x: art.left + art.width / 2, y: art.top + art.height / 2 } : null);
  }
  if (!wipe.value) dir.value = step > 0 ? 1 : -1;
  tapPaused.value = false;
  index.value = target;
}
// 처음부터 다시: 가운데에서 원이 퍼지며 첫 쪽이 열린다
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

// 진행 막대: 지난 쪽은 가득, 지금 쪽은 머문 만큼, 다음 쪽은 비움(표지는 칸이 없다)
const segments = computed(() => pages.value.slice(1).map((p, i) => (i + 1 < index.value ? 1 : i + 1 > index.value ? 0 : p.ms ? progress.value : 1)));

// 소리: 쪽의 곡으로 바꾸고 다음 쪽 곡을 미리 받는다. 표지에서는 조용히
watch(
  index,
  (at) => {
    void audio.play(at === 0 ? null : recap.clipUrl(clips.value[at]), Boolean(page.value.muffled));
    audio.prefetch(recap.clipUrl(clips.value[at + 1]));
  },
  { immediate: true },
);

// 손가락 동작. 누르고 있으면(움직이지 않고 200ms) 그동안 멈춤, 짧게 누르면 멈춤과 다시 재생, 40px 넘게 밀면 그 방향으로 넘김.
// 조작(버튼, 고르기) 위에서 짧게 누르면 그 조작이 동작하고, 밀면 넘김이다(맞히기 쪽은 보기 칸이 무대 대부분을 덮는다). 민 뒤에는 그 조작의 click을 막는다.
// 소리는 누름이 끝날 때 켠다(터치에서 사용자 동작으로 치는 것은 pointerup이다)
const HOLD_MS = 200;
const MOVE_PX = 10;
const SWIPE_PX = 40;
let press: { x: number; y: number; moved: boolean; control: boolean } | null = null;
let swiped = false;
let holdTimer: ReturnType<typeof setTimeout> | undefined;
const onControl = (e: Event) => Boolean((e.target as HTMLElement).closest("button, a, input, [data-story-controls]"));
function down(e: PointerEvent) {
  lastPress = { x: e.clientX, y: e.clientY };
  // 밀기 뒤에 click이 오지 않았으면(손가락을 다른 곳에서 뗐다) 새로 누를 때 지운다
  swiped = false;
  if (index.value === 0) return;
  const control = onControl(e);
  press = { x: e.clientX, y: e.clientY, moved: false, control };
  if (!control) holdTimer = setTimeout(() => (holding.value = true), HOLD_MS);
}
function move(e: PointerEvent) {
  if (!press || press.moved) return;
  if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > MOVE_PX) {
    press.moved = true;
    clearTimeout(holdTimer);
  }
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
  if (was.moved) {
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const far = (horizontal ? Math.abs(dx) : Math.abs(dy)) > SWIPE_PX;
    if (far) (((horizontal ? dx : dy) < 0 ? next : () => go(-1)) as () => void)();
    swiped = far && was.control;
    return;
  }
  if (!was.control && page.value.kind !== "quiz") togglePause();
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
}

function onKey(e: KeyboardEvent) {
  if (editing.value || ((e.target as HTMLElement).closest("button") && (e.key === " " || e.key === "Enter"))) return;
  audio.unlock();
  if (e.key === "ArrowRight") {
    if (index.value === 0) start();
    else if (page.value.kind !== "quiz") next();
  } else if (e.key === "ArrowLeft") go(-1);
  else if (e.key === " " && index.value > 0) togglePause();
  else return;
  e.preventDefault();
}

// 화면 색: 쪽마다 그 쪽 그림에서(없으면 운영자 색). 닫으면 부른 화면의 색으로 돌려준다
const palette = useStoryPalette();
watch(index, (at) => palette.want(tintOf(at + 1)), { immediate: true });
const artOwner = Symbol("recap-story");
watch(tint, (url) => setPageArt(artOwner, url ?? NO_ART), { immediate: true });
onUnmounted(() => {
  releasePageArt(artOwner);
  audio.close();
});

// 닫기는 Esc, 기기의 뒤로 가기 모두 맨 위 판 하나만(composables/close-layer). 뺄 항목 창이 열려 있으면 그 창이 먼저 닫힌다
useCloseLayer(ref(true), () => leave("close"));
// 처음 초점은 무대 전체에: 버튼에 있으면 Space가 그 버튼을 누른다
const root = ref<HTMLElement | null>(null);
// 열릴 때 무대가 커지며 들어오고, 닫힐 때 줄며 나간 뒤 부른 쪽에 알린다
const shown = ref(false);
onMounted(() => {
  requestAnimationFrame(() => requestAnimationFrame(() => (shown.value = true)));
  void nextTick(() => root.value?.focus());
});
/** 닫히는 움직임(빠른 효과 160ms)이 끝난 뒤에 알린다 */
const LEAVE_MS = 180;
function leave(to: "close" | "details") {
  shown.value = false;
  audio.close();
  setTimeout(() => (to === "close" ? emit("close") : emit("details")), LEAVE_MS);
}
</script>
