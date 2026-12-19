<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 카드(요약 한 장)를 화면에 그린 것. 배치는 rules/recap-card-layout이고, 내용(rules/recap-card-content)과
     색(rules/palette의 cardPaint)은 디스코드 /recap의 가로 이미지와 같다. 좌표는 카드 이미지의 px이고 카드 폭에 맞춰 줄인다(--card-u = 카드 폭 / 1080).
     play가 참이 되면 모인다: 배경 모양이 돌며 커지고, 머리와 기간이 올라오고, 받침판이 동그라미에서 쿠키로 바뀌며 돌아 들어오고, 1위 이미지가 가운데에서 열리고,
     주변 이미지가 날아와 앉고, 목록 패널이 아래에서 열리며 줄이 차례로 들어오고, 숫자가 굴러 올라간다. 보는 동안 배경 모양, 받침판, 주변 이미지가 천천히 움직이고
     이야기가 모두 멈추면(스테이지의 data-paused: 누르고 있거나 창이 열렸다) 함께 멈춘다 -->
<template>
  <div class="relative aspect-9/16 overflow-hidden rounded-[calc(var(--card-u)*56)] tabular-nums @container select-none" :style="vars" :data-play="play || undefined" role="img" :aria-label="label">
    <div class="absolute inset-0" aria-hidden="true">
      <!-- 배경: 배경색 위에 꾸밈 모양(가장자리에 걸쳐 잘린다. 돌면서 커지며 들어오고, 보는 동안 천천히 돈다) -->
      <div v-for="(one, i) in CARD_DECOR" :key="`d${i}`" class="face-spin absolute" :style="{ ...box({ x: one.cx - one.size / 2, y: one.cy - one.size / 2, w: one.size, h: one.size }), '--i': i }">
        <svg class="spin size-full" viewBox="0 0 100 100" :style="{ animationDuration: `${60 + i * 17}s`, animationDirection: i % 2 ? 'reverse' : 'normal' }"><path :d="pathOf(radiiOf(one.shape), 100, one.rotate)" :fill="paint.blobs[one.blob]" :fill-opacity="DECOR_ALPHA" /></svg>
      </div>

      <!-- 머리: 누구의 띠(채움)와 그 오른쪽 중간 집계(같은 크기의 윤곽 띠), 기간 한 줄 -->
      <div class="face-rise absolute flex items-center whitespace-nowrap" :style="{ left: u(layout.title.x), top: u(layout.title.y), height: u(layout.title.h), gap: u(layout.title.gap), '--i': 1 }">
        <p class="flex h-full items-center rounded-full font-round font-semibold" :style="{ maxWidth: u(layout.title.maxW), fontSize: u(layout.title.size), padding: `0 ${u(layout.title.h * 0.4)}`, background: 'var(--p-ink)', color: 'var(--p-field)' }">
          <span class="truncate">{{ title }}</span>
        </p>
        <span v-if="ongoing" class="flex h-full items-center rounded-full font-round font-semibold" :style="{ fontSize: u(layout.title.size), padding: `0 ${u(layout.title.h * 0.4)}`, boxShadow: `inset 0 0 0 ${u(CARD_OUTLINE)} var(--p-ink)`, color: 'var(--p-ink)' }">{{ T.ongoing }}</span>
      </div>
      <p class="face-rise absolute truncate font-round font-semibold" :style="{ ...line(layout.period), color: 'var(--p-display)', '--i': 2 }">{{ when }}</p>

      <!-- 1위 이미지: 쿠키 받침판(동그라미에서 바뀌며 돌아 들어온다) 위 정사각형 이미지(가운데에서 열린다) -->
      <template v-if="layout.hero">
        <div class="face-spin absolute" :style="{ ...box(layout.hero.plate.box), '--i': 4 }">
          <svg class="spin size-full overflow-visible" viewBox="0 0 100 100"><path :d="platePath" fill="var(--p-hot)" /></svg>
        </div>
        <div class="face-open absolute" :style="{ ...box(layout.hero.box), '--r': u(layout.hero.radius), '--i': 5 }">
          <div class="size-full overflow-hidden" :style="{ borderRadius: u(layout.hero.radius), background: 'var(--p-empty)', boxShadow: `0 ${u(HERO_SHADOW.y)} ${u(HERO_SHADOW.blur)} rgb(0 0 0 / ${HERO_SHADOW.alpha})` }">
            <!-- 큰 썸네일(카드 이미지와 같은 크기의 원본)로, 없으면 차례로 더 작은 썸네일(utils/big-art) -->
            <img v-if="heroSrc" :src="heroSrc" alt="" class="size-full object-cover" :style="{ transform: `scale(${heroZoom})` }" @load="noteArt($event, arts.hero)" @error="noteArt($event, arts.hero)" />
            <ShapedArt v-else shape="square" :icon-size="40" class="size-full" :style="emptyStyle" />
          </div>
        </div>
      </template>
      <!-- 주변 이미지: 배경색 테두리를 두른 모양(흩어진 자리에서 날아와 앉고, 보는 동안 둥실거린다) -->
      <div v-for="(one, i) in layout.orbit" :key="`o${i}`" class="face-fly absolute" :style="{ ...box(ringBox(one)), ...flyFrom(i), '--i': 6 + i }">
        <div class="bob size-full" :style="{ animationDelay: `${-i * 1.7}s` }">
          <!-- data-bone="cover": 공유 메뉴의 스켈레톤도 이 테두리로 아래 뼈대를 가린다 -->
          <svg data-bone="cover" class="absolute inset-0 size-full overflow-visible" :viewBox="`0 0 ${one.box.w + one.ring * 2} ${one.box.w + one.ring * 2}`"><path :d="ringPath(one)" fill="var(--p-field)" /></svg>
          <ShapedArt :src="arts.around[i]" :shape="one.shape" :rotate="one.rotate" measure class="absolute" :style="{ left: u(one.ring), top: u(one.ring), width: u(one.box.w), height: u(one.box.w) }" />
        </div>
      </div>
      <!-- 성향 배지(1위 이미지 아래 끝에 걸친다) -->
      <div v-if="layout.badge && personality" class="absolute flex justify-center" :style="{ left: u(layout.badge.cx), top: u(layout.badge.y), width: 0 }">
        <p class="face-pop flex shrink-0 items-center gap-[calc(var(--card-u)*12)] rounded-full font-round font-semibold whitespace-nowrap" :style="{ height: u(layout.badge.h), maxWidth: u(layout.badge.maxW), fontSize: u(layout.badge.size), padding: `0 ${u(36)}`, background: 'var(--p-ink)', color: 'var(--p-field)', '--i': 8 }">
          <span class="flex [&>.symbol]:text-[1.1em]!"><Icon name="headphones" /></span><span class="truncate">{{ personality }}</span>
        </p>
      </div>
      <!-- 1위 곡: 라벨 띠, 이름, 가수(가운데 정렬) -->
      <template v-if="layout.caption && top">
        <div class="absolute flex justify-center" :style="{ left: u(layout.caption.pill.x), top: u(layout.caption.pill.y), width: 0 }">
          <p class="face-pop flex shrink-0 items-center rounded-full font-round font-semibold whitespace-nowrap" :style="{ height: u(layout.caption.pill.h), fontSize: u(layout.caption.pill.size), padding: `0 ${u(layout.caption.pill.h * 0.4)}`, background: 'var(--p-paper)', color: 'var(--p-ink)', '--i': 9 }">{{ top.label }}</p>
        </div>
        <p class="face-rise absolute truncate text-center font-round font-semibold" :style="{ ...line(layout.caption.name), color: 'var(--p-ink)', '--i': 10 }">{{ top.name }}</p>
        <p v-if="top.sub" class="face-rise absolute truncate text-center font-medium" :style="{ ...line(layout.caption.sub), color: 'var(--p-ink)', '--i': 11 }">{{ top.sub }}</p>
      </template>

      <!-- 많이 들은 곡과 가수(패널이 하나씩 아래에서 위로 열리고, 줄이 차례로 들어온다) -->
      <template v-for="(at, c) in layout.lists" :key="`l${c}`">
        <div class="face-wipe absolute" :style="{ ...box(at.box), '--r': u(PANEL_RADIUS), borderRadius: u(PANEL_RADIUS), background: 'var(--p-panel)', '--i': 12 + c }"></div>
        <p class="face-slide absolute truncate font-round font-semibold" :style="{ ...line(at.label), color: 'var(--p-panel-soft)', '--i': 13 + c }">{{ lists[c]?.label }}</p>
        <template v-for="(row, r) in at.rows" :key="r">
          <p class="face-pop absolute font-round font-semibold" :style="{ ...line(row.rank), color: r === 0 ? 'var(--p-panel-hot)' : 'var(--p-panel-soft)', '--i': 14 + r }">{{ r + 1 }}</p>
          <div class="face-slide absolute" :style="{ ...box(row.art), '--i': 14 + r }">
            <ShapedArt :src="lists[c]?.arts[r] ?? null" :shape="lists[c]?.round ? 'circle' : 'square'" :icon-size="40" measure class="size-full" :style="emptyStyle" />
          </div>
          <p class="face-slide absolute truncate" :class="r === 0 ? 'font-round font-semibold' : 'font-medium'" :style="{ ...line(row.name), color: 'var(--p-on-panel)', '--i': 14 + r }">{{ lists[c]?.names[r] }}</p>
        </template>
      </template>

      <!-- 숫자 칸: 라벨, 큰 값(숫자는 굴러 올라간다, 칸을 넘치면 단위와 함께 줄인다), 오른쪽 아래 끝 덧붙임 -->
      <template v-for="(at, i) in layout.stats" :key="`s${i}`">
        <div class="face-pop absolute" :style="{ ...box(at.box), borderRadius: u(PANEL_RADIUS), background: 'var(--p-panel)', '--i': 19 + i }"></div>
        <p class="face-pop absolute truncate font-medium" :style="{ ...line(at.label), color: 'var(--p-panel-soft)', '--i': 19 + i }">{{ stats[i]?.label }}</p>
        <p v-fit class="face-pop absolute overflow-hidden whitespace-nowrap font-round font-semibold" :style="{ ...line(at.value, false), color: 'var(--p-on-panel)', '--i': 19 + i }">
          <span class="inline-flex items-baseline origin-bottom-left scale-(--fit)"
            ><StatValue :value="stats[i]?.value ?? ''" :play="play" /><span v-if="stats[i]?.unit" class="ml-[calc(var(--card-u)*10)]" :style="{ fontSize: u(at.value.size * UNIT_RATIO) }">{{ stats[i]?.unit }}</span></span
          >
        </p>
        <p v-if="stats[i]?.sub" class="face-pop absolute truncate text-right font-medium" :style="{ ...line(at.sub), color: 'var(--p-panel-soft)', '--i': 20 + i }">{{ stats[i]?.sub }}</p>
      </template>

      <!-- 서명: 봇 아바타와 이름 -->
      <template v-if="layout.footer && brand">
        <div class="face-pop absolute" :style="{ ...box(layout.footer.art), '--i': 22 }">
          <ShapedArt :src="brandArt" shape="circle" :icon-size="40" class="size-full" :style="emptyStyle" />
        </div>
        <p class="face-rise absolute truncate font-round font-semibold" :style="{ ...line(layout.footer.text), color: 'var(--p-ink)', '--i': 22 }">{{ T.signature(brand) }}</p>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, defineComponent, h, ref, watch, type Directive } from "vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import RollNumber from "./RollNumber.vue";
import { useArtZoom } from "../theme/art.ts";
import { bigArt, liveArt, noteArt, useShareArt } from "../utils/big-art.ts";
import { useStoryPalette } from "../composables/story-palette.ts";
import { useShapeMorph } from "../composables/shape-morph.ts";
import { brandSeed } from "../theme/theme.ts";
import { CARD_DECOR, CARD_OUTLINE, DECOR_ALPHA, HERO_SHADOW, cardLayout, type Box, type CardArt, type CardLine } from "../../../src/rules/recap-card-layout.ts";
import { cardArts, cardStats, recapCardContent, seedArtOf } from "../../../src/rules/recap-card-content.ts";
import { pathOf, radiiOf, type ShapeName } from "../../../src/rules/recap-shapes.ts";
import { TONE_OF_STYLE, type CardStyle } from "../../../src/rules/recap-look.ts";
import type { Recap } from "../../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { StoryScheme } from "../../../src/rules/palette.ts";
import { formatNumber } from "../utils/locale.ts";
import { text } from "../text/index.ts";
const T = text.bot.recapCard;

/**
 * recap: 리캡, scope: 서버 리캡(guild)인지 내 리캡(me)인지, name: 서버 이름, period: 기간, ongoing: 아직 끝나지 않은 기간,
 * style: 고른 배경, scheme: 리캡의 색 체계 변형, brand: 서명(봇 이름, 없으면 서명 생략), brandArt: 서명 옆 봇 아바타 주소, play: 참이 되면 모인다(거짓인 동안은 비어 있다)
 */
const props = withDefaults(defineProps<{ recap: Recap; scope: "guild" | "me"; name: string | null; period: RecapPeriod; ongoing: boolean; style: CardStyle; scheme: StoryScheme; brand: string | null; brandArt?: string | null; play?: boolean }>(), { brandArt: null, play: true });

/** 글자 상자의 위에서 기준선까지(글자 크기에 대한 비율). 카드 이미지는 기준선으로 놓으므로 상자를 이만큼 올린다 */
const BASELINE = 0.86;
/** 글줄 상자의 높이(글자 크기에 대한 비율). 1이면 한글의 위아래가 상자 밖으로 나가 overflow: hidden에 잘린다 */
const LINE = 1.3;
/** 목록 패널과 숫자 칸의 모서리 반지름(px), 큰 값 옆 단위의 크기(값 크기에 대한 비율). 카드 이미지(ui/recap-card)와 같다 */
const PANEL_RADIUS = 44;
const UNIT_RATIO = 0.42;

const content = computed(() => recapCardContent(props.recap));
const palette = useStoryPalette(() => brandSeed.value);

// 사라진 영상의 대체 이미지는 불러오지 못한 이미지처럼 null로 넘긴다(봇의 카드 이미지와 같다)
const songArts = computed(() => (content.value?.songs ?? []).map((e) => liveArt(e.thumbnail)));
const extraArts = computed(() => (content.value?.extraArts ?? []).map((a) => liveArt(a)));
const arts = computed(() => cardArts(songArts.value, extraArts.value, (content.value?.songs.length ?? 0) > 0));
const shareArt = useShareArt();
const heroSrc = computed(() => (arts.value.hero ? shareArt(bigArt(arts.value.hero, "large") ?? arts.value.hero) : null));
// 기준 색상은 카드 이미지와 같은 차례(곡 앨범 아트, 이어 다른 이미지 중 처음 있는 것)
const seedArt = computed(() => seedArtOf(songArts.value, extraArts.value));
const paint = computed(() => palette.cardPaintOf(seedArt.value, TONE_OF_STYLE[props.style], props.scheme));
const vars = computed(() => {
  const p = paint.value;
  return { "--card-u": "calc(100cqw / 1080)", "--p-field": p.field, "--p-ink": p.ink, "--p-display": p.display, "--p-hot": p.hot, "--p-on-hot": p.onHot, "--p-panel": p.panel, "--p-on-panel": p.onPanel, "--p-panel-soft": p.panelSoft, "--p-panel-hot": p.panelHot, "--p-paper": p.paper, "--p-empty": p.empty, background: p.field };
});
// 이미지가 없는 자리: 면과 음표(ShapedArt의 아이콘은 글자색, 면은 --art-under)
const emptyStyle = computed(() => ({ "--art-under": paint.value.empty, color: paint.value.emptyMark }));

const top = computed(() => {
  const c = content.value;
  if (!c) return null;
  const song = c.songs[0];
  if (song) return { label: T.lead(props.period.kind, "song"), name: text.bot.labels.songTitle(song.title), sub: song.artists?.[0] ?? song.uploader ?? null };
  const lead = c.lead;
  if (!lead) return null;
  if (lead.kind === "artist") return { label: T.lead(props.period.kind, "artist"), name: lead.entry.title ?? "", sub: null };
  return { label: T.lead(props.period.kind, lead.kind), name: text.bot.labels.songTitle(lead.entry.title), sub: lead.kind === "song" ? (lead.entry.artists?.[0] ?? lead.entry.uploader ?? null) : null };
});
const stats = computed(() => {
  const c = content.value;
  if (!c) return [];
  const labels = { heard: T.heard, genre: T.topGenre, plays: T.plays };
  return cardStats({ heardMs: c.summary.heardMs, plays: c.summary.plays, days: c.summary.days, genre: c.genre, genrePlays: c.genrePlays }, (key) => T.genres[key] ?? key).map((v) => {
    const sub = !v.sub ? "" : v.sub.kind === "duration" ? T.duration(v.sub.days, v.sub.hours, v.sub.minutes) : v.sub.kind === "times" ? T.times(formatNumber(v.sub.count)) : T.days(v.sub.count);
    return { label: labels[v.kind], value: v.value, unit: v.times ? T.times("") : "", sub };
  });
});
const lists = computed(() => {
  const c = content.value;
  if (!c) return [];
  return [...(c.songs.length ? [{ label: T.topSongs, names: c.songs.map((e) => text.bot.labels.songTitle(e.title)), arts: c.songs.map((e) => e.thumbnail ?? null), round: false }] : []), ...(c.artists.length ? [{ label: T.topArtists, names: c.artists.map((e) => e.title ?? ""), arts: c.artists.map((e) => e.thumbnail ?? null), round: true }] : [])];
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
  return p.kind === "month" ? T.month(p.y, p.m) : p.kind === "quarter" ? T.quarter(p.y, p.q) : T.year(p.y);
});
const label = computed(() => [title.value, when.value, top.value ? `${top.value.label} ${top.value.name}` : "", ...stats.value.map((s) => `${s.label} ${s.value}${s.unit}`)].filter(Boolean).join(", "));

// 카드 px → 화면 길이
const u = (n: number) => `calc(var(--card-u) * ${n})`;
const box = (b: Box) => ({ left: u(b.x), top: u(b.y), width: u(b.w), height: u(b.h) });
// 글자 한 줄: 카드 이미지는 기준선(y)에 놓으므로 기준선이 같은 자리에 오게 상자를 올린다. 상자 높이는 LINE 배(글자의 위아래가 잘리지 않게), 가운데 정렬이면 x가 가운데, 오른쪽 정렬이면 x가 오른쪽 끝
const line = (l: CardLine, clip = true) => ({ left: u(l.center ? l.x - l.w / 2 : l.end ? l.x - l.w : l.x), top: u(l.y - l.size * (BASELINE + (LINE - 1) / 2)), width: u(l.w), fontSize: u(l.size), lineHeight: String(LINE), ...(clip ? {} : { overflow: "hidden" }) });

const heroZoom = useArtZoom(() => arts.value.hero, true);
// 받침판: 모이기 전에는 동그라미, play가 참이 되면 쿠키로 바뀐다
const plateShape = ref<ShapeName>(props.play ? "cookie12" : "circle");
watch(
  () => props.play,
  (on) => (plateShape.value = on ? "cookie12" : "circle"),
);
const platePath = useShapeMorph(plateShape, ref(layout.value.hero?.plate.rotate ?? 0));
const ringBox = (one: CardArt) => ({ x: one.box.x - one.ring, y: one.box.y - one.ring, w: one.box.w + one.ring * 2, h: one.box.h + one.ring * 2 });
const ringPath = (one: CardArt) => pathOf(radiiOf(one.shape), one.box.w + one.ring * 2, one.rotate);

// 숫자 값: 숫자면 굴러 올라가고(RollNumber), 장르 이름처럼 숫자가 아니면 그대로 둔다
const StatValue = defineComponent({
  props: { value: { type: String, required: true }, play: { type: Boolean, required: true } },
  setup(p) {
    return () => {
      const n = Number(p.value.replaceAll(",", ""));
      if (!p.value || Number.isNaN(n)) return h("span", p.value);
      return h(RollNumber, { value: n, decimals: p.value.split(".")[1]?.length ?? 0, ms: 1100, run: p.play });
    };
  },
});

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

// 주변 이미지가 날아오는 자리(자기 크기에 대한 %, 도): 카드 안 여기저기
const flyFrom = (i: number) => {
  const turnAt = (i * 137.5 * Math.PI) / 180;
  return { "--fx": `${Math.round(Math.cos(turnAt) * 120)}%`, "--fy": `${Math.round(Math.sin(turnAt) * 160 + 140)}%`, "--fr": `${(i % 2 ? 1 : -1) * (18 + i * 6)}deg` };
};
</script>

<style scoped>
/* play가 참이 되면 --i 차례(80ms 간격)로 들어온다. 위치, 크기, 회전은 공간 스프링, 투명도는 효과 */
.face-rise,
.face-pop,
.face-fly,
.face-spin,
.face-open,
.face-wipe,
.face-slide {
  opacity: 0;
  transition:
    transform 560ms var(--ease-spring) calc(var(--i, 0) * 80ms),
    opacity 260ms var(--ease-effects) calc(var(--i, 0) * 80ms);
}
.face-rise {
  transform: translateY(calc(var(--card-u) * 36));
}
.face-pop {
  transform: scale(0.5);
  transition-timing-function: var(--ease-spring-fast), var(--ease-effects);
}
/* 배경 모양, 받침판: 작게 돌며 들어온다 */
.face-spin {
  transform: rotate(-160deg) scale(0.3);
  transition-duration: 1000ms, 300ms;
}
/* 1위 이미지: 가운데에서 열린다. 다 열린 자르기는 상자보다 넓어 그림자가 잘리지 않는다 */
.face-open {
  transform: scale(0.85);
  clip-path: inset(50% round var(--r));
  transition:
    transform 700ms var(--ease-spring) calc(var(--i) * 80ms),
    clip-path 700ms var(--ease-spring) calc(var(--i) * 80ms),
    opacity 200ms var(--ease-effects) calc(var(--i) * 80ms);
}
/* 목록 패널: 아래에서 위로 열린다 */
.face-wipe {
  clip-path: inset(100% 0 0 0 round var(--r));
  transition:
    clip-path 700ms var(--ease-spring) calc(var(--i) * 80ms),
    opacity 200ms var(--ease-effects) calc(var(--i) * 80ms);
}
.face-slide {
  transform: translateX(calc(var(--card-u) * -48));
}
/* 주변 이미지: 흩어진 자리에서 크고 기울어진 채 나타났다가 제자리로 */
.face-fly {
  transform: translate(var(--fx), var(--fy)) rotate(var(--fr)) scale(1.3);
  transition-duration: 820ms, 260ms;
}
[data-play] .face-rise,
[data-play] .face-pop,
[data-play] .face-fly,
[data-play] .face-spin,
[data-play] .face-open,
[data-play] .face-slide {
  opacity: 1;
  transform: none;
}
[data-play] .face-open {
  clip-path: inset(-25% round var(--r));
}
[data-play] .face-wipe {
  opacity: 1;
  clip-path: inset(0 round var(--r));
}

/* 보는 동안의 움직임(모인 뒤부터). 몇 번 돌고 제자리(공유 이미지와 같은 모습)에서 서고, 이야기를 멈추면 함께 멈춘다.
   끝 페이지는 저절로 넘어가지 않아 끝없이 돌리면 열어 둔 동안 내내 그린다 */
[data-play] .spin {
  animation: spin 48s linear 1.6s 2;
}
[data-play] .bob {
  animation: bob 3.6s ease-in-out 1.6s 20 alternate;
}
[data-paused] .spin,
[data-paused] .bob {
  animation-play-state: paused;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@keyframes bob {
  to {
    transform: translateY(calc(var(--card-u) * -14));
  }
}
@media (prefers-reduced-motion: reduce) {
  .face-rise,
  .face-pop,
  .face-fly,
  .face-spin,
  .face-open,
  .face-wipe,
  .face-slide {
    transition-delay: 0s;
    transition-duration: 1ms, 200ms;
  }
  .spin,
  .bob {
    animation: none;
  }
}
</style>
