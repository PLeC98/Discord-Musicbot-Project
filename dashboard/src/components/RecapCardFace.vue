<!-- 리캡 카드(요약 한 장)를 화면에 그린 것. 봇이 그리는 카드 그림(ui/recap-card)과 같은 배치(rules/recap-card-layout), 같은 내용(rules/recap-card-content),
     같은 색(rules/palette의 cardColors)이라 공유한 그림과 같은 짜임이다. 좌표는 카드 그림의 px이고 카드 폭에 맞춰 줄인다(--u = 카드 폭 / 1080).
     쪽에 data-in이 붙으면 차례로 모인다: 흐린 바탕과 뒤의 모양, 1위 그림, 주변 그림이 흩어진 자리에서 날아와 앉고, 글과 판이 이어 들어온다 -->
<template>
  <div class="relative aspect-9/16 overflow-hidden rounded-[calc(var(--card-u)*56)] bg-primary-container text-on-primary-container tabular-nums [container-type:inline-size] select-none" :style="vars" role="img" :aria-label="label">
    <div class="face absolute inset-0" aria-hidden="true">
      <!-- 위쪽 바탕: 1위 그림을 크게 흐려 깔고 아래로 바탕색과 그라데이션으로 잇는다 -->
      <div v-if="washArt" class="face-fade absolute inset-x-0 top-0 overflow-hidden" :style="{ height: u(layout.wash) }">
        <!-- 미리 작게 흐려 둔 그림(theme/art의 backdropOf)을 늘려 깐다. 받기 전이나 못 읽으면 CSS로 흐린다 -->
        <img :src="washBaked ?? washArt" alt="" class="absolute max-w-none object-cover" :style="washImage" />
        <div class="absolute inset-0 bg-primary-container" :style="{ opacity: CARD_TONE[tone].veil }"></div>
        <div class="absolute inset-0" :style="{ background: `linear-gradient(to bottom, transparent ${u(layout.wash * 0.6)}, var(--md-primary-container) ${u(layout.wash - CARD_WASH.edge)})` }"></div>
      </div>
      <svg v-if="layout.hero" class="face-grow absolute overflow-visible" :style="{ ...box(layout.backdrop.box), '--i': 1 }" :viewBox="`0 0 ${layout.backdrop.box.w} ${layout.backdrop.box.w}`">
        <path :d="backdropPath" fill="var(--md-scene-muted)" :fill-opacity="CARD_WASH.backdrop" />
      </svg>

      <!-- 머리: 누구의 어느 기간 -->
      <p class="face-rise absolute truncate font-round font-semibold text-primary" :style="{ ...line(layout.title), '--i': 0 }">{{ title }}</p>
      <p class="face-rise absolute flex items-baseline whitespace-nowrap font-round font-semibold" :style="{ ...line(layout.period, false), '--i': 1 }">
        <span class="truncate">{{ when }}</span>
        <span v-if="ongoing" class="ml-[calc(var(--card-u)*28)] self-center rounded-full bg-on-primary-container/14 font-medium leading-none" :style="{ fontSize: u(36), padding: `${u(10)} ${u(24)}` }">{{ T.ongoing }}</span>
      </p>

      <!-- 1위 그림과 주변 그림, 성향 -->
      <div v-if="layout.hero" class="face-hero absolute overflow-hidden bg-on-primary-container/14" :style="{ ...box(layout.hero.box), borderRadius: u(layout.hero.radius), '--i': 2 }">
        <!-- 큰 썸네일(카드 그림과 같은 크기의 원본)로, 없으면 차례로 작은 것(utils/big-art) -->
        <img v-if="arts.hero" :src="bigArt(arts.hero, 'large') ?? arts.hero" alt="" class="size-full object-cover" :style="{ transform: `scale(${heroZoom})` }" @load="noteArt($event, arts.hero)" @error="noteArt($event, arts.hero)" />
        <ShapedArt v-else shape="square" sleeve=" " class="size-full" />
      </div>
      <!-- 주변 그림: 바탕색 띠와 그 바깥의 옅은 글자색 윤곽을 두른다(카드 그림과 같다) -->
      <div v-for="(one, i) in layout.orbit" :key="i" class="face-fly absolute" :style="{ ...box(ringBox(one.box, one.ring)), ...flyFrom(i), '--i': 3 + i }">
        <svg class="absolute inset-0 size-full overflow-visible" :viewBox="`0 0 ${one.box.w + one.ring * 2} ${one.box.w + one.ring * 2}`">
          <path :d="pathOf(radiiOf(one.shape), one.box.w + one.ring * 2, one.rotate)" fill="var(--md-primary-container)" stroke="var(--md-on-primary-container)" stroke-opacity="0.22" stroke-width="3" />
        </svg>
        <ShapedArt :src="arts.around[i]" :shape="one.shape" :rotate="one.rotate" measure class="absolute" :style="{ left: u(one.ring), top: u(one.ring), width: u(one.box.w), height: u(one.box.w) }" />
      </div>
      <div v-if="layout.badge && personality" class="absolute flex justify-center" :style="{ left: u(layout.badge.cx), top: u(layout.badge.y), width: 0 }">
        <p class="face-pop flex shrink-0 items-center gap-[calc(var(--card-u)*12)] rounded-full bg-on-primary-container font-round font-semibold text-primary-container whitespace-nowrap" :style="{ height: u(layout.badge.h), maxWidth: u(layout.badge.maxW), fontSize: u(layout.badge.size), padding: `0 ${u(36)}`, '--i': 6 }">
          <span class="flex [&>.symbol]:[font-size:1.1em]!"><Icon name="headphones" /></span><span class="truncate">{{ personality }}</span>
        </p>
      </div>
      <template v-if="layout.caption && top">
        <p class="face-rise absolute truncate font-medium text-primary" :style="{ ...line(layout.caption.label), '--i': 7 }">{{ top.label }}</p>
        <p class="face-rise absolute truncate font-round font-semibold" :style="{ ...line(layout.caption.name), '--i': 8 }">{{ top.name }}</p>
        <p v-if="top.sub" class="face-rise absolute truncate font-medium" :style="{ ...line(layout.caption.sub), '--i': 9 }">{{ top.sub }}</p>
      </template>

      <!-- 많이 들은 곡과 가수(패널 안 두 열) -->
      <div v-if="layout.panel" class="face-rise absolute" :style="{ ...box(layout.panel.box), '--i': 10 }">
        <div class="size-full bg-on-primary-container" :style="{ borderRadius: u(layout.panel.radius), opacity: CARD_TONE[tone].panel }"></div>
      </div>
      <template v-for="(at, c) in layout.lists" :key="c">
        <p class="face-rise absolute truncate font-medium text-primary" :style="{ ...line(at.label), '--i': 11 }">{{ lists[c]?.label }}</p>
        <template v-for="(row, r) in at.rows" :key="r">
          <p class="face-rise absolute font-round font-semibold text-primary" :style="{ ...line(row.rank), '--i': 12 + r }">{{ r + 1 }}</p>
          <div class="face-rise absolute" :style="{ ...box(row.art), '--i': 12 + r }">
            <!-- 그림이 없으면 판의 홈(카드 그림의 빈 자리와 같은 꾸밈) -->
            <ShapedArt :src="lists[c]?.arts[r] ?? null" :shape="lists[c]?.shape ?? 'square'" sleeve=" " measure class="size-full" />
          </div>
          <p class="face-rise absolute truncate" :class="r === 0 ? 'font-round font-semibold' : 'font-medium'" :style="{ ...line(row.name), '--i': 12 + r }">{{ lists[c]?.names[r] }}</p>
        </template>
      </template>

      <!-- 숫자 칸 -->
      <template v-for="(at, i) in layout.stats" :key="`s${i}`">
        <div class="face-pop absolute" :style="{ ...box(at.box), '--i': 17 + i }">
          <div class="absolute inset-0 bg-on-primary-container" :style="{ borderRadius: u(40), opacity: CARD_TONE[tone].panel }"></div>
        </div>
        <p class="face-pop absolute truncate font-medium" :style="{ ...line(at.label), '--i': 17 + i }">{{ stats[i]?.label }}</p>
        <!-- 값과 단위가 칸을 넘으면 둘 다 같은 비율로 줄인다(카드 그림과 같다) -->
        <p v-fit class="face-pop absolute whitespace-nowrap overflow-hidden font-round font-semibold" :style="{ ...line(at.value, false), '--i': 17 + i }">
          <span class="inline-flex items-baseline origin-bottom-left scale-(--fit)"
            ><span class="text-primary">{{ stats[i]?.value }}</span
            ><span v-if="stats[i]?.unit" class="ml-[calc(var(--card-u)*8)]" :style="{ fontSize: u(at.unitSize) }">{{ stats[i]?.unit }}</span></span
          >
        </p>
      </template>

      <!-- 서명 -->
      <template v-if="layout.footer && brand">
        <span class="face-rise absolute flex items-center justify-center text-primary [&>.symbol]:[font-size:1em]!" :style="{ ...box(layout.footer.icon), fontSize: u(layout.footer.icon.w), '--i': 20 }"><Icon name="music_note" /></span>
        <p class="face-rise absolute truncate font-round font-semibold" :style="{ ...line(layout.footer.text), '--i': 20 }">{{ brand }}</p>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, type Directive } from "vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import { backdropOf, useArtZoom } from "../theme/art.ts";
import { bigArt, noteArt } from "../utils/big-art.ts";
import { useStoryPalette } from "../composables/story-palette.ts";
import { brandSeed } from "../theme/theme.ts";
import { CARD, CARD_TONE, CARD_WASH, cardLayout, type Box, type CardLine } from "../../../src/rules/recap-card-layout.ts";
import { cardArts, cardStats, recapCardContent, seedArtOf } from "../../../src/rules/recap-card-content.ts";
import { pathOf, radiiOf } from "../../../src/rules/recap-shapes.ts";
import { TONE_OF_STYLE, type CardStyle } from "../../../src/rules/recap-look.ts";
import type { Recap } from "../../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { StoryScheme } from "../../../src/rules/palette.ts";
import { text } from "../text/index.ts";
const T = text.bot.recapCard;

/**
 * recap: 리캡, scope: 서버 리캡(guild)인지 내 리캡(me)인지, name: 서버 이름, period: 기간, ongoing: 아직 끝나지 않은 기간,
 * style: 고른 바탕, scheme: 리캡의 색 체계 변형, brand: 서명(봇 이름, 없으면 서명 없이)
 */
const props = defineProps<{ recap: Recap; scope: "guild" | "me"; name: string | null; period: RecapPeriod; ongoing: boolean; style: CardStyle; scheme: StoryScheme; brand: string | null }>();

/** 글자 상자의 위에서 기준선까지(글자 크기에 대한 비율). 카드 그림은 기준선으로 놓으므로 상자를 이만큼 올린다 */
const BASELINE = 0.86;

const content = computed(() => recapCardContent(props.recap));
const tone = computed(() => TONE_OF_STYLE[props.style]);
const palette = useStoryPalette(() => brandSeed.value);

const songArts = computed(() => (content.value?.songs ?? []).map((e) => e.thumbnail ?? null));
const arts = computed(() => cardArts(songArts.value, content.value?.extraArts ?? [], (content.value?.songs.length ?? 0) > 0));
// 색의 씨앗은 카드 그림과 같은 차례(곡 그림, 이어 다른 그림 중 처음 있는 것)
const seedArt = computed(() => seedArtOf(songArts.value, content.value?.extraArts ?? []));
// 빈 그림 자리의 바탕(--art-under)은 쪽의 것이 아니라 카드 바탕색
const vars = computed(() => ({ ...palette.cardVarsOf(seedArt.value, tone.value, props.scheme), "--card-u": "calc(100cqw / 1080)", "--art-under": "var(--md-primary-container)" }));
const turn = computed(() => (palette.seedFor(seedArt.value) >>> 0) % 40);

const top = computed(() => {
  const c = content.value;
  if (!c) return null;
  const song = c.songs[0];
  if (song) return { label: T.topSong, name: text.bot.labels.songTitle(song.title), sub: song.artists?.[0] ?? song.uploader ?? null };
  const b = c.summary.topBroadcast;
  return b ? { label: T.topBroadcast, name: text.bot.labels.songTitle(b.title), sub: null } : null;
});
const stats = computed(() => {
  const c = content.value;
  if (!c) return [];
  const labels = { heard: T.heard, plays: T.plays, genre: T.topGenre, days: T.days };
  const units = { hours: T.hours, minutes: T.minutes, times: T.times, days: T.dayUnit };
  return cardStats({ heardMs: c.summary.heardMs, plays: c.summary.plays, days: c.summary.days, genre: c.genre }, (key) => T.genres[key] ?? key).map((v) => ({ label: labels[v.kind], value: v.value, unit: v.unit ? units[v.unit] : "" }));
});
const lists = computed(() => {
  const c = content.value;
  if (!c) return [];
  return [...(c.songs.length ? [{ label: T.topSongs, names: c.songs.map((e) => text.bot.labels.songTitle(e.title)), arts: c.songs.map((e) => e.thumbnail ?? null), shape: "square" as const }] : []), ...(c.artists.length ? [{ label: T.topArtists, names: c.artists.map((e) => e.title ?? ""), arts: c.artists.map((e) => e.thumbnail ?? null), shape: "circle" as const }] : [])];
});
const personality = computed(() => {
  const p = content.value?.summary.personality;
  return p ? (T.personalities[p] ?? p) : null;
});
const layout = computed(() => {
  const c = content.value;
  return cardLayout({ songs: c?.songs.length ?? 0, artists: c?.artists.length ?? 0, hero: top.value !== null, orbit: arts.value.around.length, stats: stats.value.length, badge: personality.value !== null, brand: props.brand !== null });
});

const title = computed(() => T.title(props.scope, props.name, null));
const when = computed(() => {
  const p = props.period;
  return (p.kind === "month" ? T.month(p.y, p.m) : p.kind === "quarter" ? T.quarter(p.y, p.q) : T.year(p.y)).long;
});
const label = computed(() => [title.value, when.value, top.value ? `${top.value.label} ${top.value.name}` : "", ...stats.value.map((s) => `${s.label} ${s.value}${s.unit}`)].filter(Boolean).join(", "));

// 카드 px → 화면 길이
const u = (n: number) => `calc(var(--card-u) * ${n})`;
const box = (b: Box) => ({ left: u(b.x), top: u(b.y), width: u(b.w), height: u(b.h) });
// 글자 한 줄: 카드 그림은 기준선(y)에 놓으므로 줄 높이 1의 상자를 기준선까지의 거리만큼 올린다
const line = (l: CardLine, clip = true) => ({ left: u(l.x), top: u(l.y - l.size * BASELINE), width: u(l.w), fontSize: u(l.size), lineHeight: "1", ...(clip ? {} : { overflow: "hidden" }) });

const heroZoom = useArtZoom(() => arts.value.hero, true);
const washArt = computed(() => arts.value.hero ?? arts.value.around[0] ?? null);
const washBaked = ref<string | null>(null);
watch(
  washArt,
  async (url) => {
    washBaked.value = null;
    const baked = url ? await backdropOf(url, false, "card") : null;
    if (washArt.value === url) washBaked.value = baked;
  },
  { immediate: true },
);
const washImage = computed(() => {
  const side = Math.max(CARD.width, layout.value.wash) * 1.25;
  return { width: u(side), height: u(side), left: u((CARD.width - side) / 2), top: u((layout.value.wash - side) / 2), ...(washBaked.value ? {} : { filter: `blur(${u(CARD_WASH.blur)}) saturate(1.3)` }) };
});
const backdropPath = computed(() => pathOf(radiiOf(layout.value.backdrop.shape), layout.value.backdrop.box.w, turn.value));
const ringBox = (b: Box, ring: number) => ({ x: b.x - ring, y: b.y - ring, w: b.w + ring * 2, h: b.h + ring * 2 });
// 안쪽 글이 칸보다 넓으면 줄일 비율을 --fit 으로 둔다(칸 크기나 글이 바뀔 때마다)
const vFit: Directive<HTMLElement> = {
  mounted(el) {
    const fit = () => {
      const inner = el.firstElementChild as HTMLElement | null;
      if (!inner) return;
      el.style.setProperty("--fit", String(Math.min(1, el.clientWidth / Math.max(1, inner.offsetWidth))));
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

// 주변 그림이 날아오는 자리(자기 크기에 대한 %, 도): 카드 안 여기저기
const flyFrom = (i: number) => {
  const turnAt = (i * 137.5 * Math.PI) / 180;
  return { "--fx": `${Math.round(Math.cos(turnAt) * 120)}%`, "--fy": `${Math.round(Math.sin(turnAt) * 160 + 140)}%`, "--fr": `${(i % 2 ? 1 : -1) * (18 + i * 6)}deg` };
};
</script>

<style scoped>
/* 쪽에 data-in이 붙으면 --i 차례(80ms 간격)로 들어온다. 위치, 크기는 공간 기본 스프링, 투명도는 효과 */
.face-rise,
.face-pop,
.face-fly,
.face-hero,
.face-grow,
.face-fade {
  opacity: 0;
  transition:
    transform 560ms var(--ease-spring) calc(var(--i, 0) * 80ms),
    opacity 260ms var(--ease-effects) calc(var(--i, 0) * 80ms);
}
.face-rise {
  transform: translateY(calc(var(--card-u) * 36));
}
.face-pop {
  transform: scale(0.7);
  transition-timing-function: var(--ease-spring-fast), var(--ease-effects);
}
.face-hero {
  transform: scale(0.82);
  box-shadow: 0 calc(var(--card-u) * 24) calc(var(--card-u) * 64) rgb(0 0 0 / 0.28);
}
.face-grow {
  transform: scale(0.6) rotate(-20deg);
  transition-duration: 900ms, 400ms;
}
.face-fade {
  transition-duration: 0ms, 700ms;
}
/* 주변 그림: 흩어진 자리에서 크고 기울어진 채 나타났다가 제자리로 */
.face-fly {
  transform: translate(var(--fx), var(--fy)) rotate(var(--fr)) scale(1.3);
  transition-duration: 820ms, 260ms;
}
[data-in] .face-rise,
[data-in] .face-pop,
[data-in] .face-fly,
[data-in] .face-hero,
[data-in] .face-grow,
[data-in] .face-fade {
  opacity: 1;
  transform: none;
}
@media (prefers-reduced-motion: reduce) {
  .face-rise,
  .face-pop,
  .face-fly,
  .face-hero,
  .face-grow,
  .face-fade {
    transition-delay: 0s;
    transition-duration: 1ms, 200ms;
  }
}
</style>
