<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 읽는 중에는 글과 아이콘이 폭을 지킨 채 빠지고(busy-hide) 그 자리에 버튼 글 색의 로딩 인디케이터가 선다 -->
  <component :is="href ? 'a' : 'button'" :href="href || undefined" :class="[classes, 'relative', shown && 'busy-hide']" :aria-busy="loading || undefined" :aria-disabled="loading || undefined" @click.capture="guard">
    <slot />
    <Transition name="fade">
      <span v-if="shown" class="busy-mark absolute inset-0 flex items-center justify-center" :class="LABEL_COLOR[variant]"><LoadingIndicator :size="INDICATOR[size]" tone="current" :label="null" /></span>
    </Transition>
  </component>
</template>

<script setup lang="ts">
// 공용 버튼. 모양은 utils/button. href를 주면 <a>, 아니면 <button>으로 렌더된다.
// loading: 누른 일을 기다리는 중. 누른 순간부터 다시 누를 수 없고(흐리게 하지는 않는다), 표시는 composables/delayed-busy 대로 늦춰 띄운다
import { computed } from "vue";
import LoadingIndicator from "./LoadingIndicator.vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import { buttonClass, type Size, type Variant } from "../utils/button.ts";

const props = withDefaults(defineProps<{ variant?: Variant; size?: Size; href?: string | null; loading?: boolean }>(), { variant: "primary", size: "md", href: null, loading: false });

// 버튼 높이마다 로딩 인디케이터 상자(px): sm 32, md 40, lg 56
const INDICATOR: Record<Size, number> = { sm: 24, md: 28, lg: 36 };

// 버튼 글 색(utils/button 의 variants와 같은 역할). 글을 숨기는 동안 인디케이터만 이 색으로 칠한다
const LABEL_COLOR: Record<Variant, string> = { primary: "text-on-primary", secondary: "text-on-secondary-container", warning: "text-on-tertiary-container", danger: "text-on-error", ghost: "text-on-surface", text: "text-primary" };

const classes = computed(() => buttonClass(props.variant, props.size));
const { shown } = useDelayedBusy(() => props.loading);

// 기다리는 동안의 누름(키보드 포함)을 쓰는 쪽의 click 처리기에 닿기 전에 막는다
function guard(e: MouseEvent) {
  if (!props.loading && !shown.value) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}
</script>
