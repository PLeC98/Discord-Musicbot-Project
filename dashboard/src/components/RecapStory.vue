<!-- 리캡(서버 리캡, 내 리캡) 화면 그 자체. 화면을 덮는 무대에서 표지와 카드를 한 쪽씩 보여 준다(쪽 목록은 utils/recap-story, 데이터는 composables/recap-data).
     휴대폰은 화면 전체, 넓은 화면은 가운데 9:16 무대이고 무대 밖은 그 쪽 그림으로 만든 배경화면. 쪽마다 그 쪽 그림에서 화면 색을 뽑고 그 쪽 곡을 깐다(composables/story-audio).
     쪽은 저절로 넘어가고(쪽 종류마다 길이), 누르고 있으면 멈추고, 멈춤 버튼으로 자동 넘김을 끄면 그 브라우저에 기억한다.
     왼쪽 1/3 을 누르면 이전, 나머지는 다음, 왼쪽이나 위로 밀면 다음, 오른쪽이나 아래로 밀면 이전, ← → Space.
     색을 옮기는 동안 넘김을 끄는 전역 규칙에서 빠진다(data-shift-keep): 무대 안의 움직임은 transform, opacity로만 하고 색에는 넘김을 걸지 않는다.
     글자는 모두 on-primary-container 하나를 바탕 primary-container 위에 쓴다(색을 옮기는 동안에도 두 색이 함께 옮겨 대비가 지켜진다) -->
<template>
  <Teleport to="body">
    <div ref="root" class="fixed inset-0 z-300 flex items-center justify-center outline-none" data-shift-keep role="dialog" aria-modal="true" :aria-label="title" tabindex="-1" @keydown="onKey">
      <AppWallpaper />
      <div class="absolute inset-0 bg-black/45" aria-hidden="true"></div>

      <section class="relative w-full h-full md:w-auto md:h-[min(100dvh-3rem,60rem)] md:aspect-[9/16] md:rounded-2xl overflow-hidden @container/stage select-none touch-none bg-primary-container text-on-primary-container" :data-paused="paused || undefined" :data-dir="dir" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="cancel">
        <Transition name="story-page">
          <div :key="`${pageKey}-${index}`" class="absolute inset-0" :data-in="entered || undefined" :style="{ '--story-ms': `${page.ms ?? 12000}ms` }">
            <!-- 쪽에 머무는 동안 흐르는 빛 덩어리와 도는 모양 -->
            <div class="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
              <div class="story-drift-a absolute -top-1/4 -left-1/4 size-[80%] rounded-[50%]" :style="{ background: 'radial-gradient(closest-side, color-mix(in oklab, var(--md-primary) 38%, transparent), transparent)' }"></div>
              <div class="story-drift-b absolute -bottom-1/4 -right-1/4 size-[90%] rounded-[50%]" :style="{ background: 'radial-gradient(closest-side, color-mix(in oklab, var(--md-tertiary) 32%, transparent), transparent)' }"></div>
              <svg v-if="page.kind !== 'cover'" viewBox="0 0 100 100" class="story-turn absolute -top-24 -right-28 size-96 fill-current opacity-[0.07]"><path :d="decoPath" /></svg>
            </div>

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
            <div v-else class="relative h-full px-6 @sm/stage:px-8 pt-24 pb-20 flex flex-col justify-center">
              <RecapStoryTotal v-if="page.kind === 'total'" :card="page.card" :active="entered" :scope="scope" :period="short" :name="name" :before-name="before" :first-art="art" />
              <RecapStoryQuiz v-else-if="page.kind === 'quiz'" :options="page.options" :answer="page.answer" :question="scope === 'guild' ? S.quiz.guild(short, name) : S.quiz.me(short)" @next="go(1)" />
              <RecapStoryReveal v-else-if="page.kind === 'reveal'" :card="page.card" :period="short" />
              <RecapStoryList v-else-if="page.kind === 'ranks' || page.kind === 'collection'" :page="page" :period="short" :before="before" :active="entered" />
              <RecapStoryArtist v-else-if="page.kind === 'artist'" :card="page.card" :period="short" />
              <RecapStorySummary v-else-if="page.kind === 'summary'" :card="page.card" :period="short" />
              <RecapStoryEnd v-else-if="page.kind === 'end'" :period="short" :can-edit="Boolean(recap.data.value?.canExclude)" @close="emit('close')" @details="emit('details')" @replay="index = 1" @edit="editing = true" />
              <RecapStoryFacts v-else :page="page" :scope="scope" :name="name" :period="short" :period-kind="period.kind" :time-zone="recap.data.value?.timeZone ?? 'UTC'" :active="entered" />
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
            <button v-if="index > 0 && page.ms !== null" type="button" :class="iconButton(40, 'plain')" :aria-label="autoOff ? S.autoOn : S.autoOff" v-tooltip="autoOff ? S.autoOn : S.autoOff" @click.stop="toggleAuto"><Icon :name="autoOff ? 'play_arrow' : 'pause'" /></button>
            <button type="button" :class="iconButton(40, 'plain')" :aria-label="S.close" v-tooltip="S.close" @click.stop="emit('close')"><Icon name="close" /></button>
          </div>
        </header>

        <!-- 아래: 이전, 쪽 번호, 다음 -->
        <footer v-if="index > 0" class="absolute bottom-0 inset-x-0 px-4 pb-4 flex items-center justify-between" data-story-controls>
          <button type="button" :class="iconButton(40, 'plain')" :disabled="index <= 1" :aria-label="S.prev" v-tooltip="S.prev" @click.stop="go(-1)"><Icon name="chevron_left" /></button>
          <span class="text-xs font-medium nums" aria-live="polite">{{ S.page(index, pages.length - 1) }}</span>
          <button type="button" :class="iconButton(40, 'plain')" :disabled="index >= pages.length - 1" :aria-label="S.next" v-tooltip="S.next" @click.stop="go(1)"><Icon name="chevron_right" /></button>
        </footer>
      </section>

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
import RecapStoryCover from "./RecapStoryCover.vue";
import RecapStoryEnd from "./RecapStoryEnd.vue";
import RecapStoryFacts from "./RecapStoryFacts.vue";
import RecapStoryList from "./RecapStoryList.vue";
import RecapStoryQuiz from "./RecapStoryQuiz.vue";
import RecapStoryReveal from "./RecapStoryReveal.vue";
import RecapStorySummary from "./RecapStorySummary.vue";
import RecapStoryTotal from "./RecapStoryTotal.vue";
import { iconButton } from "../utils/icon-button.ts";
import { carried, storyPages } from "../utils/recap-story.ts";
import { pathOf, radiiOf, type ShapeName } from "../utils/recap-shapes.ts";
import { readStored, writeStored } from "../utils/storage.ts";
import { useCloseLayer } from "../composables/close-layer.ts";
import { periodName, shortName, useRecapData } from "../composables/recap-data.ts";
import { useStoryAudio } from "../composables/story-audio.ts";
import { useStoryClock } from "../composables/story-clock.ts";
import { useGuildsStore } from "../stores/guilds.ts";
import { useNowPlayingStore } from "../stores/now-playing.ts";
import { useUserStore } from "../stores/user.ts";
import { NO_ART, releasePageArt, setPageArt } from "../theme/theme.ts";
import type { RecapEntry } from "../../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;

/** scope: 서버 리캡이나 내 리캡, guildId: 서버 리캡의 서버, guildName: 서버 이름 */
const props = defineProps<{ scope: "guild" | "me"; guildId: string | null; guildName: string | null }>();
/** close: 닫기, details: 같은 기간의 통계로 */
const emit = defineEmits<{ close: []; details: [] }>();

const recap = useRecapData(props.scope, props.guildId);
const guilds = useGuildsStore();
const user = useUserStore();
const np = useNowPlayingStore();
// 봇과 같은 음성 채널에서 곡이 흐르는 중이면 소리를 끈 채로 시작한다(저장한 선택이 없을 때)
const audio = useStoryAudio(Boolean(np.guildId && np.running));

const DECO: ShapeName[] = ["flower", "cookie9", "clover4", "softBurst", "sunny", "puffy"];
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
const pages = computed(() => (recap.opened.value ? storyPages(recap.chapters.value, null, seed.value) : storyPages([], null)).filter((p, i, all) => recap.opened.value || i < all.length - 1));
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
// 데이터가 바뀌면(기간, 서버를 고름) 표지부터
const pageKey = ref(0);
watch(
  () => recap.data.value,
  () => {
    pageKey.value++;
    index.value = 0;
  },
);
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
const dir = ref<1 | -1>(1);
const page = computed(() => pages.value[index.value] ?? pages.value[0]!);
const art = computed(() => arts.value[index.value] ?? null);
const decoPath = computed(() => pathOf(radiiOf(DECO[index.value % DECO.length] as ShapeName)));

// 쪽 안 요소는 쪽이 붙은 다음 프레임에 들어오기 시작한다(처음 상태가 한 번 그려져야 CSS 넘김이 돈다)
const entered = ref(false);
watch(
  [index, pageKey],
  () => {
    entered.value = false;
    requestAnimationFrame(() => requestAnimationFrame(() => (entered.value = true)));
  },
  { immediate: true },
);

// 자동 넘김: 쪽 길이가 있고, 멈추지 않았고, 누르고 있지 않고, 창이 열려 있지 않을 때
const AUTO_KEY = "recap:story-auto";
const autoOff = ref(readStored(AUTO_KEY) === "off");
const holding = ref(false);
const editing = ref(false);
const paused = computed(() => autoOff.value || holding.value || editing.value || page.value.ms === null);
const duration = computed(() => page.value.ms);
const { progress } = useStoryClock(duration, paused, index, () => go(1));

function toggleAuto() {
  autoOff.value = !autoOff.value;
  writeStored(AUTO_KEY, autoOff.value ? "off" : "on");
}
function toggleSound() {
  audio.unlock();
  audio.setMuted(!audio.muted.value);
}

function go(step: number) {
  const next = Math.min(Math.max(1, index.value + step), pages.value.length - 1);
  if (index.value === 0 && step < 0) return;
  if (next === index.value) return;
  dir.value = step > 0 ? 1 : -1;
  index.value = next;
}
function start() {
  audio.unlock();
  if (state.value === "opened") go(1);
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

// 손가락 동작. 누르고 있으면(움직이지 않고 200ms) 멈춤, 짧게 누르면 왼쪽 1/3 이전, 나머지 다음, 40px 넘게 밀면 그 방향으로 넘김.
// 조작(버튼, 고르기)은 넘김으로 보지 않는다. 소리는 누름이 끝날 때 켠다(터치에서 사용자 동작으로 치는 것은 pointerup이다)
const HOLD_MS = 200;
const MOVE_PX = 10;
const SWIPE_PX = 40;
let press: { x: number; y: number; moved: boolean } | null = null;
let holdTimer: ReturnType<typeof setTimeout> | undefined;
const onControl = (e: Event) => Boolean((e.target as HTMLElement).closest("button, a, input, [data-story-controls]"));
function down(e: PointerEvent) {
  if (onControl(e) || index.value === 0) return;
  press = { x: e.clientX, y: e.clientY, moved: false };
  holdTimer = setTimeout(() => (holding.value = true), HOLD_MS);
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
    if (Math.abs(dx) >= Math.abs(dy) && Math.abs(dx) > SWIPE_PX) go(dx < 0 ? 1 : -1);
    else if (Math.abs(dy) > SWIPE_PX) go(dy < 0 ? 1 : -1);
    return;
  }
  if (page.value.kind === "quiz") return;
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
  go(e.clientX - box.left < box.width / 3 ? -1 : 1);
}
function cancel() {
  clearTimeout(holdTimer);
  press = null;
  holding.value = false;
}

function onKey(e: KeyboardEvent) {
  if (editing.value || ((e.target as HTMLElement).closest("button") && (e.key === " " || e.key === "Enter"))) return;
  audio.unlock();
  if (e.key === "ArrowRight" || e.key === " ") {
    if (index.value === 0) start();
    else if (page.value.kind !== "quiz") go(1);
  } else if (e.key === "ArrowLeft") go(-1);
  else return;
  e.preventDefault();
}

// 화면 색: 쪽마다 그 쪽 그림에서(없으면 운영자 색). 닫으면 부른 화면의 색으로 돌려준다
const artOwner = Symbol("recap-story");
watch(art, (url) => setPageArt(artOwner, url ?? NO_ART), { immediate: true });
onUnmounted(() => {
  releasePageArt(artOwner);
  audio.close();
});

// 닫기는 Esc, 기기의 뒤로 가기 모두 맨 위 판 하나만(composables/close-layer). 뺄 항목 창이 열려 있으면 그 창이 먼저 닫힌다
useCloseLayer(ref(true), () => emit("close"));
// 처음 초점은 무대 전체에: 버튼에 있으면 Space가 그 버튼을 누른다
const root = ref<HTMLElement | null>(null);
onMounted(() => void nextTick(() => root.value?.focus()));
</script>
