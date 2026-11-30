<!-- 리캡 이야기의 요약 쪽: 간직할 한 장. 이야기에서 지나온 앨범아트들이 흩어진 채 나타났다가 한 판으로 모이고(앞 내용을 다시 불러오는 마무리),
     그 아래 들은 시간, 1위 곡, 1위 가수, 1위 방송, 성향이 칸마다 튀어나온다. 모인 뒤에는 봇이 그린 리캡 카드(ui/recap-card, 공유하고 디스코드에 올라가는 바로 그 그림)로 바뀐다.
     카드 아래에서 바로 바탕을 고르고 저장, 복사, 공유한다(RecapCardActions, 공유 창을 따로 열지 않는다). 카드를 받지 못하면(한도, 실패) 모은 판과 칸이 그대로 남는다.
     마지막 쪽이면(last) 끝을 겸해 다음 할 일(닫기, 같은 기간의 통계, 처음부터 다시, 리캡에서 뺄 항목)이 이어진다 -->
<template>
  <!-- 카드가 나오면 쪽의 남는 높이를 다 받고, 카드 그림만 그 안에서 줄어든다(머리 문장, 버튼, 끝 쪽 링크는 제 크기라 낮은 무대에서도 넘치지 않는다) -->
  <div class="flex flex-col gap-4" :class="shownCard && 'flex-1 min-h-0'">
    <h2 class="text-4xl font-round font-semibold leading-tight" data-tease><StoryWords :text="S.summary(period)" /></h2>
    <!-- 모은 판과 칸이 다 사라진 뒤에 카드가 나타난다(둘이 겹쳐 자리가 밀리지 않게) -->
    <Transition mode="out-in" enter-from-class="opacity-0 scale-95" enter-active-class="transition-[opacity,transform] spring" leave-active-class="transition-[opacity,transform] duration-300 ease-in" leave-to-class="opacity-0 scale-95">
      <div v-if="shownCard" key="card" class="flex-1 min-h-0 flex flex-col gap-4">
        <div class="flex-1 min-h-40 flex items-center justify-center">
          <img :src="shownCard" :alt="S.shareSheet.title" class="h-full max-h-[34rem] w-auto aspect-9/16 rounded-2xl shadow-xl object-cover" />
        </div>
        <RecapCardActions :share="share" data-story-controls />
      </div>
      <div v-else key="gather" class="flex flex-col gap-4">
        <div v-if="tiles.length" class="grid gap-2 px-4 [@media(max-height:44rem)]:grid-cols-6 [@media(max-height:44rem)]:gap-1 [@media(max-height:44rem)]:px-0" :class="COLS[tiles.length] ?? 'grid-cols-3'" aria-hidden="true">
          <div v-for="(tile, i) in tiles" :key="tile.src" class="summary-gather aspect-square" :style="tile.style">
            <ShapedArt measure :src="tile.src" :shape="SHAPES[i % SHAPES.length]" class="size-full" />
          </div>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <div class="story-pop col-span-2 flex items-baseline gap-2 rounded-2xl story-fill-10 px-4 py-3" style="--i: 15">
            <p class="text-sm shrink-0">{{ C.summary.heard }}</p>
            <p class="text-4xl font-round font-semibold leading-none nums">
              {{ heard.value }}<span class="ml-1 text-lg">{{ heard.unit }}</span>
            </p>
          </div>
          <div v-for="(item, i) in items" :key="item.label" class="story-pop rounded-2xl story-fill-10 px-3 py-2 min-w-0 flex flex-col gap-0.5" :class="item.wide && 'col-span-2'" :style="{ '--i': 16 + i }">
            <p class="flex items-center gap-1 text-xs"><Icon :name="item.icon" :size="14" />{{ item.label }}</p>
            <p class="text-base font-semibold leading-snug truncate">{{ item.value }}</p>
          </div>
        </div>
      </div>
    </Transition>
    <div v-if="last" class="story-rise flex flex-col gap-2" style="--i: 21">
      <BaseButton v-if="!shownCard" variant="secondary" @click.stop="emit('close')">{{ S.close }}</BaseButton>
      <div class="flex flex-wrap justify-center gap-1">
        <BaseButton variant="text" size="sm" class="text-current!" @click.stop="emit('details')"><Icon name="bar_chart" :size="18" />{{ S.details }}</BaseButton>
        <BaseButton variant="text" size="sm" class="text-current!" @click.stop="emit('replay')"><Icon name="replay" :size="18" />{{ S.replay }}</BaseButton>
        <BaseButton v-if="canEdit" variant="text" size="sm" class="text-current!" @click.stop="emit('edit')"><Icon name="visibility_off" :size="18" />{{ S.edit }}</BaseButton>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import ShapedArt from "./ShapedArt.vue";
import StoryWords from "./StoryWords.vue";
import { heardParts } from "../utils/stats-format.ts";
import RecapCardActions from "./RecapCardActions.vue";
import { useCardShare } from "../composables/recap-card-image.ts";
import type { ShapeName } from "../../../src/rules/recap-shapes.ts";
import type { RecapCard } from "../../../src/rules/listening-recap.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const C = text.listeningRecap.cards;

/** card: 요약 카드, period: 짧은 기간 이름, seen: 이야기에서 지나온 그림(차례대로), last: 마지막 쪽(끝을 겸한다), canEdit: 리캡에서 뺄 항목을 바꿀 수 있다, cardUrl: 리캡 카드 이미지 주소, fileName: 저장할 파일 이름 */
const props = defineProps<{ card: Extract<RecapCard, { kind: "summary" }>; period: string; seen: string[]; last: boolean; canEdit: boolean; cardUrl: string; fileName: string }>();
/** close: 닫기, details: 같은 기간의 통계로, replay: 처음부터 다시, edit: 리캡에서 뺄 항목 창 */
const emit = defineEmits<{ close: []; details: []; replay: []; edit: [] }>();

// 모은 판을 잠깐 보인 뒤 카드로 바꾼다(뜸과 그림이 다 모이는 시간)
const GATHER_MS = 4400;
const gathered = ref(false);
let swap: ReturnType<typeof setTimeout> | undefined;
const share = useCardShare(
  () => props.cardUrl,
  () => props.fileName,
  () => true,
  () => ({ saved: S.shareSheet.saved, copied: S.shareSheet.copied, copyFailed: S.shareSheet.copyFailed, failed: S.shareFailed }),
);
// 카드는 모인 뒤에, 고른 바탕의 것으로
const shownCard = computed(() => (gathered.value ? (share.ready.value?.url ?? null) : null));
onMounted(() => (swap = setTimeout(() => (gathered.value = true), GATHER_MS)));
onBeforeUnmount(() => clearTimeout(swap));

const SHAPES: ShapeName[] = ["cookie9", "circle", "clover4", "puffy", "cookie12", "flower"];
/** 모으는 그림 수(세 칸씩 두 줄, 높이가 낮은 화면에서는 한 줄) */
const TILES = 6;
// 그림 수에 따른 한 줄의 칸 수(넷, 다섯을 셋씩 놓으면 마지막 줄에 하나, 둘만 남는다)
const COLS: Record<number, string> = { 4: "grid-cols-4", 5: "grid-cols-5" };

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

// 흩어진 자리(자기 크기에 대한 %, 도): 무대 안 여기저기에서 모여든다(무대 밖에서 오면 무대 가장자리에서 잘려 보인다)
const tiles = computed(() =>
  props.seen.slice(0, TILES).map((src, i) => {
    const turn = (i * 137.5 * Math.PI) / 180;
    return { src, style: { "--i": 2 + i, "--sx": `${Math.round(Math.cos(turn) * 70)}%`, "--sy": `${Math.round(Math.sin(turn) * 110 + 60)}%`, "--sr": `${(i % 2 ? 1 : -1) * (14 + i * 5)}deg` } };
  }),
);
</script>

<style scoped>
/* 지나온 그림이 흩어진 자리에서 나타났다가(크고 기울어진 채) 한 판으로 모인다. 아래 칸은 그림이 다 모인 뒤에 튀어나온다(날아오는 그림이 칸 위를 지나지 않게) */
.summary-gather {
  opacity: 0;
  transform: translate(var(--sx), var(--sy)) rotate(var(--sr)) scale(1.2);
  transition:
    transform 750ms var(--ease-spring) calc(300ms + var(--i, 0) * 50ms),
    opacity 250ms var(--ease-effects) calc(var(--i, 0) * 50ms);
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
