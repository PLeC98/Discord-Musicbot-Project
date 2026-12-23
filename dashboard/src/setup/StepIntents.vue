<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <NoticeBox v-if="!view.intents" variant="note" tone="notice" icon="warning" class="mt-0!">{{ T.intents.unknown }}</NoticeBox>
  <section v-for="(group, i) in groups" :key="group.lead" class="flex flex-col gap-3" :class="i > 0 && 'mt-2'">
    <p class="text-sm text-on-surface-variant">{{ group.lead }}</p>
    <ul class="flex flex-col gap-2">
      <li v-for="{ id, icon, title, name, locked } in group.rows" :key="id">
        <label class="flex items-center gap-4 rounded-(--r-inner) bg-surface-container-high px-4 py-3" :class="!locked && 'cursor-pointer'">
          <Icon :name="icon" :size="24" class="shrink-0 text-on-surface-variant" />
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-medium">{{ title }}</span>
            <span class="block text-xs text-on-surface-variant">{{ name }}</span>
          </span>
          <BaseSwitch :model-value="shown[id]" :disabled="locked" @update:model-value="change({ [id]: $event })" />
        </label>
      </li>
    </ul>
    <NoticeBox v-if="group.approval" variant="note" tone="notice" icon="info" class="mt-0!">{{ T.intents.approval }}</NoticeBox>
  </section>
  <p v-if="problem" role="alert" class="text-xs text-error">{{ problem }}</p>
  <BaseButton v-if="byHand && view.app" variant="secondary" class="self-start" :href="`https://discord.com/developers/applications/${view.app.id}/bot`" target="_blank" rel="noopener noreferrer"><Icon name="open_in_new" :size="20" />{{ T.openPortal }}</BaseButton>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import BaseButton from "../components/BaseButton.vue";
import Icon from "../components/BaseIcon.vue";
import BaseSwitch from "../components/BaseSwitch.vue";
import NoticeBox from "../components/NoticeBox.vue";
import type { IconName } from "../icons.ts";
import { useFooter, useStep } from "./step.ts";
import { RECOMMENDED, type Permissions, type SetupView } from "../../../src/dashboard/contract/setup.ts";
import { T } from "./text.ts";

type Row = { id: keyof Permissions; icon: IconName; title: string; name: string; locked: boolean };
const INTENTS = [
  { id: "messageContent", icon: "chat" },
  { id: "guildMembers", icon: "dashboard" },
] as const;

const props = defineProps<{ view: SetupView }>();
const emit = defineEmits<{ apply: [view: SetupView]; next: []; back: [] }>();
const { busy, problem, send } = useStep((view) => emit("apply", view));

const approval = computed(() => Boolean(props.view.intents?.approval));
const intentsOn = computed(() => Boolean(props.view.intents?.messageContent && props.view.intents.guildMembers));
/** 여기서 켤 수 없어 개발자 포털에서 직접 켜야 한다 */
const byHand = computed(() => !intentsOn.value && (!props.view.intents || approval.value));

const groups = computed(() => {
  const out: Array<{ lead: string; rows: Row[]; approval: boolean }> = [];
  if (props.view.intents) out.push({ lead: T.intents.lead, rows: INTENTS.map(({ id, icon }) => ({ id, icon, ...T.intents.rows[id], locked: approval.value })), approval: approval.value && !intentsOn.value });
  const { lead, title, name } = T.intents.userInstall;
  if (props.view.userInstall !== null) out.push({ lead, rows: [{ id: "userInstall", icon: "person", title, name, locked: false }], approval: false });
  return out;
});

/** 누른 뒤 디스코드에 적용되기를 기다리는 값 */
const waiting = ref<Partial<Permissions>>({});
const shown = computed<Permissions>(() => ({ messageContent: props.view.intents?.messageContent ?? false, guildMembers: props.view.intents?.guildMembers ?? false, userInstall: props.view.userInstall ?? false, ...waiting.value }));

/** 스위치는 바로 바뀌어 보이고, 보내는 동안 더 누른 것은 이어서 보낸다. 실패하면 원래대로 돌아간다 */
async function change(want: Partial<Permissions>) {
  waiting.value = { ...waiting.value, ...want };
  if (busy.value) return;
  for (;;) {
    const sent = waiting.value;
    if (!(await send("/permissions", sent)) || waiting.value === sent) break;
  }
  waiting.value = {};
}

const left = computed(() => (Boolean(props.view.intents) && !approval.value && !intentsOn.value) || props.view.userInstall === true);
useFooter(() => ({
  label: left.value ? T.intents.apply : T.next,
  run: () => (left.value ? change(RECOMMENDED) : emit("next")),
  busy: busy.value,
  back: () => emit("back"),
  skip: left.value && { label: T.later, run: () => emit("next") },
}));
</script>
