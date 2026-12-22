<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <p class="text-sm text-on-surface-variant">{{ T.login.lead }}</p>
  <BaseButton v-if="view.app" variant="secondary" class="self-start" :href="`https://discord.com/developers/applications/${view.app.id}/oauth2`" target="_blank" rel="noopener noreferrer"><Icon name="open_in_new" :size="20" />{{ T.login.open }}</BaseButton>
  <ol class="flex flex-col gap-4">
    <li class="flex gap-3">
      <StepMark :done="view.redirect === 'ok'" :n="1" />
      <div class="min-w-0 flex-1 flex flex-col gap-2">
        <p class="text-sm">{{ T.login.redirect }}</p>
        <div class="flex items-center gap-1 min-h-10 rounded-(--r-inner) bg-surface-container-highest pl-4 pr-1">
          <code class="min-w-0 flex-1 py-2 font-mono text-sm break-all select-all">{{ redirectUrl }}</code>
          <button type="button" :class="iconButton(32, 'plain')" :aria-label="T.copy" v-tooltip.stay="copied ? T.copied : T.copy" @click="copy"><Icon :name="copied ? 'check' : 'content_copy'" :size="20" /></button>
        </div>
        <p v-if="view.redirect === 'ok'" class="text-xs text-(--ok-ink)">{{ T.login.redirectOk }}</p>
        <NoticeBox v-else-if="view.redirect" variant="note" :tone="view.redirect === 'missing' ? 'error' : 'notice'" :icon="view.redirect === 'missing' ? 'error' : 'warning'" class="mt-0!">{{ view.redirect === "missing" ? T.login.redirectMissing : T.login.redirectUnknown }}</NoticeBox>
      </div>
    </li>
    <li class="flex gap-3">
      <StepMark :done="ready" :n="2" />
      <div class="min-w-0 flex-1 flex flex-col gap-2">
        <p class="text-sm">{{ T.login.secret }}</p>
        <div v-if="ready" class="flex items-center gap-2">
          <p class="text-xs text-(--ok-ink)">{{ T.login.secretOk }}</p>
          <BaseButton v-if="!view.settled.secret" variant="text" size="sm" @click="again = true">{{ T.login.secretChange }}</BaseButton>
        </div>
        <SecretInput v-else v-model="secret" :label="T.login.secretLabel" :placeholder="T.login.secretPlaceholder" :problem="problem" :busy="busy" :focused="again" submit-on-paste @submit="check" />
        <p v-if="ready && problem" role="alert" class="text-xs text-error">{{ problem }}</p>
      </div>
    </li>
  </ol>
</template>

<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from "vue";
import BaseButton from "../components/BaseButton.vue";
import Icon from "../components/BaseIcon.vue";
import NoticeBox from "../components/NoticeBox.vue";
import { iconButton } from "../utils/icon-button.ts";
import SecretInput from "./SecretInput.vue";
import StepMark from "./StepMark.vue";
import { useFooter, useStep } from "./step.ts";
import { callbackOf } from "../../../src/rules/login-callback.ts";
import type { SetupView } from "../../../src/dashboard/contract/setup.ts";
import { T } from "./text.ts";

const props = defineProps<{ view: SetupView }>();
const emit = defineEmits<{ apply: [view: SetupView]; next: []; back: [] }>();
const { busy, problem, refuse, send } = useStep((view) => emit("apply", view));

const secret = ref("");
const again = ref(false);
const ready = computed(() => props.view.secret && !again.value);
const missing = computed(() => props.view.redirect === "missing");
const focusNext = useFooter(() => ({
  label: ready.value && missing.value ? T.login.recheck : T.next,
  run: primary,
  busy: busy.value,
  back: () => emit("back"),
  cancel: again.value && keep,
  skip: ready.value && missing.value && { label: T.login.skip, run: () => emit("next") },
}));
const redirectUrl = computed(() => callbackOf(props.view.address?.url ?? ""));

watch(secret, () => refuse(null));

/** 다시 입력하기를 그만두고 확인해 둔 시크릿을 쓴다 */
async function keep() {
  again.value = false;
  secret.value = "";
  await nextTick();
  focusNext();
}

/** 다음을 눌러 확인했고 알릴 것이 없으면 바로 넘어간다. 붙여 넣기만 했으면 확인한 것을 보이고 기다린다 */
async function check(pasted: boolean) {
  if (!secret.value.trim()) return refuse({ reason: "empty" });
  if (!(await send("/secret", { secret: secret.value }))) return;
  secret.value = "";
  again.value = false;
  await nextTick();
  if (!pasted && props.view.redirect === "ok") emit("next");
  else focusNext();
}
async function primary() {
  if (!ready.value) return check(false);
  // 시크릿 없이 보내면 들고 있는 시크릿으로 리디렉션 등록만 확인한다. 시크릿을 확인한 뒤 주소를 바꿨으면 아직 확인하지 않은 상태(null)다
  const before = props.view.redirect;
  if (before === null || missing.value) {
    if (!(await send("/secret")) || before !== null) return;
    await nextTick();
    if (props.view.redirect !== "ok") return;
  }
  emit("next");
}

const copied = ref(false);
let timer = 0;
async function copy() {
  try {
    await navigator.clipboard.writeText(redirectUrl.value);
  } catch {
    return; // 브라우저가 막았다. 주소는 눌러서 통째로 선택된다
  }
  copied.value = true;
  clearTimeout(timer);
  timer = window.setTimeout(() => (copied.value = false), 2000);
}
onUnmounted(() => clearTimeout(timer));
</script>
