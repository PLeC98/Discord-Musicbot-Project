<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <p class="text-sm text-on-surface-variant">{{ T.address.lead }}</p>
  <div role="radiogroup" :aria-label="T.steps.address" class="grid grid-cols-1 gap-2 @lg/card:grid-cols-2">
    <button v-for="one in PLACES" :key="one.id" type="button" role="radio" :aria-checked="place === one.id" class="state-layer flex items-start gap-3 rounded-(--r-inner) px-4 py-3 text-left cursor-pointer transition-colors" :class="place === one.id ? 'bg-secondary-container text-on-secondary-container' : 'bg-surface-container-high'" @click="choose(one.id)">
      <Icon :name="one.icon" :size="24" :fill="place === one.id" class="shrink-0" />
      <span class="min-w-0 flex-1">
        <span class="block text-sm font-medium">{{ textOf(one.id).title }}</span>
        <span class="mt-0.5 block text-xs" :class="place !== one.id && 'text-on-surface-variant'">{{ textOf(one.id).body }}</span>
      </span>
      <Icon :name="place === one.id ? 'radio_button_checked' : 'radio_button_unchecked'" :size="20" class="shrink-0" />
    </button>
  </div>

  <CollapseTransition>
    <div v-if="place === 'other'" class="flex flex-col gap-2">
      <label class="block">
        <span :class="FIELD_LABEL">{{ T.address.label }}</span>
        <input :value="url" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://music.example.com" :aria-invalid="Boolean(problem) && !portProblem" :class="[FIELD, 'w-full font-mono', problem && !portProblem && 'border-error!']" @input="edit(valueOf($event))" @keydown.enter="!composing($event) && primary()" />
      </label>
      <p v-if="problem && !portProblem" role="alert" class="-mt-1 text-xs text-error">{{ problem }}</p>
      <!-- 그 주소로 열리려면 갖춰져 있어야 할 것. 넣는 동안 보여서, 다음을 누른 뒤에 읽을 것이 남지 않게 한다 -->
      <p v-if="note && !problem" class="-mt-1 text-xs text-on-surface-variant">{{ note }}</p>
      <a :href="GUIDE" target="_blank" rel="noopener noreferrer" class="self-start inline-flex items-center gap-1 text-xs text-primary hover:underline">{{ T.address.guide }}<Icon name="open_in_new" :size="14" /></a>
    </div>
  </CollapseTransition>

  <div>
    <button type="button" class="tap flex items-center gap-1 text-sm text-on-surface-variant cursor-pointer hover:text-on-surface" :aria-expanded="advanced" @click="advanced = !advanced"><Icon name="expand_more" :size="20" class="transition-transform spring-fast" :class="advanced && 'rotate-180'" />{{ T.address.advanced }}</button>
    <CollapseTransition>
      <div v-if="advanced" class="pt-3">
        <label class="block w-32">
          <span :class="FIELD_LABEL">{{ T.address.port }}</span>
          <input :value="port" inputmode="numeric" autocomplete="off" :aria-invalid="portProblem" :class="[FIELD, 'w-full font-mono', portProblem && 'border-error!']" @input="editPort(valueOf($event))" @keydown.enter="!composing($event) && primary()" />
        </label>
      </div>
    </CollapseTransition>
    <p v-if="problem && (portProblem || place === 'local')" role="alert" class="mt-1 text-xs text-error">{{ problem }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import Icon from "../components/BaseIcon.vue";
import CollapseTransition from "../components/CollapseTransition.vue";
import type { IconName } from "../icons.ts";
import { composing, valueOf } from "../utils/dom.ts";
import { FIELD, FIELD_LABEL } from "../utils/field.ts";
import { PROJECT_REPO } from "../../../src/rules/project-source.ts";
import { useFooter, useStep } from "./step.ts";
import type { SetupView } from "../../../src/dashboard/contract/setup.ts";
import { T } from "./text.ts";

type Place = "local" | "other";
const PLACES: ReadonlyArray<{ id: Place; icon: IconName }> = [
  { id: "local", icon: "computer" },
  { id: "other", icon: "public" },
];
const GUIDE = `${PROJECT_REPO}/blob/HEAD/docs/dashboard-network.md`;

const props = defineProps<{ view: SetupView }>();
const emit = defineEmits<{ apply: [view: SetupView]; next: []; back: [] }>();
const { busy, reason, problem, refuse, send } = useStep((view) => emit("apply", view));

/** 다른 기기에서 열었으면 "이 기기"가 봇의 기기가 아니다 */
const textOf = (id: Place) => T.address[id === "local" && props.view.remote ? "localRemote" : id];
const known = props.view.address;
// 다른 기기에서 열었으면 이 기기에서만 여는 주소로는 그 사람이 로그인하지 못한다
const place = ref<Place>(known ? (known.kind === "local" ? "local" : "other") : props.view.remote ? "other" : "local");
const url = ref(known && known.kind !== "local" ? known.url : "");
const port = ref(String(known?.port ?? props.view.defaultPort));
const advanced = ref(port.value !== String(props.view.defaultPort));

const portProblem = computed(() => reason.value === "port-bad" || reason.value === "port-used" || reason.value === "port-denied");
const validPort = computed(() => /^\d+$/.test(port.value.trim()) && Number(port.value) >= 1 && Number(port.value) <= 65535);
/** 넣은 주소에 맞는 안내. 형식만 보고 고르고(사설 IP 인지는 서버가 판정한다) 주소가 아직 완성되지 않았으면 빈 글 */
const note = computed(() => {
  if (!URL.canParse(url.value)) return "";
  const { protocol, hostname } = new URL(url.value);
  if (protocol === "https:" && hostname.includes(".")) return validPort.value ? T.address.notes.https(Number(port.value)) : "";
  return protocol === "http:" && /^(?!127\.)\d+(\.\d+){3}$/.test(hostname) ? T.address.notes.lan : "";
});

function edit(value: string) {
  url.value = value;
  refuse(null);
}
function editPort(value: string) {
  port.value = value;
  refuse(null);
}
function choose(next: Place) {
  place.value = next;
  refuse(null);
}

async function primary() {
  const other = place.value === "other";
  if (other && !url.value.trim()) return refuse({ reason: "empty" });
  if (!(await send("/address", { url: other ? url.value : "", port: Number(port.value) }))) {
    if (portProblem.value) advanced.value = true;
    return;
  }
  emit("next");
}
useFooter(() => ({ label: T.next, run: primary, busy: busy.value, back: () => emit("back") }));
</script>
