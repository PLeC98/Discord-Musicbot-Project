<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <p class="text-sm text-on-surface-variant">{{ !view.starts ? T.start.leadOnly : view.remote ? T.start.leadRemote : T.start.lead }}</p>
  <dl class="flex flex-col rounded-(--r-inner) bg-surface-container-high px-4 py-1">
    <div v-for="row in rows" :key="row.label" class="flex items-center gap-3 min-h-12 border-b border-outline-variant/40 last:border-b-0">
      <dt class="w-24 shrink-0 text-xs text-on-surface-variant">{{ row.label }}</dt>
      <dd class="min-w-0 flex-1 text-sm" :class="row.mono ? 'py-2 font-mono break-all' : 'truncate'">{{ row.value }}</dd>
      <BaseButton v-if="row.step" variant="text" size="sm" class="-mr-3" :disabled="busy" :aria-label="`${row.label} ${T.start.change}`" @click="emit('go', row.step)">{{ T.start.change }}</BaseButton>
    </div>
  </dl>
  <NoticeBox v-if="view.redirect === 'missing'" variant="note" tone="error" icon="error" class="mt-0!">{{ T.start.redirectMissing }}</NoticeBox>
  <p v-if="problem" role="alert" class="text-xs text-error">{{ problem }}</p>
</template>

<script setup lang="ts">
import { computed } from "vue";
import BaseButton from "../components/BaseButton.vue";
import NoticeBox from "../components/NoticeBox.vue";
import { useFooter, useStep } from "./step.ts";
import type { SetupView } from "../../../src/dashboard/contract/setup.ts";
import { T, setupLanguage } from "./text.ts";

const props = defineProps<{ view: SetupView }>();
const emit = defineEmits<{ apply: [view: SetupView]; go: [step: "token" | "address"]; back: [] }>();
const { busy, problem, send } = useStep((view) => emit("apply", view));

const rows = computed(() => [{ label: T.start.rows.bot, value: props.view.app?.name ?? "", step: props.view.settled.token ? null : ("token" as const), mono: false }, ...(props.view.app?.operator ? [{ label: T.start.rows.operator, value: props.view.app.operator, step: null, mono: false }] : []), { label: T.start.rows.address, value: props.view.address?.url ?? "", step: props.view.settled.address ? null : ("address" as const), mono: true }]);
useFooter(() => ({ label: props.view.starts ? T.start.go : T.start.save, run: () => send("/start", { language: setupLanguage.value }), busy: busy.value, back: () => emit("back") }));
</script>
