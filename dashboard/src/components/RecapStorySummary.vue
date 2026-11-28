<!-- 리캡 이야기의 요약 쪽: 간직할 한 장. 이야기에서 지나온 앨범아트들이 흩어진 채 나타났다가 한 판으로 모이고(앞 내용을 다시 불러오는 마무리),
     그 아래 들은 시간, 1위 곡, 1위 가수, 1위 방송, 성향이 칸마다 튀어나온다. 마지막 쪽이면(last) 끝을 겸해 다음 할 일(공유, 닫기, 같은 기간의 통계, 처음부터 다시, 리캡에서 뺄 항목)이 이어진다.
     공유는 봇이 그린 리캡 카드(ui/recap-card, 같은 짜임)를 기기의 공유로 보내고, 기기가 파일 공유를 못 하면 내려받는다 -->
<template>
  <div class="flex flex-col gap-4">
    <h2 class="text-4xl font-round font-semibold leading-tight" data-tease><StoryWords :text="S.summary(period)" /></h2>
    <div v-if="tiles.length" class="grid grid-cols-3 gap-2 px-4 [@media(max-height:44rem)]:grid-cols-6 [@media(max-height:44rem)]:gap-1 [@media(max-height:44rem)]:px-0" aria-hidden="true">
      <div v-for="(tile, i) in tiles" :key="tile.src" class="summary-gather aspect-square" :style="tile.style">
        <ShapedArt :src="tile.src" :shape="SHAPES[i % SHAPES.length]" class="size-full" />
      </div>
    </div>
    <div class="grid grid-cols-2 gap-2">
      <div class="story-pop col-span-2 flex items-baseline gap-2 rounded-2xl bg-current/10 px-4 py-3" style="--i: 8">
        <p class="text-sm shrink-0">{{ C.summary.heard }}</p>
        <p class="text-4xl font-round font-semibold leading-none nums">
          {{ heard.value }}<span class="ml-1 text-lg">{{ heard.unit }}</span>
        </p>
      </div>
      <div v-for="(item, i) in items" :key="item.label" class="story-pop rounded-2xl bg-current/10 px-3 py-2 min-w-0 flex flex-col gap-0.5" :class="item.wide && 'col-span-2'" :style="{ '--i': 9 + i }">
        <p class="flex items-center gap-1 text-xs"><Icon :name="item.icon" :size="14" />{{ item.label }}</p>
        <p class="text-base font-semibold leading-snug truncate">{{ item.value }}</p>
      </div>
    </div>
    <div v-if="last" class="story-rise flex flex-col gap-2" style="--i: 14">
      <div class="grid grid-cols-2 gap-2">
        <BaseButton variant="primary" :disabled="sharing" @click.stop="share"><Icon name="send" :size="18" />{{ S.share }}</BaseButton>
        <BaseButton variant="secondary" @click.stop="emit('close')">{{ S.close }}</BaseButton>
      </div>
      <div class="flex flex-wrap justify-center gap-1">
        <BaseButton variant="text" size="sm" class="text-current!" @click.stop="emit('details')"><Icon name="bar_chart" :size="18" />{{ S.details }}</BaseButton>
        <BaseButton variant="text" size="sm" class="text-current!" @click.stop="emit('replay')"><Icon name="replay" :size="18" />{{ S.replay }}</BaseButton>
        <BaseButton v-if="canEdit" variant="text" size="sm" class="text-current!" @click.stop="emit('edit')"><Icon name="visibility_off" :size="18" />{{ S.edit }}</BaseButton>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import StoryWords from "./StoryWords.vue";
import { notify, notifyDone } from "../composables/toasts.ts";
import { heardParts } from "../utils/stats-format.ts";
import type { ShapeName } from "../../../src/rules/recap-shapes.ts";
import type { RecapCard } from "../../../src/rules/listening-recap.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.listeningRecap.cards;

/** card: 요약 카드, period: 짧은 기간 이름, seen: 이야기에서 지나온 그림(차례대로), last: 마지막 쪽(끝을 겸한다), canEdit: 리캡에서 뺄 항목을 바꿀 수 있다, cardUrl: 리캡 카드 이미지 주소 */
const props = defineProps<{ card: Extract<RecapCard, { kind: "summary" }>; period: string; seen: string[]; last: boolean; canEdit: boolean; cardUrl: string }>();
/** close: 닫기, details: 같은 기간의 통계로, replay: 처음부터 다시, edit: 리캡에서 뺄 항목 창 */
const emit = defineEmits<{ close: []; details: []; replay: []; edit: [] }>();

const SHAPES: ShapeName[] = ["cookie9", "circle", "clover4", "puffy", "cookie12", "flower"];
/** 모으는 그림 수(세 칸씩 두 줄, 높이가 낮은 화면에서는 한 줄) */
const TILES = 6;

const heard = computed(() => heardParts(props.card.heardMs));
type Item = { label: string; value: string; icon: IconName; wide?: boolean };
const items = computed<Item[]>(() => {
  const c = props.card;
  const out: Item[] = [];
  if (c.topSong) out.push({ label: C.summary.topSong, value: text.bot.labels.songTitle(c.topSong.title), icon: "music_note" });
  if (c.topArtist) out.push({ label: C.summary.topArtist, value: c.topArtist.title ?? "", icon: "person" });
  if (c.personality) out.push({ label: C.summary.personality, value: C.personality.names[c.personality] ?? c.personality, icon: "psychology" });
  if (c.topBroadcast) out.push({ label: C.summary.topBroadcast, value: text.bot.labels.songTitle(c.topBroadcast.title), icon: "sensors" });
  // 홀수면 마지막 칸을 넓게
  if (out.length % 2 === 1) (out[out.length - 1] as Item).wide = true;
  return out;
});

// 공유: 카드를 미리 받아 둔다(기기의 공유는 누른 직후에만 열려서, 누른 뒤에 받으면 늦을 수 있다)
const sharing = ref(false);
let image: Promise<Blob | null> | null = null;
const fetchCard = () =>
  fetch(props.cardUrl, { credentials: "same-origin" }).then(
    (res) => (res.ok ? res.blob() : null),
    () => null,
  );
watch(
  () => [props.last, props.cardUrl] as const,
  ([last]) => (image = last ? fetchCard() : null),
  { immediate: true },
);
async function share() {
  sharing.value = true;
  try {
    const blob = await (image ?? fetchCard());
    if (!blob) {
      image = null;
      notify({ title: S.shareFailed });
      return;
    }
    const file = new File([blob], "recap.jpg", { type: "image/jpeg" });
    if (navigator.canShare?.({ files: [file] })) {
      // 사용자가 공유 창을 닫았으면(AbortError) 그만두고, 공유가 막혔으면 내려받기로
      const shared = await navigator.share({ files: [file] }).then(
        () => true,
        (error: unknown) => (error as { name?: string } | null)?.name === "AbortError",
      );
      if (shared) return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notifyDone(S.shareSaved);
  } finally {
    sharing.value = false;
  }
}

// 흩어진 자리(자기 크기에 대한 %, 도): 무대 여기저기에서 모여든다
const tiles = computed(() =>
  props.seen.slice(0, TILES).map((src, i) => {
    const turn = (i * 137.5 * Math.PI) / 180;
    return { src, style: { "--i": 2 + i, "--sx": `${Math.round(Math.cos(turn) * 260)}%`, "--sy": `${Math.round(Math.sin(turn) * 420 + 150)}%`, "--sr": `${(i % 2 ? 1 : -1) * (14 + i * 5)}deg` } };
  }),
);
</script>

<style scoped>
/* 지나온 그림이 흩어진 자리에서 나타났다가(크고 기울어진 채) 한 판으로 모인다 */
.summary-gather {
  opacity: 0;
  transform: translate(var(--sx), var(--sy)) rotate(var(--sr)) scale(1.6);
  transition:
    transform 900ms var(--ease-spring) calc(700ms + var(--i, 0) * 60ms),
    opacity 250ms var(--ease-effects) calc(var(--i, 0) * 60ms);
}
[data-in] .summary-gather {
  opacity: 1;
  transform: none;
}
@media (prefers-reduced-motion: reduce) {
  .summary-gather {
    transition-duration: 1ms;
    transition-delay: 0s;
  }
}
</style>
