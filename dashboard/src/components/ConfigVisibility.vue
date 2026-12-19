<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 설정을 어디까지 보일지. 저장 바와 상관없이 곧바로 바뀌고 서버에 남는다(어느 기기로 열어도 같게) -->
  <BaseCard icon="visibility" :title="T.title" data-search="visibility">
    <NoticeBox v-if="panelPrefsState === 'failed'" variant="note" tone="error" icon="cancel" class="mt-0!">{{ T.loadFailed }}</NoticeBox>
    <Transition name="fade" mode="out-in">
      <SkeletonBlock v-if="shown" shape="switches" :count="1" />
      <label v-else-if="done && panelPrefsState === 'ready'" class="flex items-start gap-3 cursor-pointer">
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-semibold text-on-surface">{{ T.advanced }}</span>
          <span class="block text-xs text-on-surface-variant">{{ T.advancedDesc }}</span>
          <span v-if="!showAdvanced && changedCount" class="block mt-1 text-xs text-tertiary">{{ T.changed(changedCount) }}</span>
        </span>
        <BaseSwitch :model-value="showAdvanced" class="mt-0.5" @update:model-value="setShowAdvanced" />
      </label>
    </Transition>
  </BaseCard>
</template>

<script setup lang="ts">
import { computed } from "vue";
import BaseCard from "./BaseCard.vue";
import BaseSwitch from "./BaseSwitch.vue";
import NoticeBox from "./NoticeBox.vue";
import SkeletonBlock from "./SkeletonBlock.vue";
import { panelPrefsState, setShowAdvanced, showAdvanced } from "../composables/advanced-settings.ts";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import { saved } from "../composables/tunables.ts";
import { TUNABLES, tunableValue } from "../../../src/rules/tunables.ts";
import { text } from "../text/index.ts";
const T = text.tunables.visibility;
const { shown, done } = useDelayedBusy(() => panelPrefsState.value === "loading");

// 기본값과 다르게 저장된 고급 항목(꺼 두면 잊기 쉽다)
const changedCount = computed(() => TUNABLES.filter((one) => one.advanced && saved.value[one.key] && tunableValue(one.key, saved.value[one.key]) !== tunableValue(one.key, one.def)).length);
</script>
