<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 연령 제한 콘텐츠(운영자 단위). 켤 때는 무엇이 열리는지 알리고 확인을 받고, 끄기는 바로 한다. 저장 바와 상관없이 곧바로 서버에 쓴다 -->
  <BaseCard icon="no_adult_content" :title="T.title" data-search="age-content">
    <NoticeBox v-if="ageContentState === 'failed'" variant="note" tone="error" icon="cancel" class="mt-0!">{{ T.loadFailed }}</NoticeBox>
    <Transition name="fade" mode="out-in">
      <SkeletonBlock v-if="shown" shape="switches" :count="1" />
      <label v-else-if="done && ageContentState === 'ready'" class="flex items-start gap-3 cursor-pointer">
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-semibold text-on-surface">{{ T.allow }}</span>
          <span class="block text-xs text-on-surface-variant">{{ T.allowDesc }}</span>
        </span>
        <!-- 확인창이 떠 있는 동안은 켠 쪽으로 보인다(취소하면 돌아간다) -->
        <BaseSwitch :model-value="ageContent.enabled || asking" :disabled="busy" class="mt-0.5" @update:model-value="toggle" />
      </label>
    </Transition>
    <ConfirmDialog v-model="asking" icon="no_adult_content" :title="T.confirm.title" :confirm-label="T.confirm.run" tone="primary" :busy="busy" @confirm="turnOn">
      <span class="block">{{ T.confirm.account }}</span>
      <span class="block mt-3"
        >{{ T.confirm.placeBefore }}<strong class="font-semibold text-on-surface">{{ T.confirm.placeStrong }}</strong
        >{{ T.confirm.placeAfter }}</span
      >
      <strong class="block mt-3 font-semibold text-on-surface">{{ T.confirm.emphasis }}</strong>
    </ConfirmDialog>
  </BaseCard>
</template>

<script setup lang="ts">
import { ref } from "vue";
import BaseCard from "./BaseCard.vue";
import BaseSwitch from "./BaseSwitch.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import NoticeBox from "./NoticeBox.vue";
import SkeletonBlock from "./SkeletonBlock.vue";
import { ageContent, ageContentState, setAgeContent } from "../composables/age-content.ts";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import { text } from "../text/index.ts";
const T = text.ageContent;
const { shown, done } = useDelayedBusy(() => ageContentState.value === "loading");

const asking = ref(false);
const busy = ref(false);

async function toggle(on: boolean) {
  if (on) {
    asking.value = true;
    return;
  }
  busy.value = true;
  await setAgeContent(false);
  busy.value = false;
}

async function turnOn() {
  busy.value = true;
  await setAgeContent(true);
  busy.value = false;
  asking.value = false;
}
</script>
