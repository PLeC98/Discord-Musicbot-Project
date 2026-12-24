<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 켜기 전에 한 번 묻는 봇 설정. 모두 기본값이 있어 그대로 넘어가도 된다 -->
  <p class="text-sm text-on-surface-variant">{{ T.basics.lead }}</p>
  <div v-if="rows.length" class="grid grid-cols-1 gap-4 @lg/card:grid-cols-2">
    <div v-for="row in rows" :key="row.id" class="min-w-0">
      <span :class="FIELD_LABEL">{{ T.language[row.id].label }}</span>
      <SingleSelect :model-value="valueOf(row.id)" :options="row.options" :label="T.language[row.id].label" class="w-full" @update:model-value="picked[row.id] = $event as Language" />
      <p class="mt-1.5 text-xs text-on-surface-variant">{{ T.language[row.id].help }}</p>
    </div>
  </div>
  <ul class="flex flex-col gap-2">
    <li v-for="{ id, icon } in SWITCHES" :key="id">
      <label class="flex items-center gap-4 rounded-(--r-inner) bg-surface-container-high px-4 py-3 cursor-pointer">
        <Icon :name="icon" :size="24" class="shrink-0 text-on-surface-variant" />
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-medium">{{ T.basics[id].title }}</span>
          <span class="mt-0.5 block text-xs text-on-surface-variant">{{ T.basics[id].body }}</span>
        </span>
        <BaseSwitch v-model="on[id]" />
      </label>
    </li>
  </ul>
  <p v-if="problem" role="alert" class="text-xs text-error">{{ problem }}</p>
</template>

<script setup lang="ts">
import { computed, reactive } from "vue";
import Icon from "../components/BaseIcon.vue";
import BaseSwitch from "../components/BaseSwitch.vue";
import SingleSelect from "../components/SingleSelect.vue";
import type { IconName } from "../icons.ts";
import { FIELD_LABEL } from "../utils/field.ts";
import { BASE_LANGUAGE, type Language } from "../../../src/rules/languages.ts";
import { useFooter, useStep } from "./step.ts";
import type { SetupView } from "../../../src/dashboard/contract/setup.ts";
import { T, setupLanguage } from "./text.ts";

type Row = "bot" | "log";
const SWITCHES: ReadonlyArray<{ id: "sponsorblock" | "invite"; icon: IconName }> = [
  { id: "sponsorblock", icon: "sponsorblock" },
  { id: "invite", icon: "link" },
];
const props = defineProps<{ view: SetupView }>();
const emit = defineEmits<{ apply: [view: SetupView]; next: []; back: [] }>();
const { busy, problem, send } = useStep((view) => emit("apply", view));

const choicesOf = (id: Row) => (id === "bot" ? props.view.language.choices : props.view.language.logChoices);
const picked = reactive<Partial<Record<Row, Language>>>(props.view.basics ? { bot: props.view.basics.bot, log: props.view.basics.log } : {});
/** 고르기 전에는 첫 설정을 진행하는 언어를 따라간다 */
const valueOf = (id: Row): Language => picked[id] ?? (choicesOf(id).some((one) => one.tag === setupLanguage.value) ? setupLanguage.value : BASE_LANGUAGE);
const rows = computed(() => (["bot", "log"] as const).filter((id) => choicesOf(id).length > 1 && !(id === "log" && props.view.settled.logLanguage)).map((id) => ({ id, options: choicesOf(id).map(({ tag, name }) => ({ value: tag, label: name })) })));
/** 처음 값은 봇의 기본값(rules/tunables 의 SPONSORBLOCK_ENABLED, INVITE_COMMAND_ENABLED)과 같다 */
const on = reactive({ sponsorblock: props.view.basics?.sponsorblock ?? true, invite: props.view.basics?.invite ?? true });

async function save() {
  if (await send("/basics", { bot: valueOf("bot"), log: valueOf("log"), ...on })) emit("next");
}
useFooter(() => ({ label: T.next, run: save, busy: busy.value, back: () => emit("back") }));
</script>
