<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 다시 읽는 동안 아이콘 자리에 로딩 인디케이터가 선다. 흐리게 하지 않고 다시 누르지 못하게 한다 -->
  <button type="button" :class="buttonClass" :aria-label="label" v-tooltip="label" :aria-busy="loading || undefined" :aria-disabled="loading || undefined" @click.capture="guard">
    <LoadingIndicator v-if="shown" :size="indicator" tone="current" :label="null" />
    <Icon v-else name="refresh" :size="iconSize" />
  </button>
</template>

<script setup lang="ts">
// 새로고침 아이콘 버튼. 표시는 composables/delayed-busy 대로 늦춰 띄운다
import Icon from "./BaseIcon.vue";
import LoadingIndicator from "./LoadingIndicator.vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";

/** buttonClass: 버튼 모양(크기 포함). iconSize: 아이콘 px. indicator: 로딩 인디케이터 상자 px(32px 버튼에 24) */
const props = withDefaults(defineProps<{ loading: boolean; label: string; buttonClass: string | string[]; iconSize?: number; indicator?: number }>(), { iconSize: 20, indicator: 24 });

const { shown } = useDelayedBusy(() => props.loading);

// 기다리는 동안의 누름을 쓰는 쪽의 click 처리기에 닿기 전에 막는다
function guard(e: MouseEvent) {
  if (!props.loading && !shown.value) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}
</script>
