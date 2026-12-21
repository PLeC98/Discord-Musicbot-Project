<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 새 리캡 배너: 서버 목록 위. 그 기간의 내 리캡과 내가 들은 서버 리캡으로 가는 버튼, 닫으면 그 기간에는 다시 띄우지 않는다.
       오른쪽 위에 알림 설정(설정의 알림 탭)과 닫기. 제목과 버튼이 한 줄에 들면 제목 옆에, 안 들면(좁은 화면, 긴 문장의 언어) 제목 아래에 버튼을 둔다.
       버튼은 서버 MAX_GUILDS 곳, 두 줄까지. 나머지는 "외 N곳" 드롭다운으로 모은다(긴 목록이라 메뉴가 아니라 드롭다운 목록: 6.5행까지 보이고 많으면 검색).
       배지 뒤의 큰 모양과 위아래 가장자리에 걸친 모양은 리캡 이야기의 모양을 옮긴 장식이다. 가장자리 모양은 천천히 돈다(design.md 4.4의 예외). 좁으면 배지만 빼고 장식은 남긴다 -->
  <CollapseTransition>
    <div v-if="banner" class="pb-(--gap-in)">
      <section ref="sectionEl" class="relative overflow-hidden rounded-(--r-window) bg-primary-container text-on-primary-container @container/banner" :aria-label="title">
        <svg viewBox="0 0 100 100" class="pointer-events-none absolute -left-6 -top-6 size-32 text-primary/15" aria-hidden="true"><path :d="SUNNY" class="fill-current" /></svg>
        <!-- 위아래 가장자리에 걸친 모양들. 폭에 따라 수를 정하고 자리, 크기, 모양, 위아래를 칸마다 조금씩 바꾼다(기간 키를 시드로 해 같은 기간에는 늘 같다) -->
        <svg v-for="(one, i) in decor" :key="i" viewBox="0 0 100 100" class="decor-spin pointer-events-none absolute text-primary/20" :style="one.style" aria-hidden="true"><path :d="one.d" class="fill-current" /></svg>

        <div class="relative flex gap-4 p-4 pr-20" :class="inline ? 'items-center' : 'items-start'">
          <span class="relative size-12 shrink-0 hidden @md/banner:flex items-center justify-center text-on-primary">
            <svg viewBox="0 0 100 100" class="absolute inset-0 size-full text-primary" aria-hidden="true"><path :d="COOKIE" class="fill-current" /></svg>
            <Icon name="music_history" :size="24" class="relative" />
          </span>
          <div ref="contentEl" class="min-w-0 flex-1 flex" :class="inline ? 'flex-row items-center gap-4' : 'flex-col gap-3'">
            <p class="text-base @md/banner:text-lg font-round font-semibold" :class="inline ? 'flex-1' : 'pt-1 @md/banner:pt-2.5'">{{ title }}</p>
            <div class="flex flex-wrap gap-2" :class="inline && 'justify-end'">
              <router-link v-for="item in shown" :key="item.to" v-slot="{ href, navigate }" :to="item.to" custom>
                <BaseButton v-if="item.guildId === null" :href="href" variant="primary" @click="navigate"><Icon name="music_history" :size="20" />{{ B.me }}</BaseButton>
                <BaseButton v-else :href="href" variant="secondary" :class="tight ? TIGHT_BTN : GUILD_BTN" :aria-label="B.guild(nameOf(item.guildId))" @click="navigate">
                  <GuildAvatar :guild="guildOf(item.guildId)" :status="false" size-class="size-6" text-class="text-2xs" />
                  <span class="truncate">{{ nameOf(item.guildId) }}</span>
                </BaseButton>
              </router-link>
              <SelectPanel v-if="hidden" v-model:open="restOpen" v-model:term="term" summary="" :muted="false" :count="rest.length" :searchable="rest.length > SEARCH_FROM" :empty="!restShown.length" :trigger-class="MORE_BTN" :label="B.moreLabel(hidden)" :panel-width="rem(PANEL_REM)">
                <template #trigger>{{ B.more(hidden) }}</template>
                <button v-for="item in restShown" :key="item.to" type="button" :class="[SELECT_ROW, 'gap-3 px-3!']" @click="go(item.to)">
                  <GuildAvatar :guild="guildOf(item.guildId!)" :status="false" size-class="size-6" text-class="text-2xs" />
                  <span class="min-w-0 flex-1 truncate">{{ nameOf(item.guildId!) }}</span>
                </button>
              </SelectPanel>
            </div>
          </div>
        </div>
        <div class="absolute top-2 right-2 flex">
          <router-link to="/setting?tab=notify" :class="iconButton(32, 'plain')" :aria-label="B.settings" v-tooltip="B.settings"><Icon name="settings" :size="20" /></router-link>
          <button type="button" :class="iconButton(32, 'plain')" :aria-label="text.common.close" v-tooltip="text.common.close" @click="close"><Icon name="close" :size="20" /></button>
        </div>

        <!-- 제목과 버튼 폭을 재는 보이지 않는 줄(보이는 것과 같은 모양). 처음은 제목, 마지막은 가장 긴 "외 N곳" -->
        <div ref="measureEl" class="invisible pointer-events-none absolute left-0 top-0 flex gap-2 whitespace-nowrap" aria-hidden="true" inert>
          <span class="text-base @md/banner:text-lg font-round font-semibold">{{ title }}</span>
          <template v-for="item in items" :key="item.to">
            <BaseButton v-if="item.guildId === null" variant="primary"><Icon name="music_history" :size="20" />{{ B.me }}</BaseButton>
            <BaseButton v-else variant="secondary" :class="GUILD_BTN"
              ><span class="size-6 shrink-0"></span><span class="truncate">{{ nameOf(item.guildId) }}</span></BaseButton
            >
          </template>
          <span :class="MORE_BTN">{{ B.more(items.length) }}</span>
        </div>
      </section>
    </div>
  </CollapseTransition>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useElementSize } from "@vueuse/core";
import Icon from "./BaseIcon.vue";
import BaseButton from "./BaseButton.vue";
import SelectPanel from "./SelectPanel.vue";
import GuildAvatar from "./GuildAvatar.vue";
import CollapseTransition from "./CollapseTransition.vue";
import { iconButton } from "../utils/icon-button.ts";
import { rem } from "../utils/rem.ts";
import { SELECT_ROW } from "../utils/select-row.ts";
import { koMatch } from "../../../src/rules/ko-search.ts";
import { text } from "../text/index.ts";
import { pathOf, radiiOf, type ShapeName } from "../../../src/rules/recap-shapes.ts";
import { useRecapBanner } from "../composables/recap-announce.ts";
import { buttonClass } from "../utils/button.ts";
import type { GuildRow } from "../../../src/dashboard/contract/guilds.ts";

/** guilds: 서버 목록(이름과 아이콘을 여기서 찾는다. 목록에 없는 서버는 빼고 보인다) */
const props = defineProps<{ guilds: GuildRow[] }>();

const COOKIE = pathOf(radiiOf("cookie12"));
const SUNNY = pathOf(radiiOf("sunny"), 100, 12);
/** 가장자리 모양 하나가 차지하는 폭(px). 배지 뒤 무늬(DECOR_FROM 왼쪽)는 빼고 센다 */
const DECOR_SLOT = 170;
const DECOR_FROM = 140;
const DECOR_SHAPES: ShapeName[] = ["flower", "cookie9", "clover4", "softBurst", "sunny", "puffy"];

// 시드가 같으면 같은 수열(mulberry32)
function seeded(text: string) {
  let a = [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sectionEl = ref<HTMLElement | null>(null);
const { width: bannerWidth, height: bannerHeight } = useElementSize(sectionEl);
/** 한 줄 배너의 높이(px). 이보다 높으면 모양을 그만큼(2배까지) 키워 가운데까지 닿게 한다 */
const ONE_LINE_HEIGHT = 88;
// 칸마다 모양 하나. 한 줄 높이에서 보통은 44 ~ 68px로 반쯤(40 ~ 65%) 걸치고, 셋에 하나쯤은 88 ~ 128px의 큰 것이 조금만(30 ~ 45%) 걸친다. 큰 것은 연속으로 나오지 않는다
const decor = computed(() => {
  const width = bannerWidth.value;
  if (!width || !banner.value) return [];
  const r = seeded(banner.value.key);
  // 회전은 따로 뽑는다(배치의 수열을 바꾸지 않게)
  const spin = seeded(`${banner.value.key}:spin`);
  const count = Math.max(2, Math.round((width - DECOR_FROM) / DECOR_SLOT));
  const step = (width - DECOR_FROM) / count;
  const grow = Math.min(2, Math.max(1, bannerHeight.value / ONE_LINE_HEIGHT));
  let lastBig = false;
  return Array.from({ length: count }, (_, i) => {
    const big = !lastBig && r() < 0.35;
    lastBig = big;
    const size = (big ? 88 + r() * 40 : 44 + r() * 24) * grow;
    const shown = big ? 0.3 + r() * 0.15 : 0.4 + r() * 0.25;
    // 칸의 가운데 근처에 모양의 가운데를 둔다(큰 것은 이웃 칸으로 넘칠 수 있다)
    const left = DECOR_FROM + step * (i + 0.2 + r() * 0.6) - size / 2;
    const edge = r() < 0.5 ? "bottom" : "top";
    const shape = DECOR_SHAPES[Math.floor(r() * DECOR_SHAPES.length)] ?? "flower";
    // 한 바퀴 40 ~ 80초로 천천히 돈다. 방향은 모양마다
    const turn = { "--spin-s": `${40 + spin() * 40}s`, "--spin-dir": spin() < 0.5 ? "normal" : "reverse" };
    return { d: pathOf(radiiOf(shape), 100, r() * 90), style: { left: `${left}px`, [edge]: `${-size * (1 - shown)}px`, width: `${size}px`, height: `${size}px`, ...turn } };
  });
});
/** 배너에 버튼으로 세우는 서버 수의 상한. 넓은 화면에서도 이보다 많으면 버튼 줄이 목록처럼 길어진다 */
const MAX_GUILDS = 3;
/** 버튼 줄 수의 상한 */
const MAX_LINES = 2;
// 서버 이름이 길어도 한 버튼이 한 줄을 다 먹지 않게 자른다. 더 자르면 들어갈 때는 TIGHT 까지
const GUILD_BTN = "pl-2! max-w-40";
const TIGHT_BTN = "pl-2! max-w-32";
/** TIGHT_BTN 의 최대 폭(rem) */
const TIGHT_REM = 8;
// "외 N곳"은 드롭다운이 버튼을 그려 모양만 받는다
const MORE_BTN = buttonClass("secondary");
/** 드롭다운에 검색란을 다는 서버 수(넘으면). 드롭다운의 기본과 같다 */
const SEARCH_FROM = 12;
/** 드롭다운 폭(rem). 메뉴 폭 상한 280px */
const PANEL_REM = 17.5;
/** 버튼 간격(gap-2, px) */
const GAP = 8;
/** 한 줄일 때 제목과 버튼 간격(gap-4, px) */
const TITLE_GAP = 16;

const router = useRouter();
const B = text.listeningRecap.announce;
const { banner, close } = useRecapBanner();
const title = computed(() => (banner.value ? text.bot.recap.panel().readyTitle(banner.value.periods) : ""));
const byId = computed(() => new Map(props.guilds.map((g) => [g.id, g])));
const items = computed(() => banner.value?.items.filter((i) => i.guildId === null || byId.value.has(i.guildId)) ?? []);
const guildOf = (id: string) => byId.value.get(id)!;
const nameOf = (id: string) => byId.value.get(id)?.name ?? "";

const contentEl = ref<HTMLElement | null>(null);
const measureEl = ref<HTMLElement | null>(null);
const { width: contentWidth } = useElementSize(contentEl);
const inline = ref(false);
// 처음 그릴 때는 상한까지만 깐다(재기 전에 서버를 다 깔면 펼치는 넘김이 그 높이를 목표로 자란다)
const count = ref(MAX_GUILDS + 1);
const tight = ref(false);
const shown = computed(() => items.value.slice(0, count.value));
const hidden = computed(() => Math.max(0, items.value.length - count.value));
const rest = computed(() => items.value.slice(count.value));
const restOpen = ref(false);
const term = ref("");
const restShown = computed(() => (term.value ? rest.value.filter((i) => koMatch(nameOf(i.guildId!), term.value)) : rest.value));
function go(to: string) {
  restOpen.value = false;
  void router.push(to);
}

// 폭 widths 의 버튼을 폭 room 에 차례로 채우면 몇 줄인가
function rowsOf(widths: number[], room: number): number {
  let rows = 1;
  let x = 0;
  for (const w of widths) {
    if (x > 0 && x + GAP + w > room) {
      rows++;
      x = w;
    } else x = x > 0 ? x + GAP + w : w;
  }
  return rows;
}

// 앞에서부터 상한까지, 두 줄에 드는 만큼. 이름을 더 잘라 하나라도 더 들어가면 자른다. 내 리캡은 늘 남긴다.
// 고른 버튼이 제목 옆 남는 폭에 한 줄로 들면 제목 옆에 세운다
function fit() {
  const el = measureEl.value;
  const room = contentWidth.value;
  if (!el || !room) return;
  const all = [...el.children].map((c) => (c as HTMLElement).offsetWidth);
  const titleWidth = all.shift() ?? 0;
  const more = all.pop() ?? 0;
  choose(all, more, room);
  const k = Math.min(count.value, all.length);
  const widths = (tight.value ? all.map((w, i) => (items.value[i]?.guildId === null ? w : Math.min(w, rem(TIGHT_REM)))) : all).slice(0, k);
  if (k < all.length) widths.push(more);
  const buttons = widths.reduce((sum, w) => sum + w, 0) + GAP * (widths.length - 1);
  inline.value = titleWidth + TITLE_GAP + buttons <= room;
}

function choose(all: number[], more: number, room: number) {
  const cut = all.map((w, i) => (items.value[i]?.guildId === null ? w : Math.min(w, rem(TIGHT_REM))));
  const mine = items.value[0]?.guildId === null ? 1 : 0;
  const fits = (widths: number[], k: number) => rowsOf(k < all.length ? [...widths.slice(0, k), more] : widths.slice(0, k), room) <= MAX_LINES;
  for (let k = Math.min(all.length, mine + MAX_GUILDS); k > 1; k--) {
    for (const [widths, cutOn] of [
      [all, false],
      [cut, true],
    ] as const) {
      if (fits(widths, k)) {
        count.value = k;
        tight.value = cutOn;
        return;
      }
    }
  }
  count.value = 1;
  tight.value = true;
}
watch([contentWidth, items, title], () => void nextTick(fit), { immediate: true });
</script>

<style scoped>
/* 키프레임 이름은 scoped 가 바꾸므로 애니메이션은 여기서 건다(인라인 style 에서는 이름이 맞지 않는다).
   rotate 속성이 아니라 transform 을 합성 층에서 돌린다(rotate 속성은 매 프레임 메인 스레드에서 스타일을 다시 계산한다). 1도씩 끊어 초당 5 ~ 9번만 바꾼다 */
.decor-spin {
  will-change: transform;
  animation: decor-spin var(--spin-s) steps(360) infinite var(--spin-dir);
}
@keyframes decor-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
