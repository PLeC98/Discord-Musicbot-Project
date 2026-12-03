<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <component :is="href ? 'a' : 'button'" :href="href || undefined" :class="classes">
    <slot />
  </component>
</template>

<script setup lang="ts">
// 공용 버튼. 모양은 utils/button. href를 주면 <a>, 아니면 <button>으로 렌더된다
import { computed } from "vue";
import { buttonClass, type Size, type Variant } from "../utils/button.ts";

const props = withDefaults(defineProps<{ variant?: Variant; size?: Size; href?: string | null }>(), { variant: "primary", size: "md", href: null });

const classes = computed(() => buttonClass(props.variant, props.size));
</script>
