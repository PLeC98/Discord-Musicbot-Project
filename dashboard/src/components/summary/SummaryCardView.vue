<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 요약 카드 한 장(결산, 1위 셋, 정체성). 요약 페이지의 카드 묶음과 공유 메뉴가 같이 쓴다.
     카드는 바깥 컨테이너 폭(cqw)으로 크기를 재므로 놓는 쪽이 폭을 정한 컨테이너 안에 둔다 -->
<template>
  <RecapCardFace v-if="card.kind === 'recap'" class="w-full shadow-xl" :recap="recap" :scope="scope" :name="name" :period="recapPeriod" :ongoing="ongoing" :style="cardStyle" :scheme="scheme" :brand="brand" :brand-art="brandArt" :play="play" />
  <SummaryTops v-else-if="card.kind === 'tops'" class="w-full shadow-xl" :items="card.items" :period-kind="recapPeriod.kind" :paint="paint" :title="cardTitle" :when="cardWhen" :ongoing="ongoing" :brand="brand" :brand-art="brandArt" :play="play" />
  <SummaryIdentity v-else class="w-full shadow-xl" :face="card.face" :guild="scope === 'guild'" :stats="card.stats" :habit="habit" :personality="personality" :paint="paint" :title="cardTitle" :when="cardWhen" :ongoing="ongoing" :brand="brand" :brand-art="brandArt" :play="play" />
</template>

<script setup lang="ts">
import { computed } from "vue";
import RecapCardFace from "../RecapCardFace.vue";
import SummaryTops from "./SummaryTops.vue";
import SummaryIdentity from "./SummaryIdentity.vue";
import { TONE_OF_STYLE, type CardStyle } from "../../../../src/rules/recap-look.ts";
import type { Recap } from "../../../../src/rules/listening-recap.ts";
import type { RecapPeriod } from "../../../../src/rules/local-clock.ts";
import { cardPaint, type StoryScheme } from "../../../../src/rules/palette.ts";
import type { SummaryCard } from "../../utils/summary-cards.ts";
import { text } from "../../text/index.ts";

/**
 * card: 그릴 카드(summaryCards의 한 칸), recap, scope, name: 리캡과 서버 리캡인지, 서버 이름, recapPeriod: 기간, ongoing: 아직 끝나지 않은 기간,
 * seed: 카드의 기준 색(useSummarySeeds, 결산 카드는 쓰지 않는다), scheme: 리캡의 색 체계 변형, cardStyle: 고른 배경, brand, brandArt: 서명(봇 이름과 아바타), habit: 듣는 습관 장면의 띠 문구와 이름(없으면 null), play: 참이 되면 모인다
 */
const props = defineProps<{ card: SummaryCard; seed: number; recap: Recap; scope: "guild" | "me"; name: string | null; recapPeriod: RecapPeriod; ongoing: boolean; scheme: StoryScheme; cardStyle: CardStyle; brand: string | null; brandArt: string | null; habit: { label: string; name: string } | null; play: boolean }>();

// 새 카드의 머리(결산 카드와 같은 누구 띠와 기간)와 듣는 성향(듣는 습관 장면이 없을 때)
const cardTitle = computed(() => text.bot.recapCard.title(props.scope, props.name, null));
const cardWhen = computed(() => {
  const p = props.recapPeriod;
  const C = text.bot.recapCard;
  return p.kind === "month" ? C.month(p.y, p.m) : p.kind === "quarter" ? C.quarter(p.y, p.q) : C.year(p.y);
});
const personality = computed(() => {
  const summary = props.recap.chapters.flatMap((c) => c.cards).find((c) => c.kind === "summary");
  const type = summary && "personality" in summary ? summary.personality : null;
  return type ? (text.bot.recapCard.personalities[type] ?? type) : null;
});

/** 1위 셋, 정체성 카드의 색: 기준 색에서 결산 카드와 같은 배경 선택으로 뽑는다 */
const paint = computed(() => cardPaint(props.seed, TONE_OF_STYLE[props.cardStyle], props.scheme));
</script>
