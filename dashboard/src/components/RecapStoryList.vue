<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 목록 페이지. 같은 목록 모양이 이어지지 않게 카드 종류마다 짜임이 다르다(look).
     chart(상위 곡): 다섯 줄이 지난 같은 기간의 차례 자리에 먼저 섰다가 이번 차례로 자리를 바꾼다(오른 곡은 아래에서 올라오고, 새 곡은 목록 밖에서 들어온다).
     bubbles(상위 가수): 들은 횟수에 따라 크기가 다른 둥근 이미지가 차례로 튀어나온다.
     fan(새로 만난 곡과 가수): 앨범 아트 셋이 한 더미에서 부채꼴로 펼쳐진다. cascade(자동재생이 찾아 준 곡, 내가 넣은 곡): 앨범 아트가 비스듬히 계단으로 내려앉는다.
     count(딱 한 번 나온 곡): 큰 숫자와 몇 곡. rows(채널, 방송, 작품, 멀어진 가수): 줄이 오른쪽에서 들어온다. 방송 페이지에 채널이 붙어 있으면(also) 그 아래에 채널 목록이 이어진다 -->
<template>
  <div class="flex flex-col gap-6">
    <h2 class="text-4xl font-round font-semibold leading-tight text-balance" data-tease><StoryWords :text="headline" /></h2>
    <p v-if="note" class="story-rise -mt-3 text-base" style="--i: 3">{{ note }}</p>

    <!-- 가수 거품 -->
    <ol v-if="look === 'bubbles'" class="flex flex-wrap items-end justify-center gap-x-3 gap-y-4">
      <li v-for="(b, i) in bubbles" :key="b.key" class="story-pop flex flex-col items-center gap-2 min-w-0" :style="{ '--i': 3 + i, width: b.size }">
        <ShapedArt :src="b.thumbnail" shape="circle" icon="person" :icon-size="28" :sleeve="b.name" class="size-full aspect-square" />
        <p class="w-full text-center font-semibold truncate" :class="i === 0 ? 'text-lg' : 'text-sm'">{{ i + 1 }}. {{ b.name }}</p>
        <span v-if="b.move" class="inline-flex items-center gap-0.5 text-xs font-semibold nums" :aria-label="b.move.tip"><Icon :name="b.move.icon" :size="14" />{{ b.move.text }}</span>
      </li>
    </ol>

    <!-- 부채꼴(가운데가 맨 위), 계단 -->
    <div v-if="look === 'fan'" class="relative h-40 @sm/stage:h-48" aria-hidden="true">
      <div v-for="(item, i) in arts" :key="item.key" class="list-fan absolute top-0 left-[calc(50%-4.5rem)] @sm/stage:left-[calc(50%-5.5rem)] size-36 @sm/stage:size-44" :style="{ '--i': 3 + i, '--to': `${(i - 1) * 55}%`, '--turn': `${(i - 1) * 8}deg`, zIndex: arts.length - Math.abs(i - 1) }">
        <ShapedArt :src="item.thumbnail" :shape="FAN_SHAPES[i % FAN_SHAPES.length]" :icon="item.icon" :icon-size="40" :sleeve="item.name" class="size-full" />
      </div>
    </div>
    <div v-if="look === 'cascade'" class="relative h-52 @sm/stage:h-60" aria-hidden="true">
      <div v-for="(item, i) in arts" :key="item.key" class="list-drop absolute size-32 @sm/stage:size-36" :style="{ '--i': 3 + i * 2, left: `${i * 26}%`, top: `${i * 16}%`, rotate: `${i % 2 ? 4 : -4}deg` }">
        <ShapedArt :src="item.thumbnail" :shape="CASCADE_SHAPES[i % CASCADE_SHAPES.length]" :icon="item.icon" :icon-size="40" :sleeve="item.name" class="size-full" />
      </div>
    </div>
    <p v-if="look === 'count' && count !== null" class="story-pop flex items-baseline gap-2 font-round font-semibold origin-bottom-left" style="--i: 3">
      <span class="text-8xl leading-none"><RollNumber :value="count" :run="active" /></span><span class="text-3xl">{{ C.onlyOnce.count("").trim() }}</span>
    </p>

    <ol v-if="look !== 'bubbles'" class="flex flex-col gap-2">
      <li v-for="(row, i) in rows" :key="row.key" class="flex items-center gap-3 min-w-0" :class="look === 'chart' ? ['list-climb h-16', row.outside && 'list-arrive'] : 'story-slide'" :style="{ '--i': (look === 'chart' ? 3 : 6) + i, '--from': row.from }">
        <span v-if="mode === 'ranks'" class="w-7 shrink-0 text-center font-round font-semibold nums" :class="i === 0 ? 'text-3xl' : 'text-xl'">{{ i + 1 }}</span>
        <ShapedArt v-if="row.art !== false" :src="row.thumbnail" :shape="row.round ? 'circle' : ROW_SHAPES[i % ROW_SHAPES.length]" :icon="row.icon" :icon-size="24" :sleeve="row.name" :class="i === 0 && mode === 'ranks' ? 'size-14' : 'size-12'" class="shrink-0" />
        <div class="flex-1 min-w-0">
          <p class="font-semibold truncate" :class="i === 0 && mode === 'ranks' ? 'text-xl' : 'text-base'">{{ row.name }}</p>
          <p v-if="row.sub" class="text-sm truncate">{{ row.sub }}</p>
        </div>
        <span v-if="row.move" class="shrink-0 inline-flex items-center gap-0.5 text-sm font-semibold nums" :aria-label="row.move.tip"><Icon :name="row.move.icon" :size="18" />{{ row.move.text }}</span>
      </li>
    </ol>

    <template v-if="alsoRows.length">
      <h3 class="story-rise text-2xl font-round font-semibold" :style="{ '--i': 4 + rows.length }">{{ S.ranks.channelsTitle }}</h3>
      <ol class="flex flex-col gap-2 -mt-3">
        <li v-for="(row, i) in alsoRows" :key="row.key" class="story-slide flex items-center gap-3 min-w-0" :style="{ '--i': 5 + rows.length + i }">
          <span class="w-7 shrink-0 text-center font-round font-semibold nums text-xl">{{ i + 1 }}</span>
          <ShapedArt :src="row.thumbnail" :shape="ROW_SHAPES[i % ROW_SHAPES.length]" :icon="row.icon" :icon-size="24" :sleeve="row.name" class="size-12 shrink-0" />
          <div class="flex-1 min-w-0">
            <p class="font-semibold truncate text-base">{{ row.name }}</p>
            <p v-if="row.sub" class="text-sm truncate">{{ row.sub }}</p>
          </div>
        </li>
      </ol>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import Icon from "./BaseIcon.vue";
import RollNumber from "./RollNumber.vue";
import ShapedArt from "./ShapedArt.vue";
import StoryWords from "./StoryWords.vue";
import { formatNumber } from "../utils/locale.ts";
import { heardText } from "../utils/stats-format.ts";
import type { ShapeName } from "../../../src/rules/recap-shapes.ts";
import type { StoryPage } from "../utils/recap-story.ts";
import type { RankedEntry, RecapEntry } from "../../../src/rules/listening-recap.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.bot.recapCards.cards;
const M = text.bot.recapCards.move;
const R = text.listeningStats.ranking;

/** page: 순위나 모음 페이지, period: 짧은 기간 이름, before: 비교한 지난 기간의 이름, active: 공개됐다 */
const props = defineProps<{ page: Extract<StoryPage, { kind: "ranks" | "collection" }>; period: string; before: string; active: boolean }>();

const FAN_SHAPES: ShapeName[] = ["cookie12", "clover4", "flower"];
const CASCADE_SHAPES: ShapeName[] = ["puffy", "sunny", "cookie9"];
const ROW_SHAPES: ShapeName[] = ["cookie9", "puffy", "cookie12", "sunny", "flower"];
/** 목록 줄 수(스테이지를 넘기지 않게) */
const ROWS = 5;
/** 가수 거품의 가장 큰 폭과 가장 작은 폭(rem). 넓이가 들은 횟수에 비례하게 폭은 제곱근으로 */
const BUBBLE_MAX_REM = 9;
const BUBBLE_MIN_REM = 4.5;

const mode = computed(() => props.page.kind);
const card = computed(() => props.page.card);
const isArtist = (kind: string) => kind === "artists" || kind === "newArtists";
const iconOf = (kind: string): IconName => (isArtist(kind) || kind === "faded" ? "person" : kind === "channels" ? "smart_display" : kind === "broadcasts" ? "sensors" : "music_note");

type Look = "chart" | "bubbles" | "fan" | "cascade" | "count" | "rows";
const LOOKS: Partial<Record<string, Look>> = { songs: "chart", artists: "bubbles", newSongs: "fan", newArtists: "fan", autoplayFound: "cascade", mine: "cascade", onlyOnce: "count" };
const look = computed<Look>(() => LOOKS[card.value.kind] ?? "rows");

const headline = computed(() => {
  const c = card.value;
  if (props.page.kind === "ranks") {
    const r = S.ranks;
    return c.kind === "songs" ? r.songs(props.period) : c.kind === "artists" ? r.artists(props.period) : c.kind === "channels" ? r.channels : r.broadcasts;
  }
  return S.collection[c.kind as keyof typeof S.collection]?.(props.period) ?? "";
});
const note = computed(() => {
  const c = card.value;
  if (c.kind === "newSongs") return C.newSongs.note;
  if (c.kind === "newArtists") return C.newArtists.note;
  if (c.kind === "autoplayFound") return C.autoplayFound.note;
  return null;
});
const count = computed(() => (card.value.kind === "onlyOnce" ? card.value.count : null));
const entries = computed(() => (card.value.kind === "faded" ? [] : (card.value as { entries: RecapEntry[] }).entries));

type Move = { icon: IconName; text: string; tip: string };
function moveOf(e: RecapEntry): Move | null {
  const move = "move" in e ? (e as RankedEntry).move : null;
  // 그대로인 줄은 표시 없이 둔다(빈 줄표는 뜻이 읽히지 않는다)
  if (move === null || move === 0) return null;
  if (move === "new") return { icon: "fiber_new", text: "", tip: M.new };
  return move > 0 ? { icon: "arrow_upward", text: String(move), tip: M.up(move) } : { icon: "arrow_downward", text: String(-move), tip: M.down(-move) };
}
// 차트에서 줄이 처음 놓이는 자리(지금 자리에서 몇 줄 아래, 음수면 위). 지난 순위가 목록 밖이거나 새 곡이면 목록 아래에서 오고(outside),
// 그런 줄이 여럿이면 이번 순위 순서대로 한 줄씩 더 아래에서 온다(같은 자리에서 겹치지 않게)
function fromOf(e: RecapEntry, i: number, below: number): { from: number; outside: boolean } {
  const move = "move" in e ? (e as RankedEntry).move : null;
  if (move === null || move === 0) return { from: 0, outside: false };
  if (move !== "new" && i + move < ROWS) return { from: move, outside: false };
  return { from: ROWS + below - i, outside: true };
}
const outsideOf = (e: RecapEntry, i: number) => {
  const move = "move" in e ? (e as RankedEntry).move : null;
  return move === "new" || (typeof move === "number" && move !== 0 && i + move >= ROWS);
};

/** from: 차트에서 처음 놓이는 자리(줄 수), outside: 지난 순위가 목록 밖이라 옮겨 오면서 나타나는 줄 */
type Row = { key: string; name: string; sub: string | null; thumbnail: string | null; icon: IconName; round: boolean; art?: false; move: Move | null; from: number; outside: boolean };
const rows = computed<Row[]>(() => {
  const c = card.value;
  if (c.kind === "faded") return c.entries.slice(0, ROWS).map((e) => ({ key: e.title, name: e.title, sub: C.faded.rank(props.before, e.rank), thumbnail: null, icon: "person" as IconName, round: true, move: null, from: 0, outside: false }));
  // 부채꼴, 계단으로 앨범 아트를 보여 줬으면 줄에는 앨범 아트 없이
  const pictured = look.value === "fan" || look.value === "cascade";
  const list = entries.value.slice(0, ROWS);
  return list.map((e, i) => ({
    key: e.key,
    name: text.bot.labels.songTitle(e.title),
    sub: isArtist(c.kind) || c.kind === "channels" ? `${R.plays(formatNumber(e.plays))}, ${heardText(e.heardMs)}` : `${(e.confirmed ? e.artists.join(", ") : e.uploader) ?? ""}`,
    thumbnail: e.thumbnail,
    icon: iconOf(c.kind),
    round: isArtist(c.kind),
    ...(pictured ? { art: false as const } : {}),
    move: moveOf(e),
    ...(look.value === "chart" ? fromOf(e, i, list.slice(0, i).filter((one, j) => outsideOf(one, j)).length) : { from: 0, outside: false }),
  }));
});
const bubbles = computed(() => {
  const list = entries.value.slice(0, ROWS);
  const top = Math.max(1, ...list.map((e) => e.plays));
  return list.map((e) => ({ key: e.key, name: e.title ?? "", thumbnail: e.thumbnail, move: moveOf(e), size: `${BUBBLE_MIN_REM + (BUBBLE_MAX_REM - BUBBLE_MIN_REM) * Math.sqrt(e.plays / top)}rem` }));
});
// 방송 페이지 아래의 채널 목록. 방송과 채널을 합쳐 페이지가 넘치지 않게 셋까지
const ALSO_ROWS = 3;
const alsoRows = computed(() => {
  const also = props.page.kind === "ranks" ? props.page.also : undefined;
  return (also?.entries ?? []).slice(0, ALSO_ROWS).map((e) => ({ key: e.key, name: text.bot.labels.songTitle(e.title), sub: `${R.plays(formatNumber(e.plays))}, ${heardText(e.heardMs)}`, thumbnail: e.thumbnail, icon: "smart_display" as IconName }));
});
const arts = computed(() => entries.value.slice(0, 3).map((e) => ({ key: e.key, name: text.bot.labels.songTitle(e.title), thumbnail: e.thumbnail, icon: iconOf(card.value.kind) })));
</script>

<style scoped>
/* 차트: 줄이 먼저 지난 차례의 자리(--from 줄 아래)에 나타났다가, 다 선 뒤 이번 차례로 이동한다. 한 줄은 높이 h-16(4rem)과 간격 0.5rem */
.list-climb {
  opacity: 0;
  transform: translateY(calc(var(--from, 0) * 4.5rem));
  transition:
    transform 900ms var(--ease-spring) 1100ms,
    opacity 250ms var(--ease-effects) calc(var(--i, 0) * 80ms);
}
[data-in] .list-climb {
  opacity: 1;
  transform: none;
}
/* 목록 밖에서 오는 줄: 처음 자리에 있는 동안은 숨어 있다가 옮겨 오며 나타난다 */
.list-climb.list-arrive {
  transition:
    transform 900ms var(--ease-spring) 1100ms,
    opacity 400ms var(--ease-effects) 1100ms;
}
/* 부채꼴: 한 더미(가운데 앨범 아트 자리)에서 좌우로 펼쳐지며 기운다 */
.list-fan {
  opacity: 0;
  transform: scale(0.7);
  transition:
    transform 650ms var(--ease-spring) calc(var(--i, 0) * 80ms),
    opacity 250ms var(--ease-effects) calc(var(--i, 0) * 80ms);
}
[data-in] .list-fan {
  opacity: 1;
  transform: translateX(var(--to)) rotate(var(--turn));
}
/* 계단: 위에서 떨어져 비스듬히 내려앉는다 */
.list-drop {
  opacity: 0;
  transform: translateY(-40%) scale(1.1);
  transition:
    transform 600ms var(--ease-spring-fast) calc(var(--i, 0) * 80ms),
    opacity 200ms var(--ease-effects) calc(var(--i, 0) * 80ms);
}
[data-in] .list-drop {
  opacity: 1;
  transform: none;
}
@media (prefers-reduced-motion: reduce) {
  .list-climb,
  .list-climb.list-arrive,
  .list-fan,
  .list-drop {
    transition-delay: 0s;
    transition-duration: 1ms;
  }
}
</style>
