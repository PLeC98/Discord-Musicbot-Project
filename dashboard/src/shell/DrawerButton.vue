<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 휴대폰에서 위 막대에 두는 메뉴 버튼(사이드 드로어를 연다). 드로어 안 프로필 이미지에 점이 뜰 때 같은 점을 단다 -->
  <button type="button" :class="[TOPBAR_BTN, 'relative']" :aria-label="[text.shell.openMenu, ...dotLabels].join(', ')">
    <Icon name="menu" :size="24" />
    <span v-if="dotLabels.length" class="pointer-events-none absolute top-1.5 right-1.5 size-1.5 rounded-full bg-error" aria-hidden="true"></span>
  </button>
</template>

<script setup lang="ts">
import Icon from "../components/BaseIcon.vue";
import { useAccountDot } from "../composables/account-dot.ts";
import { TOPBAR_BTN } from "../utils/topbar.ts";
import { text } from "../text/index.ts";

const { dotLabels } = useAccountDot();
</script>
