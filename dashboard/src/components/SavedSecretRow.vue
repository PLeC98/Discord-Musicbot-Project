<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 저장된 비밀 한 줄. 값은 다시 보이지 않고 끝 네 글자만. "바꾸기"를 누르면 그 자리에 입력란이 열린다 -->
  <div class="flex flex-col gap-2">
    <div class="flex items-center gap-3">
      <div class="min-w-0 flex-1">
        <p class="flex items-center gap-1 text-xs text-on-surface-variant">{{ label }}<Icon name="info" :size="14" class="cursor-help" v-tooltip="tip" /></p>
        <p class="mt-0.5 truncate text-sm">
          <template v-if="preset">{{ T.presetTag }}</template>
          <template v-else-if="saved"
            >{{ T.kept(saved.last4) }}<span v-if="saved.updatedAt" class="ml-2 text-xs text-on-surface-variant">{{ T.savedAt(when(saved.updatedAt)) }}</span></template
          >
        </p>
      </div>
      <Icon v-if="preset" name="lock" :size="20" class="shrink-0 text-on-surface-variant" v-tooltip="T.presetTip" />
      <BaseButton v-else variant="secondary" size="sm" :disabled="locked || busy" @click="toggle">{{ open ? T.cancel : T.change }}</BaseButton>
    </div>
    <CollapseTransition>
      <div v-if="open" class="flex flex-col gap-3 pb-1">
        <SecretInput v-model="value" :label="T.newValue(label)" :placeholder="placeholder" :problem="problem" :busy="busy" @submit="submit()" />
        <BaseButton class="self-start" :loading="busy" :disabled="!value.trim()" @click="submit">{{ save }}</BaseButton>
      </div>
    </CollapseTransition>
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import BaseButton from "./BaseButton.vue";
import CollapseTransition from "./CollapseTransition.vue";
import Icon from "./BaseIcon.vue";
import { formatDate } from "../utils/locale.ts";
import SecretInput from "../setup/SecretInput.vue";
import type { SavedSecret } from "../../../src/dashboard/contract/connection.ts";
import { text } from "../text/index.ts";
const T = text.connection;

/** send: 보내고, 거절되면 그 까닭의 글을 반환한다(됐으면 빈 글). locked: 지금 바꿀 수 없다 */
const props = defineProps<{ label: string; tip: string; placeholder: string; save: string; saved: SavedSecret | null; preset: boolean; locked: boolean; send: (value: string) => Promise<string> }>();
const open = ref(false);
const value = ref("");
const problem = ref("");
const busy = ref(false);
const when = (at: number) => formatDate(at, { year: "numeric", month: "long", day: "numeric" });

function toggle() {
  open.value = !open.value;
  value.value = "";
  problem.value = "";
}
async function submit() {
  if (busy.value || !value.value.trim()) return;
  busy.value = true;
  problem.value = await props.send(value.value);
  busy.value = false;
  if (!problem.value) toggle();
}
</script>
