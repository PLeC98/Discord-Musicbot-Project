<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 청취 기록을 켜라는 안내를 닫을 때 묻는 창. ConfirmDialog와 같은 모양이고, 두 버튼이 모두 안내를 닫는다(닫기는 한동안, 다시 알리지 않기는 계속). 창 바깥이나 Esc를 누르면 고르지 않은 것으로 보고 안내를 남긴다 -->
  <BaseDialog :open="open" role="alertdialog" :aria-labelledby="titleId" @close="cancel">
    <span class="size-12 rounded-full flex items-center justify-center mx-auto mb-4 bg-secondary-container text-on-secondary-container"><Icon name="notifications_off" :size="24" /></span>
    <h3 :id="titleId" class="text-xl font-round font-semibold text-center mb-4">{{ T.closeTitle }}</h3>
    <p class="text-sm text-on-surface-variant text-center whitespace-pre-line mb-6">{{ T.closeBody(QUIET_DAYS) }}</p>
    <div class="flex gap-2 justify-end">
      <BaseButton variant="ghost" :loading="busy && declining" :disabled="busy && !declining" @click="answer(true)">{{ T.decline }}</BaseButton>
      <BaseButton variant="primary" :loading="busy && !declining" :disabled="busy && declining" @click="answer(false)">{{ text.common.close }}</BaseButton>
    </div>
  </BaseDialog>
</template>

<script setup lang="ts">
import { ref, useId } from "vue";
import BaseDialog from "./BaseDialog.vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import { useMyListening } from "../composables/my-listening.ts";
import { HOUR_MS, OFFER_QUIET_MS } from "../../../src/rules/listening.ts";
import { text } from "../text/index.ts";
const T = text.shell.listeningOffer;
const QUIET_DAYS = OFFER_QUIET_MS / (24 * HOUR_MS);

const open = defineModel<boolean>({ required: true });
const titleId = useId();
const { busy, closeOffer } = useMyListening();
const declining = ref(false);
function cancel() {
  if (!busy.value) open.value = false;
}
// 저장하지 못하면 창을 열어 둔다(알림은 closeOffer가 띄운다)
async function answer(declined: boolean) {
  declining.value = declined;
  if (await closeOffer(declined)) open.value = false;
}
</script>
