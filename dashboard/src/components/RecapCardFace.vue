<!-- 리캡 카드(요약 한 장)를 화면에 그린 것. 봇이 그리는 카드 그림(ui/recap-card)과 같은 배치(rules/recap-card-layout), 같은 내용(rules/recap-card-content),
     같은 색(rules/palette의 cardPaint)이라 멈춘 모습이 공유한 그림과 같다. 좌표는 카드 그림의 px이고 카드 폭에 맞춰 줄인다(--card-u = 카드 폭 / 1080).
     play가 참이 되면 모인다: 번지는 색이 퍼지고, 기간 글자가 한 자씩 떨어져 박히고, 받침판이 동그라미에서 쿠키로 바뀌며 돌아 들어오고, 1위 그림이 가운데에서 열리고,
     주변 그림이 날아와 앉고, 목록 블록이 아래에서 열리며 줄이 차례로 들어오고, 숫자가 굴러 올라간다. 보는 동안 번지는 색, 받침판, 주변 그림, 해 모양이 천천히 움직이고
     이야기를 멈추면(무대의 data-paused) 함께 멈춘다 -->
<template>
  <div class="relative aspect-9/16 overflow-hidden rounded-[calc(var(--card-u)*56)] tabular-nums [container-type:inline-size] select-none" :style="vars" :data-play="play || undefined" role="img" :aria-label="label">
    <div class="absolute inset-0" aria-hidden="true">
      <!-- 바탕: 바탕색 위에 번지는 색 셋(카드 그림의 방사형 그라데이션과 같은 자리, 같은 반지름) -->
      <div v-for="(b, i) in CARD_BLOBS" :key="`b${i}`" class="face-blob absolute" :style="{ ...box({ x: b.cx - b.r, y: b.cy - b.r, w: b.r * 2, h: b.r * 2 }), '--i': i }">
        <div class="drift size-full" :style="{ background: `radial-gradient(circle closest-side, ${paint.blobs[i]} 0, ${paint.blobs[i]}00 100%)`, ...DRIFT[i] }"></div>
      </div>

      <!-- 머리: 누구의 리캡(채운 띠)과 그 옆의 연도, 서명(윤곽 띠) -->
      <div class="face-rise absolute flex items-center whitespace-nowrap" :style="{ left: u(layout.title.x), top: u(layout.title.y), height: u(layout.title.h), gap: u(layout.period.gap), '--i': 1 }">
        <p class="flex h-full items-center rounded-full font-round font-semibold" :style="{ maxWidth: u(layout.title.maxW), fontSize: u(layout.title.size), padding: `0 ${u(layout.title.h * 0.4)}`, background: 'var(--p-ink)', color: 'var(--p-field)' }">
          <span class="truncate">{{ title }}</span>
        </p>
        <span v-if="when.kicker" class="font-round font-semibold" :style="{ fontSize: u(layout.period.kicker.size), color: 'var(--p-ink)' }">{{ when.kicker }}</span>
      </div>
      <p v-if="layout.brand && brand" class="face-rise absolute flex items-center gap-[calc(var(--card-u)*8)] rounded-full font-round font-semibold whitespace-nowrap" :style="{ ...tape(layout.brand), boxShadow: `inset 0 0 0 ${u(CARD_OUTLINE)} var(--p-ink)`, color: 'var(--p-ink)', '--i': 2 }">
        <span class="flex [&>.symbol]:[font-size:1.1em]!"><Icon name="music_note" /></span><span class="truncate">{{ brand }}</span>
      </p>

      <!-- 기간: 거대한 글자(한 자씩 떨어져 박힌다. 칸을 넘으면 줄인다), 진행 중이면 그 오른쪽, 글자 높이의 가운데에 윤곽 띠 -->
      <p v-fit class="absolute whitespace-nowrap font-round font-semibold" :style="{ left: u(layout.period.x), top: u(layout.period.y - layout.period.size * BASELINE), width: u(CARD.width - CARD.pad - layout.period.x), fontSize: u(layout.period.size), lineHeight: '1', color: 'var(--p-display)' }">
        <span class="inline-flex origin-bottom-left scale-(--fit) items-center gap-[calc(var(--card-u)*28)]">
          <span
            ><span v-for="(ch, g) in [...when.short]" :key="g" class="face-slam inline-block whitespace-pre" :style="{ '--i': 3, '--g': g }">{{ ch }}</span></span
          >
          <span v-if="ongoing" class="face-pop rounded-full font-medium leading-none" :style="{ fontSize: u(layout.period.ongoing), padding: `${u(9)} ${u(20)}`, boxShadow: `inset 0 0 0 ${u(CARD_OUTLINE)} var(--p-ink)`, color: 'var(--p-ink)', '--i': 4 }">{{ T.ongoing }}</span>
        </span>
      </p>

      <!-- 1위 그림: 쿠키 받침판(동그라미에서 바뀌며 돌아 들어온다) 위 정사각형 그림(가운데에서 열린다) -->
      <template v-if="layout.hero">
        <div class="face-spin absolute" :style="{ ...box(layout.hero.plate.box), '--i': 4 }">
          <svg class="spin size-full overflow-visible" viewBox="0 0 100 100"><path :d="platePath" fill="var(--p-hot)" /></svg>
        </div>
        <div class="face-open absolute" :style="{ ...box(layout.hero.box), '--r': u(layout.hero.radius), '--i': 5 }">
          <div class="size-full overflow-hidden" :style="{ borderRadius: u(layout.hero.radius), background: 'var(--p-empty)', boxShadow: `0 ${u(HERO_SHADOW.y)} ${u(HERO_SHADOW.blur)} rgb(0 0 0 / ${HERO_SHADOW.alpha})` }">
            <!-- 큰 썸네일(카드 그림과 같은 크기의 원본)로, 없으면 차례로 더 작은 썸네일(utils/big-art) -->
            <img v-if="arts.hero" :src="bigArt(arts.hero, 'large') ?? arts.hero" alt="" class="size-full object-cover" :style="{ transform: `scale(${heroZoom})` }" @load="noteArt($event, arts.hero)" @error="noteArt($event, arts.hero)" />
            <ShapedArt v-else shape="square" :icon-size="40" class="size-full" :style="emptyStyle" />
          </div>
        </div>
      </template>
      <!-- 주변 그림: 바탕색 테두리를 두른 모양(흩어진 자리에서 날아와 앉고, 보는 동안 둥실거린다) -->
      <div v-for="(one, i) in layout.orbit" :key="`o${i}`" class="face-fly absolute" :style="{ ...box(ringBox(one)), ...flyFrom(i), '--i': 6 + i }">
        <div class="bob size-full" :style="{ animationDelay: `${-i * 1.7}s` }">
          <svg class="absolute inset-0 size-full overflow-visible" :viewBox="`0 0 ${one.box.w + one.ring * 2} ${one.box.w + one.ring * 2}`"><path :d="ringPath(one)" fill="var(--p-field)" /></svg>
          <ShapedArt :src="arts.around[i]" :shape="one.shape" :rotate="one.rotate" measure class="absolute" :style="{ left: u(one.ring), top: u(one.ring), width: u(one.box.w), height: u(one.box.w) }" />
        </div>
      </div>
      <!-- 성향 배지(1위 그림 아래 끝에 걸친다) -->
      <div v-if="layout.badge && personality" class="absolute flex justify-center" :style="{ left: u(layout.badge.cx), top: u(layout.badge.y), width: 0 }">
        <p class="face-pop flex shrink-0 items-center gap-[calc(var(--card-u)*12)] rounded-full font-round font-semibold whitespace-nowrap" :style="{ height: u(layout.badge.h), maxWidth: u(layout.badge.maxW), fontSize: u(layout.badge.size), padding: `0 ${u(36)}`, background: 'var(--p-ink)', color: 'var(--p-field)', '--i': 8 }">
          <span class="flex [&>.symbol]:[font-size:1.1em]!"><Icon name="headphones" /></span><span class="truncate">{{ personality }}</span>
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

      <!-- 많이 들은 곡과 가수(블록이 아래에서 열리고, 줄이 차례로 들어온다) -->
      <div v-if="layout.panel" class="face-wipe absolute" :style="{ ...box(layout.panel.box), '--r': u(layout.panel.radius), borderRadius: u(layout.panel.radius), background: 'var(--p-panel)', '--i': 12 }"></div>
      <template v-for="(at, c) in layout.lists" :key="c">
        <p class="face-slide absolute truncate font-round font-semibold" :style="{ ...line(at.label), color: 'var(--p-panel-soft)', '--i': 13 }">{{ lists[c]?.label }}</p>
        <template v-for="(row, r) in at.rows" :key="r">
          <p class="face-pop absolute font-round font-semibold" :style="{ ...line(row.rank), color: r === 0 ? 'var(--p-panel-hot)' : 'var(--p-panel-soft)', '--i': 14 + r }">{{ r + 1 }}</p>
          <div class="face-slide absolute" :style="{ ...box(row.art), '--i': 14 + r }">
            <ShapedArt :src="lists[c]?.arts[r] ?? null" :shape="lists[c]?.round ? 'circle' : 'square'" :icon-size="40" measure class="size-full" :style="emptyStyle" />
          </div>
          <p class="face-slide absolute truncate" :class="r === 0 ? 'font-round font-semibold' : 'font-medium'" :style="{ ...line(row.name), color: 'var(--p-on-panel)', '--i': 14 + r }">{{ lists[c]?.names[r] }}</p>
        </template>
      </template>

      <!-- 숫자: 들은 시간은 해 모양(돌며 들어오고 보는 동안 천천히 돈다), 나머지는 칸. 값은 굴러 올라간다 -->
      <template v-for="(at, i) in layout.stats" :key="`s${i}`">
        <div v-if="at.burst" class="absolute" :style="box(at.box)">
          <div class="face-spin size-full" :style="{ '--i': 19 }">
            <svg class="spin size-full overflow-visible" viewBox="0 0 100 100"><path :d="burstPath" fill="var(--p-hot)" /></svg>
          </div>
          <p class="face-pop absolute truncate text-center font-medium" :style="{ ...line(inBox(at.label, at.box)), color: 'var(--p-on-hot)', '--i': 20 }">{{ stats[i]?.label }}</p>
          <!-- 값이 칸보다 넓어도 가운데에 두고(flex) 줄여서 보여 준다(글자 상자 기준 가운데 정렬은 넘치면 오른쪽으로 밀려 잘린다) -->
          <p v-fit class="face-pop absolute flex justify-center font-round font-semibold whitespace-nowrap" :style="{ ...line(inBox(at.value, at.box)), overflow: 'visible', color: 'var(--p-on-hot)', '--i': 20 }">
            <span class="inline-block shrink-0 origin-bottom scale-(--fit)"><StatValue :value="stats[i]?.value ?? ''" :play="play" /></span>
          </p>
          <p v-if="stats[i]?.unit" class="face-pop absolute truncate text-center font-round font-semibold" :style="{ ...line(inBox(at.unit, at.box)), color: 'var(--p-on-hot)', '--i': 20 }">{{ stats[i]?.unit }}</p>
        </div>
        <template v-else>
          <div class="face-pop absolute" :style="{ ...box(at.box), borderRadius: u(Math.min(44, at.box.h / 2)), background: 'var(--p-paper)', '--i': 20 + i }"></div>
          <p class="face-pop absolute truncate font-medium" :style="{ ...line(at.label), color: 'var(--p-ink)', '--i': 20 + i }">{{ stats[i]?.label }}</p>
          <!-- 값과 단위는 오른쪽 끝에 붙고, 칸을 넘으면 둘 다 같은 비율로 줄인다(카드 그림과 같다) -->
          <p v-fit class="face-pop absolute flex justify-end whitespace-nowrap font-round font-semibold" :style="{ ...line(at.value, false), color: 'var(--p-ink)', '--i': 20 + i }">
            <span class="inline-flex shrink-0 items-baseline origin-bottom-right scale-(--fit)"
              ><StatValue :value="stats[i]?.value ?? ''" :play="play" /><span v-if="stats[i]?.unit" class="ml-[calc(var(--card-u)*8)]" :style="{ fontSize: u(at.unit.size) }">{{ stats[i]?.unit }}</span></span
            >
          </p>
        </template>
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
import { bigArt, noteArt } from "../utils/big-art.ts";
import { useStoryPalette } from "../composables/story-palette.ts";
import { useShapeMorph } from "../composables/shape-morph.ts";
import { brandSeed } from "../theme/theme.ts";
import { CARD, CARD_BLOBS, CARD_OUTLINE, HERO_SHADOW, cardLayout, type Box, type CardArt, type CardLine, type CardTape } from "../../../src/rules/recap-card-layout.ts";
import { cardArts, cardStats, recapCardContent, seedArtOf } from "../../../src/rules/recap-card-content.ts";
import { pathOf, radiiOf, type ShapeName } from "../../../src/rules/recap-shapes.ts";
import { TONE_OF_STYLE, type CardStyle } from "../../../src/rules/recap-look.ts";
import type { Recap } from "../../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { StoryScheme } from "../../../src/rules/palette.ts";
import { text } from "../text/index.ts";
const T = text.bot.recapCard;

/**
 * recap: 리캡, scope: 서버 리캡(guild)인지 내 리캡(me)인지, name: 서버 이름, period: 기간, ongoing: 아직 끝나지 않은 기간,
 * style: 고른 바탕, scheme: 리캡의 색 체계 변형, brand: 서명(봇 이름, 없으면 서명 생략), play: 참이 되면 모인다(거짓인 동안은 비어 있다)
 */
const props = withDefaults(defineProps<{ recap: Recap; scope: "guild" | "me"; name: string | null; period: RecapPeriod; ongoing: boolean; style: CardStyle; scheme: StoryScheme; brand: string | null; play?: boolean }>(), { play: true });

/** 글자 상자의 위에서 기준선까지(글자 크기에 대한 비율). 카드 그림은 기준선으로 놓으므로 상자를 이만큼 올린다 */
const BASELINE = 0.86;
/** 글줄 상자의 높이(글자 크기에 대한 비율). 1이면 한글의 위아래가 상자 밖으로 나가 overflow: hidden에 잘린다 */
const LINE = 1.3;
/** 번지는 색이 보는 동안 움직이는 범위(자기 크기에 대한 %)와 한 번 움직이는 시간 */
const DRIFT = [
  { "--dx": "-8%", "--dy": "6%", "--drift": "13s" },
  { "--dx": "10%", "--dy": "-5%", "--drift": "17s" },
  { "--dx": "-6%", "--dy": "-9%", "--drift": "11s" },
];

const content = computed(() => recapCardContent(props.recap));
const palette = useStoryPalette(() => brandSeed.value);

const songArts = computed(() => (content.value?.songs ?? []).map((e) => e.thumbnail ?? null));
const arts = computed(() => cardArts(songArts.value, content.value?.extraArts ?? [], (content.value?.songs.length ?? 0) > 0));
// 색의 씨앗은 카드 그림과 같은 차례(곡 그림, 이어 다른 그림 중 처음 있는 것)
const seedArt = computed(() => seedArtOf(songArts.value, content.value?.extraArts ?? []));
const paint = computed(() => palette.cardPaintOf(seedArt.value, TONE_OF_STYLE[props.style], props.scheme));
const vars = computed(() => {
  const p = paint.value;
  return { "--card-u": "calc(100cqw / 1080)", "--p-field": p.field, "--p-ink": p.ink, "--p-display": p.display, "--p-hot": p.hot, "--p-on-hot": p.onHot, "--p-panel": p.panel, "--p-on-panel": p.onPanel, "--p-panel-soft": p.panelSoft, "--p-panel-hot": p.panelHot, "--p-paper": p.paper, "--p-empty": p.empty, background: p.field };
});
// 그림이 없는 자리: 면과 음표(ShapedArt의 아이콘은 글자색, 면은 --art-under)
const emptyStyle = computed(() => ({ "--art-under": paint.value.empty, color: paint.value.emptyMark }));

const top = computed(() => {
  const c = content.value;
  if (!c) return null;
  const song = c.songs[0];
  if (song) return { label: T.topSong, name: text.bot.labels.songTitle(song.title), sub: song.artists?.[0] ?? song.uploader ?? null };
  const lead = c.lead;
  if (!lead) return null;
  if (lead.kind === "artist") return { label: T.topArtist, name: lead.entry.title ?? "", sub: null };
  return { label: lead.kind === "song" ? T.topSong : T.topBroadcast, name: text.bot.labels.songTitle(lead.entry.title), sub: lead.kind === "song" ? (lead.entry.artists?.[0] ?? lead.entry.uploader ?? null) : null };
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
const label = computed(() => [title.value, when.value.long, top.value ? `${top.value.label} ${top.value.name}` : "", ...stats.value.map((s) => `${s.label} ${s.value}${s.unit}`)].filter(Boolean).join(", "));

// 카드 px → 화면 길이
const u = (n: number) => `calc(var(--card-u) * ${n})`;
const box = (b: Box) => ({ left: u(b.x), top: u(b.y), width: u(b.w), height: u(b.h) });
// 글자 한 줄: 카드 그림은 기준선(y)에 놓으므로 기준선이 같은 자리에 오게 상자를 올린다. 상자 높이는 LINE 배(글자의 위아래가 잘리지 않게), 가운데 정렬이면 x가 가운데, 오른쪽 정렬이면 x가 오른쪽 끝
const line = (l: CardLine, clip = true) => ({ left: u(l.center ? l.x - l.w / 2 : l.end ? l.x - l.w : l.x), top: u(l.y - l.size * (BASELINE + (LINE - 1) / 2)), width: u(l.w), fontSize: u(l.size), lineHeight: String(LINE), ...(clip ? {} : { overflow: "hidden" }) });
// 띠(알약): 폭은 글자 길이에 맞추고 maxW에서 자른다. right면 x가 오른쪽 끝
const tape = (t: CardTape) => ({ ...(t.right ? { right: u(CARD.width - t.x) } : { left: u(t.x) }), top: u(t.y), height: u(t.h), maxWidth: u(t.maxW), fontSize: u(t.size), padding: `0 ${u(t.h * 0.4)}` });
// 모양 안의 글자 줄: 카드 좌표를 모양 상자 기준으로 옮긴다
const inBox = (l: CardLine, b: Box): CardLine => ({ ...l, x: l.x - b.x, y: l.y - b.y });

const heroZoom = useArtZoom(() => arts.value.hero, true);
// 받침판: 모이기 전에는 동그라미, play가 참이 되면 쿠키로 바뀐다
const plateShape = ref<ShapeName>(props.play ? "cookie12" : "circle");
watch(
  () => props.play,
  (on) => (plateShape.value = on ? "cookie12" : "circle"),
);
const platePath = useShapeMorph(plateShape, ref(layout.value.hero?.plate.rotate ?? 0));
const burstPath = computed(() => pathOf(radiiOf("sunny"), 100, layout.value.stats[0]?.rotate ?? 0));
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

// 주변 그림이 날아오는 자리(자기 크기에 대한 %, 도): 카드 안 여기저기
const flyFrom = (i: number) => {
  const turnAt = (i * 137.5 * Math.PI) / 180;
  return { "--fx": `${Math.round(Math.cos(turnAt) * 120)}%`, "--fy": `${Math.round(Math.sin(turnAt) * 160 + 140)}%`, "--fr": `${(i % 2 ? 1 : -1) * (18 + i * 6)}deg` };
};
</script>

<style scoped>
/* play가 참이 되면 --i 차례(80ms 간격)로 들어온다. 위치, 크기, 회전은 공간 스프링, 투명도는 효과 */
.face-blob,
.face-rise,
.face-pop,
.face-fly,
.face-slam,
.face-spin,
.face-open,
.face-wipe,
.face-slide {
  opacity: 0;
  transition:
    transform 560ms var(--ease-spring) calc(var(--i, 0) * 80ms),
    opacity 260ms var(--ease-effects) calc(var(--i, 0) * 80ms);
}
/* 번지는 색: 작게 모여 있다가 퍼진다 */
.face-blob {
  transform: scale(0.3);
  transition-duration: 1400ms, 900ms;
}
.face-rise {
  transform: translateY(calc(var(--card-u) * 36));
}
.face-pop {
  transform: scale(0.5);
  transition-timing-function: var(--ease-spring-fast), var(--ease-effects);
}
/* 기간 글자: 한 자씩 크게 떨어져 박힌다 */
.face-slam {
  transform: translateY(-40%) scale(1.8);
  transition-delay: calc(var(--i) * 80ms + var(--g) * 90ms);
  transition-timing-function: var(--ease-spring-fast), var(--ease-effects);
}
/* 받침판, 해 모양: 작게 돌며 들어온다 */
.face-spin {
  transform: rotate(-160deg) scale(0.3);
  transition-duration: 1000ms, 300ms;
}
/* 1위 그림: 가운데에서 열린다. 다 열린 자르기는 상자보다 넓어 그림자가 잘리지 않는다 */
.face-open {
  transform: scale(0.85);
  clip-path: inset(50% round var(--r));
  transition:
    transform 700ms var(--ease-spring) calc(var(--i) * 80ms),
    clip-path 700ms var(--ease-spring) calc(var(--i) * 80ms),
    opacity 200ms var(--ease-effects) calc(var(--i) * 80ms);
}
/* 목록 블록: 아래에서 위로 열린다 */
.face-wipe {
  clip-path: inset(100% 0 0 0 round var(--r));
  transition:
    clip-path 700ms var(--ease-spring) calc(var(--i) * 80ms),
    opacity 200ms var(--ease-effects) calc(var(--i) * 80ms);
}
.face-slide {
  transform: translateX(calc(var(--card-u) * -48));
}
/* 주변 그림: 흩어진 자리에서 크고 기울어진 채 나타났다가 제자리로 */
.face-fly {
  transform: translate(var(--fx), var(--fy)) rotate(var(--fr)) scale(1.3);
  transition-duration: 820ms, 260ms;
}
[data-play] .face-blob,
[data-play] .face-rise,
[data-play] .face-pop,
[data-play] .face-fly,
[data-play] .face-slam,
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

/* 보는 동안의 움직임(모인 뒤부터). 몇 번 돌고 제자리(공유 그림과 같은 모습)에서 서고, 이야기를 멈추면 함께 멈춘다.
   끝 쪽은 저절로 넘어가지 않아 끝없이 돌리면 열어 둔 동안 내내 그린다 */
[data-play] .drift {
  animation: drift var(--drift) ease-in-out 1.4s 6 alternate;
}
[data-play] .spin {
  animation: spin 48s linear 1.6s 2;
}
[data-play] .bob {
  animation: bob 3.6s ease-in-out 1.6s 20 alternate;
}
[data-paused] .drift,
[data-paused] .spin,
[data-paused] .bob {
  animation-play-state: paused;
}
@keyframes drift {
  to {
    transform: translate(var(--dx), var(--dy)) scale(1.08);
  }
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
  .face-blob,
  .face-rise,
  .face-pop,
  .face-fly,
  .face-slam,
  .face-spin,
  .face-open,
  .face-wipe,
  .face-slide {
    transition-delay: 0s;
    transition-duration: 1ms, 200ms;
  }
  .drift,
  .spin,
  .bob {
    animation: none;
  }
}
</style>
