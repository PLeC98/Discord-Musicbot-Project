<!-- 리캡 이야기의 목록 쪽 둘.
     순위(ranks: 상위 곡, 가수, 채널, 방송, 작품): 머리 문장 아래 다섯 줄이 오른쪽에서 차례로 들어온다. 1위 줄은 크게, 줄마다 지난 같은 기간 대비 오르내림.
     모음(collection: 새로 만난 곡과 가수, 자동재생이 찾아 준 곡, 내가 넣은 곡, 딱 한 번 나온 곡, 멀어진 가수): 앨범아트 셋이 부채꼴로 겹쳐 튀어나오고 이름이 이어진다 -->
<template>
  <div class="flex flex-col gap-6">
    <h2 class="text-4xl font-round font-semibold leading-tight text-balance" data-tease><StoryWords :text="headline" /></h2>
    <p v-if="note" class="story-rise -mt-3 text-base" style="--i: 3">{{ note }}</p>

    <!-- 모음: 겹친 앨범아트 -->
    <div v-if="mode === 'collection' && fan.length" class="relative h-40 @sm/stage:h-48" aria-hidden="true">
      <div v-for="(item, i) in fan" :key="item.key" class="story-pop absolute top-0 size-36 @sm/stage:size-44" :style="{ '--i': 3 + i, left: `${i * 22}%`, rotate: `${(i - 1) * 8}deg`, zIndex: fan.length - i }">
        <ShapedArt :src="item.thumbnail" :shape="FAN_SHAPES[i % FAN_SHAPES.length]" :icon="item.icon" :icon-size="40" class="size-full" />
      </div>
    </div>
    <p v-if="count !== null" class="story-pop flex items-baseline gap-2 font-round font-semibold origin-bottom-left" style="--i: 3">
      <span class="text-8xl leading-none"><CountNumber :value="count" :run="active" /></span><span class="text-3xl">{{ C.onlyOnce.count("").trim() }}</span>
    </p>

    <ol class="flex flex-col gap-2">
      <li v-for="(row, i) in rows" :key="row.key" class="story-slide flex items-center gap-3 min-w-0" :style="{ '--i': (mode === 'collection' ? 6 : 3) + i }">
        <span v-if="mode === 'ranks'" class="w-7 shrink-0 text-center font-round font-semibold nums" :class="i === 0 ? 'text-3xl' : 'text-xl'">{{ i + 1 }}</span>
        <ShapedArt v-if="row.art !== false" :src="row.thumbnail" :shape="row.round ? 'circle' : ROW_SHAPES[i % ROW_SHAPES.length]" :icon="row.icon" :icon-size="22" :class="i === 0 && mode === 'ranks' ? 'size-16' : 'size-12'" class="shrink-0" />
        <div class="flex-1 min-w-0">
          <p class="font-semibold truncate" :class="i === 0 && mode === 'ranks' ? 'text-xl' : 'text-base'">{{ row.name }}</p>
          <p v-if="row.sub" class="text-sm truncate">{{ row.sub }}</p>
        </div>
        <span v-if="row.move" class="shrink-0 inline-flex items-center gap-0.5 text-sm font-semibold nums" :aria-label="row.move.tip"><Icon :name="row.move.icon" :size="18" />{{ row.move.text }}</span>
      </li>
    </ol>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import CountNumber from "./CountNumber.vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import StoryWords from "./StoryWords.vue";
import { formatNumber } from "../utils/locale.ts";
import { heardText } from "../utils/stats-format.ts";
import type { ShapeName } from "../utils/recap-shapes.ts";
import type { StoryPage } from "../utils/recap-story.ts";
import type { RankedEntry, RecapEntry } from "../../../src/rules/listening-recap.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.listeningRecap.cards;
const M = text.listeningRecap.move;
const R = text.listeningStats.ranking;

/** page: 순위나 모음 쪽, period: 짧은 기간 이름, before: 비교한 지난 기간의 이름, active: 이 쪽이 보이는 중 */
const props = defineProps<{ page: Extract<StoryPage, { kind: "ranks" | "collection" }>; period: string; before: string; active: boolean }>();

const FAN_SHAPES: ShapeName[] = ["cookie12", "clover4", "flower"];
const ROW_SHAPES: ShapeName[] = ["cookie9", "puffy", "cookie12", "sunny", "flower"];
/** 목록 줄 수(무대를 넘기지 않게) */
const ROWS = 5;

const mode = computed(() => props.page.kind);
const card = computed(() => props.page.card);
const isArtist = (kind: string) => kind === "artists" || kind === "newArtists";
const iconOf = (kind: string): IconName => (isArtist(kind) || kind === "faded" ? "person" : kind === "channels" ? "smart_display" : kind === "broadcasts" ? "sensors" : kind === "works" ? "movie" : "music_note");

const headline = computed(() => {
  const c = card.value;
  if (props.page.kind === "ranks") {
    const r = S.ranks;
    return c.kind === "songs" ? r.songs(props.period) : c.kind === "artists" ? r.artists(props.period) : c.kind === "channels" ? r.channels : c.kind === "broadcasts" ? r.broadcasts : r.works;
  }
  return S.collection[c.kind as keyof typeof S.collection] ?? "";
});
const note = computed(() => {
  const c = card.value;
  if (c.kind === "newSongs") return C.newSongs.note;
  if (c.kind === "newArtists") return C.newArtists.note;
  if (c.kind === "autoplayFound") return C.autoplayFound.note;
  return null;
});
const count = computed(() => (card.value.kind === "onlyOnce" ? card.value.count : null));

type Move = { icon: IconName; text: string; tip: string };
function moveOf(e: RankedEntry): Move | null {
  if (e.move === null) return null;
  if (e.move === "new") return { icon: "fiber_new", text: "", tip: M.new };
  if (e.move === 0) return { icon: "remove", text: "", tip: M.same };
  return e.move > 0 ? { icon: "arrow_upward", text: String(e.move), tip: M.up(e.move) } : { icon: "arrow_downward", text: String(-e.move), tip: M.down(-e.move) };
}

type Row = { key: string; name: string; sub: string | null; thumbnail: string | null; icon: IconName; round: boolean; art?: false; move: Move | null };
const rows = computed<Row[]>(() => {
  const c = card.value;
  if (c.kind === "faded") return c.entries.slice(0, ROWS).map((e) => ({ key: e.title, name: e.title, sub: C.faded.rank(props.before, e.rank), thumbnail: null, icon: "person" as IconName, round: true, move: null }));
  const entries = (c as { entries: RecapEntry[] }).entries;
  // 모음은 부채꼴로 그림을 보였으니 줄에는 그림 없이
  return entries.slice(0, ROWS).map((e) => ({
    key: e.key,
    name: text.bot.labels.songTitle(e.title),
    sub: isArtist(c.kind) || c.kind === "channels" ? `${R.plays(formatNumber(e.plays))}, ${heardText(e.heardMs)}` : `${(e.confirmed ? e.artists.join(", ") : e.uploader) ?? ""}`,
    thumbnail: e.thumbnail,
    icon: iconOf(c.kind),
    round: isArtist(c.kind),
    ...(props.page.kind === "collection" ? { art: false as const } : {}),
    move: "move" in e ? moveOf(e as RankedEntry) : null,
  }));
});
const fan = computed(() => {
  const c = card.value;
  if (props.page.kind !== "collection" || c.kind === "faded") return [];
  return (c as { entries: RecapEntry[] }).entries.slice(0, 3).map((e) => ({ key: e.key, thumbnail: e.thumbnail, icon: iconOf(c.kind) }));
});
</script>
