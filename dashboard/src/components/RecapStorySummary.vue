<!-- 리캡 이야기의 요약 페이지: 간직할 한 장. 뜸 동안은 머리 문장만 가운데에 있고, 이어 리캡 카드(RecapCardFace)가 페이지 안에서 모인다.
     화면의 카드가 곧 공유하는 이미지와 같은 짜임이라(봇이 같은 배치로 그린다) 이미지로 바꿔 끼우지 않는다. 카드 아래 한 줄에서 바탕을 고르고
     저장, 복사, 다른 앱으로 보낸다(나가는 이미지는 봇이 그린 것). 마지막 페이지면(last) 그 아래에 다음 할 일(같은 기간의 통계, 다시 보기, 리캡에서 제외할 항목) -->
<template>
  <!-- 넓은 스테이지에는 위 막대 아래 머리 줄이 없어 위 여백이 좁다 -->
  <div class="absolute inset-0 flex flex-col gap-3 px-4 pb-4 @sm/stage:px-6" :class="wide ? 'pt-12' : 'pt-20 [@media(max-height:44rem)]:pt-16'">
    <h2 class="summary-tease pointer-events-none absolute inset-x-6 top-1/2 -translate-y-1/2 text-4xl font-round font-semibold leading-tight" data-tease><StoryWords :text="S.summary(period)" /></h2>
    <div class="min-h-0 flex-1 [container-type:size] flex items-center justify-center">
      <RecapCardFace class="summary-card w-[min(100cqw,calc(100cqh*9/16))] shadow-xl" :recap="recap" :scope="scope" :name="name" :period="recapPeriod" :ongoing="ongoing" :style="cardStyle" :scheme="scheme" :brand="brand" :brand-art="brandArt" :play="active" />
    </div>
    <div class="story-rise flex flex-col gap-2" style="--i: 21" data-story-controls>
      <!-- 넓은 스테이지는 오른쪽 창의 공유 버튼(공유 창)이 같은 일을 하므로 카드를 키우려고 빼 둔다 -->
      <div v-if="!wide" class="flex items-center gap-2">
        <div class="flex items-center gap-1" role="radiogroup" :aria-label="T.style">
          <button v-for="one in CARD_STYLES" :key="one" type="button" role="radio" :aria-checked="share.style.value === one" :aria-label="T.styles[one]" :title="T.styles[one]" class="tap size-10 rounded-full flex items-center justify-center cursor-pointer" @click.stop="share.pick(one)">
            <span class="size-7 rounded-full ring-offset-2 ring-offset-primary-container transition-shadow" :class="share.style.value === one ? 'ring-2 ring-on-primary-container' : 'ring-1 ring-on-primary-container/30'" :style="{ background: swatch(one) }"></span>
          </button>
        </div>
        <div class="ml-auto flex items-center gap-1">
          <BaseButton variant="primary" size="sm" :disabled="!share.ready.value" @click.stop="share.save()"><Icon name="download" :size="18" />{{ T.save }}</BaseButton>
          <BaseButton variant="secondary" size="sm" :disabled="!share.ready.value" :aria-label="T.copy" :title="T.copy" @click.stop="share.copy()"><Icon name="content_copy" :size="18" /></BaseButton>
          <BaseButton v-if="share.canShareFiles" variant="secondary" size="sm" :disabled="!share.ready.value" :aria-label="T.other" :title="T.other" @click.stop="share.shareOut()"><Icon name="ios_share" :size="18" /></BaseButton>
        </div>
      </div>
      <div v-if="last" class="flex flex-wrap justify-center gap-1">
        <BaseButton variant="text" size="sm" @click.stop="emit('details')"><Icon name="bar_chart" :size="18" />{{ S.details }}</BaseButton>
        <BaseButton variant="text" size="sm" @click.stop="emit('replay')"><Icon name="replay" :size="18" />{{ S.replay }}</BaseButton>
        <BaseButton v-if="canEdit" variant="text" size="sm" @click.stop="emit('edit')"><Icon name="visibility_off" :size="18" />{{ S.edit }}</BaseButton>
      </div>
    </div>
    <!-- 저장, 복사의 결과(스테이지 안 아래의 작은 알림) -->
    <Transition name="fade">
      <p v-if="share.status.value" class="pointer-events-none absolute inset-x-0 bottom-28 mx-auto w-fit max-w-[90%] rounded-full bg-inverse-surface px-4 py-2 text-sm text-inverse-on-surface" aria-live="polite">{{ share.status.value }}</p>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, watch, onBeforeUnmount } from "vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import StoryWords from "./StoryWords.vue";
import RecapCardFace from "./RecapCardFace.vue";
import { useCardShare } from "../composables/recap-card-image.ts";
import { useStoryPalette } from "../composables/story-palette.ts";
import { brandSeed } from "../theme/theme.ts";
import { recapCardContent, seedArtOf } from "../../../src/rules/recap-card-content.ts";
import { CARD_STYLES, TONE_OF_STYLE, type CardStyle } from "../../../src/rules/recap-look.ts";
import type { Recap } from "../../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../../src/rules/local-clock.ts";
import type { StoryScheme } from "../../../src/rules/palette.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const T = S.shareSheet;

/**
 * recap: 리캡, scope, name: 서버 리캡인지와 서버 이름, period: 짧은 기간 이름(머리 문장), recapPeriod: 기간, ongoing: 아직 끝나지 않은 기간,
 * scheme: 리캡의 색 체계 변형, brand: 카드의 서명(봇 이름), brandArt: 서명 옆 봇 아바타, last: 마지막 페이지(끝을 겸한다), canEdit: 리캡에서 제외할 항목을 바꿀 수 있다,
 * cardUrl: 리캡 카드 이미지 주소, fileName: 저장할 파일 이름, wide: 넓은 스테이지(위 막대 아래 머리 줄이 없다), active: 이 페이지가 화면에 보인다(카드가 모인다)
 */
const props = defineProps<{ recap: Recap; scope: "guild" | "me"; name: string | null; period: string; recapPeriod: RecapPeriod; ongoing: boolean; scheme: StoryScheme; brand: string | null; brandArt: string | null; last: boolean; canEdit: boolean; cardUrl: string; fileName: string; wide: boolean; active: boolean }>();
/** details: 같은 기간의 통계로, replay: 다시 보기, edit: 리캡에서 제외할 항목 창 */
const emit = defineEmits<{ details: []; replay: []; edit: [] }>();
/** 고른 바탕. 넓은 화면의 공유 창과 같이 쓴다 */
const cardStyle = defineModel<CardStyle>("cardStyle", { default: "art" });

const share = useCardShare(
  () => props.cardUrl,
  () => props.fileName,
  // 넓은 스테이지에서는 공유 창이 카드 이미지를 따로 받는다
  () => !props.wide,
  () => ({ saved: T.saved, copied: T.copied, copyFailed: T.copyFailed, failed: S.shareFailed }),
  cardStyle,
);
// 저장, 복사의 결과 알림은 잠깐 보이고 사라진다. 카드를 받지 못했다는 알림은 남긴다(저장, 복사가 꺼진 까닭이다)
const STATUS_MS = 2400;
let hide: ReturnType<typeof setTimeout> | undefined;
watch(share.status, (now) => {
  clearTimeout(hide);
  if (now && now !== S.shareFailed) hide = setTimeout(() => (share.status.value = ""), STATUS_MS);
});
onBeforeUnmount(() => clearTimeout(hide));

// 바탕 고르기의 색 견본: 그 바탕으로 그린 카드의 바탕색
const palette = useStoryPalette(() => brandSeed.value);
const seedArt = computed(() => {
  const c = recapCardContent(props.recap);
  return c
    ? seedArtOf(
        c.songs.map((e) => e.thumbnail ?? null),
        c.extraArts,
      )
    : null;
});
const swatch = (one: CardStyle) => palette.cardPaintOf(seedArt.value, TONE_OF_STYLE[one], props.scheme).field;
</script>

<style scoped>
/* 머리 문장은 뜸 동안만 가운데에 있고, 카드가 모이기 시작하면 사라진다. 카드의 판은 그때 커지며 나타나고 안의 것은 카드가 차례로 모은다 */
[data-in] .summary-tease {
  opacity: 0;
  transition: opacity 200ms var(--ease-effects);
}
.summary-card {
  opacity: 0;
  transform: scale(0.94);
  transition:
    transform 560ms var(--ease-spring),
    opacity 260ms var(--ease-effects);
}
[data-in] .summary-card {
  opacity: 1;
  transform: none;
}
@media (prefers-reduced-motion: reduce) {
  .summary-card {
    transition-duration: 1ms, 200ms;
  }
}
</style>
