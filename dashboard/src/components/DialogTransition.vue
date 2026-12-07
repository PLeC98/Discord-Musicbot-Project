<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 대화상자의 넘김. 바깥 요소 하나를 감싸고, 레이어에는 dialog-panel을 붙인다 -->
  <Transition name="dialog" :duration="DIALOG_MS">
    <slot />
  </Transition>
</template>

<script setup lang="ts">
import { DIALOG_MS } from "../utils/motion.ts";
</script>
