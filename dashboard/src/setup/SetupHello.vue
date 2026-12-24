<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 첫 설정의 첫 화면. 설명 없이 언어를 고르게 한다: 인사말이 언어마다 돌아가며 나오고, 그 언어의 이름이 함께 켜진다.
       고를 것이 없으면(언어가 하나, 터미널에서 이미 골랐다) 인사만 하고 스스로 넘어간다. 그때는 아무 데나 누르면 바로 넘어간다.
       넘어갈 때는 인사말의 파형만 남아 설정 화면의 봇 로고로 모인다. 나머지는 먼저 빠진다.
       모일 때까지는 이 화면이 누르기를 받아, 두 번 누른 것이 아직 다 나타나지 않은 설정 화면에 닿지 않는다 -->
  <div class="fixed inset-0 z-10 flex flex-col items-center overflow-y-auto px-5" :class="[asks && 'justify-center-safe gap-[8.5vh] pt-[0.5vh]', landed && 'pointer-events-none']" @click="!asks && pick(at)">
    <div class="absolute inset-0 pointer-events-none transition-opacity effects-slow" :class="picked && 'opacity-0'" aria-hidden="true" :style="glow"></div>
    <div class="relative w-full max-w-5xl flex items-center" :class="asks ? 'h-[clamp(8rem,32vh,18rem)] shrink-0' : 'flex-1 min-h-48'"><HelloWave :text="greeting.hello" :leaving="Boolean(picked)" :into="into" class="transition-opacity effects-fast" :class="[asks ? 'h-full' : 'h-[min(40vh,20rem)]', landed && 'opacity-0']" @landed="land" /></div>

    <div v-if="asks" class="relative w-full flex flex-col items-center shrink-0 gap-5 [transition:opacity_160ms_var(--ease-effects),translate_460ms_var(--ease-spring)]" :class="picked && 'opacity-0 -translate-y-8'">
      <Icon name="language" :size="32" class="shrink-0 text-on-surface-variant" />
      <!-- 적으면 버튼을 나란히, 많으면 한 이름만 또렷한 휠. 손대기 전까지 인사말과 함께 스스로 돈다 -->
      <LanguageWheel v-if="many" v-model="at" :choices="shown" :inert="Boolean(picked)" @touched="held = true" @pick="pick(at)" />
      <div v-else role="group" aria-label="Language" class="w-full max-w-3xl grid gap-3 sm:flex sm:justify-center" @pointerleave="held = false">
        <button v-for="(one, i) in shown" :key="one.tag" type="button" :lang="one.tag" class="state-layer h-14 min-w-0 sm:min-w-40 px-6 rounded-full text-title font-medium truncate cursor-pointer effects-slow transition-colors" :class="i === at ? 'bg-primary text-on-primary' : 'bg-secondary-container text-on-secondary-container'" :disabled="Boolean(picked)" @pointerenter="$event.pointerType === 'mouse' && hold(i)" @focus="hold(i)" @blur="held = false" @click.stop="pick(i)">
          {{ one.name }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import Icon from "../components/BaseIcon.vue";
import { dark } from "../theme/theme.ts";
import type { Language } from "../../../src/rules/languages.ts";
import HelloWave from "./HelloWave.vue";
import LanguageWheel from "./LanguageWheel.vue";
import type { LanguageChoice } from "../../../src/dashboard/contract/setup.ts";

/** start: 먼저 인사할 언어, asks: 언어를 고르게 한다, into: 설정 화면의 봇 로고 자리(아직 없으면 null) */
const props = defineProps<{ choices: readonly LanguageChoice[]; start: Language; asks: boolean; into: () => DOMRect | null }>();
/** done: 정했다(설정 화면을 띄운다), landed: 파형이 로고 자리에 닿았다, gone: 이 화면을 걷어도 된다 */
const emit = defineEmits<{ done: [tag: Language]; landed: []; gone: [] }>();

/** 인사말 하나를 보이는 시간, 고르지 않을 때 인사하고 넘어가기까지, 파형이 로고와 서로 바뀌는 시간(ms) */
const EACH_MS = 4000;
const GREET_MS = 2600;
const SWAP_MS = 180;

// 인사말 뒤의 빛. 색 역할은 파스텔이라 어두운 면에 섞으면 회색이 된다. 색상만 따오고 진하기는 여기서 정한다
const glow = computed(() => {
  const tone = dark.value ? "0.48 0.15" : "0.86 0.09";
  const light = (role: string, at: string) => `radial-gradient(${at}, oklch(from var(--md-${role}) ${tone} h / 0.55), transparent 72%)`;
  return { backgroundImage: [light("primary", "48% 42% at 32% 40%"), light("tertiary", "46% 40% at 70% 44%")].join(", ") };
});

/** 이보다 많으면 버튼 대신 휠 */
const FEW_MAX = 4;
/** 휠을 돌리는 동안에는 인사말을 바꾸지 않고, 멈추고 이만큼 지나면 바꾼다(ms) */
const REST_MS = 160;

// 디스코드의 언어 목록처럼 그 언어로 쓴 이름의 차례
const byName = new Intl.Collator("en-US").compare;
const shown = [...props.choices].sort((a, b) => byName(a.name, b.name));
const many = props.asks && shown.length > FEW_MAX;

const at = ref(
  Math.max(
    shown.findIndex((one) => one.tag === props.start),
    0,
  ),
);
const now = computed(() => shown[at.value]);
const greeting = ref(now.value);
let resting = 0;
watch(now, (one) => {
  clearTimeout(resting);
  resting = window.setTimeout(() => (greeting.value = one), many && held.value ? REST_MS : 0);
});
/** 가리키거나 포커스한 언어가 있거나 휠에 손댔으면 스스로 돌지 않는다 */
const held = ref(false);
const picked = ref<Language | null>(null);

function hold(i: number) {
  if (picked.value) return;
  held.value = true;
  at.value = i;
}
function pick(i: number) {
  if (picked.value) return;
  at.value = i;
  picked.value = shown[i].tag;
  emit("done", shown[i].tag);
}

const landed = ref(false);
function land() {
  landed.value = true;
  emit("landed");
  window.setTimeout(() => emit("gone"), SWAP_MS);
}

const timer = props.asks
  ? window.setInterval(() => {
      if (!held.value && !picked.value) at.value = (at.value + 1) % shown.length;
    }, EACH_MS)
  : window.setTimeout(() => pick(at.value), GREET_MS);
onUnmounted(() => {
  clearTimeout(timer);
  clearTimeout(resting);
});
</script>
