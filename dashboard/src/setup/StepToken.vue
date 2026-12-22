<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <p class="text-sm text-on-surface-variant">{{ found ? T.token.found : T.token.lead }}</p>
  <Transition name="fade" mode="out-in">
    <!-- 확인한 앱. 엉뚱한 봇의 토큰을 넣었는지 여기서 안다 -->
    <div v-if="found && view.app" class="flex flex-col gap-3">
      <div class="flex items-center gap-4 rounded-(--r-inner) bg-surface-container-high px-4 py-3">
        <BotFace :app="view.app" :size="48" />
        <div class="min-w-0 flex-1">
          <p class="truncate text-title font-semibold">{{ view.app.name }}</p>
          <p v-if="view.app.operator || view.app.team" class="text-xs text-on-surface-variant">{{ T.token.owner(view.app.operator, view.app.team) }}</p>
        </div>
        <Icon name="check_circle" :size="24" fill class="shrink-0 text-(--ok-ink)" />
      </div>
      <BaseButton variant="text" class="self-start -ml-3" @click="again = true">{{ T.token.change }}</BaseButton>
    </div>
    <div v-else class="flex flex-col gap-4">
      <HowList :lines="T.token.how" />
      <BaseButton variant="secondary" class="self-start" :href="PORTAL" target="_blank" rel="noopener noreferrer"><Icon name="open_in_new" :size="20" />{{ T.openPortal }}</BaseButton>
      <SecretInput v-model="token" :label="T.token.label" :placeholder="T.token.placeholder" :problem="problem" :busy="busy" :focused="again" submit-on-paste @submit="check()" />
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import BaseButton from "../components/BaseButton.vue";
import Icon from "../components/BaseIcon.vue";
import BotFace from "./BotFace.vue";
import HowList from "./HowList.vue";
import SecretInput from "./SecretInput.vue";
import { useFooter, useStep } from "./step.ts";
import type { SetupView } from "../../../src/dashboard/contract/setup.ts";
import { T } from "./text.ts";

const PORTAL = "https://discord.com/developers/applications";

const props = defineProps<{ view: SetupView }>();
const emit = defineEmits<{ apply: [view: SetupView]; next: [] }>();
const { busy, problem, refuse, send } = useStep((view) => emit("apply", view));
const token = ref("");
/** 확인한 봇이 있는데 다른 토큰을 넣는 중. 새 토큰을 확인하기 전까지는 앞의 봇이 그대로라 돌아갈 수 있다 */
const again = ref(false);
const found = computed(() => Boolean(props.view.app) && !again.value);
const focusNext = useFooter(() => ({ label: found.value ? T.next : T.check, run: () => (found.value ? emit("next") : check()), busy: busy.value, cancel: again.value && keep }));

watch(token, () => refuse(null));

async function keep() {
  again.value = false;
  token.value = "";
  await nextTick();
  focusNext();
}

async function check() {
  if (!token.value.trim()) return refuse({ reason: "empty" });
  if (!(await send("/token", { token: token.value }))) return;
  // 확인이 끝나면 화면에서도 값을 버린다
  token.value = "";
  again.value = false;
  await nextTick();
  focusNext();
}
</script>
