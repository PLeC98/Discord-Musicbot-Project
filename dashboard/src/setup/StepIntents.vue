<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <template v-if="view.intents">
    <p class="text-sm text-on-surface-variant">{{ T.intents.lead }}</p>
    <ul class="flex flex-col gap-2">
      <li v-for="name in NAMES" :key="name" class="flex items-center gap-4 rounded-(--r-inner) bg-surface-container-high px-4 py-3">
        <Icon :name="ICONS[name]" :size="24" class="shrink-0 text-on-surface-variant" />
        <div class="min-w-0 flex-1">
          <p class="text-sm font-medium">{{ T.intents.rows[name].title }}</p>
          <p class="text-xs text-on-surface-variant">{{ T.intents.rows[name].name }}</p>
        </div>
        <span class="shrink-0 flex items-center gap-1 text-xs" :class="view.intents[name] ? 'text-(--ok-ink)' : 'text-on-surface-variant'"><Icon :name="view.intents[name] ? 'check_circle' : 'radio_button_unchecked'" :size="18" :fill="view.intents[name]" />{{ view.intents[name] ? T.intents.on : T.intents.off }}</span>
      </li>
    </ul>
    <NoticeBox v-if="view.intents.approval && !allOn" variant="note" tone="notice" icon="info" class="mt-0!">{{ T.intents.approval }}</NoticeBox>
  </template>
  <NoticeBox v-else variant="note" tone="notice" icon="warning" class="mt-0!">{{ T.intents.unknown }}</NoticeBox>
  <p v-if="problem" role="alert" class="text-xs text-error">{{ problem }}</p>
  <BaseButton v-if="!canEnable && !allOn && view.app" variant="secondary" class="self-start" :href="`https://discord.com/developers/applications/${view.app.id}/bot`" target="_blank" rel="noopener noreferrer"><Icon name="open_in_new" :size="20" />{{ T.openPortal }}</BaseButton>
</template>

<script setup lang="ts">
import { computed } from "vue";
import BaseButton from "../components/BaseButton.vue";
import Icon from "../components/BaseIcon.vue";
import NoticeBox from "../components/NoticeBox.vue";
import type { IconName } from "../icons.ts";
import { useFooter, useStep } from "./step.ts";
import type { SetupView } from "../../../src/dashboard/contract/setup.ts";
import { T } from "./text.ts";

const NAMES = ["messageContent", "guildMembers"] as const;
const ICONS: Record<(typeof NAMES)[number], IconName> = { messageContent: "chat", guildMembers: "dashboard" };

const props = defineProps<{ view: SetupView }>();
const emit = defineEmits<{ apply: [view: SetupView]; next: []; back: [] }>();
const { busy, problem, send } = useStep((view) => emit("apply", view));

const allOn = computed(() => Boolean(props.view.intents?.messageContent && props.view.intents.guildMembers));
const canEnable = computed(() => Boolean(props.view.intents && !props.view.intents.approval && !allOn.value));
useFooter(() => ({
  label: canEnable.value ? T.intents.enable : T.next,
  run: () => (canEnable.value ? send("/intents") : emit("next")),
  busy: busy.value,
  back: () => emit("back"),
  skip: canEnable.value && { label: T.later, run: () => emit("next") },
}));
</script>
