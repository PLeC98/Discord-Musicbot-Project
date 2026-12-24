<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 첫 설정 화면. 한 번에 한 단계만 보인다. 넓으면 왼쪽에 봇과 단계 목록, 오른쪽에 지금 단계. 좁으면 위에 봇, 그 아래에 내용만큼의 카드이고 넘치면 카드 안만 스크롤된다(버튼 줄은 늘 보인다).
       토큰을 확인하면 배경과 색이 그 봇의 프로필 이미지를 따라간다 -->
  <div class="relative max-md:h-dvh md:min-h-dvh flex flex-col">
    <div class="fixed inset-0"><AppWallpaper /></div>
    <SetupHello v-if="hello && view" :choices="view.language.choices" :start="view.language.start" :asks="view.language.choices.length > 1 && !view.language.asked" :into="faceBox" @done="greeted" @landed="faceEmpty = false" @gone="hello = false" />
    <main class="relative flex-1 max-md:min-h-0 flex flex-col items-center md:justify-center p-(--gap-out) md:py-8">
      <!-- 봇이 꺼졌거나 주소에 코드가 없다. 어느 쪽이든 터미널의 주소를 다시 여는 것이 할 일이다 -->
      <section v-if="closed" class="pane w-full max-w-md m-auto rounded-(--r-window) px-6 py-8 flex flex-col items-center gap-4 text-center">
        <span class="size-20 rounded-full bg-error-container text-on-error-container flex items-center justify-center"><Icon name="cloud_off" :size="40" /></span>
        <h1 class="text-title-lg font-semibold">{{ T.closed.title }}</h1>
        <p class="text-sm text-on-surface-variant">{{ T.closed.body }}</p>
      </section>

      <Transition enter-active-class="[transition:opacity_350ms_var(--ease-effects)_180ms,translate_634ms_var(--ease-spring)_180ms] motion-reduce:delay-0!" enter-from-class="opacity-0 translate-y-8" @after-enter="heading?.focus({ preventScroll: true })">
        <div v-if="view && !greeting && !closed" class="w-full max-w-md md:max-w-4xl max-md:flex-1 max-md:min-h-0 flex flex-col md:grid md:grid-cols-[17rem_minmax(0,1fr)] gap-(--gap-in)">
          <!-- 좁은 화면: 카드가 쓰고 남은 위쪽(100cqh)에 봇. 모자라면 이름이 먼저 빠지고 로고는 구석 캡슐 높이까지 작아진다. 이름은 밝은 배경 위에서도 읽히게 캡슐에 담는다 -->
          <div class="md:hidden flex-1 min-h-12 [container-type:size] text-center">
            <div class="h-full flex flex-col items-center justify-center">
              <span class="rounded-full p-1.5" :class="faceRing"><BotFace ref="faceSmall" :app="view.app" size="clamp(2.25rem, 100cqh - 5.25rem, 6rem)" class="ring-3 ring-surface" :empty="faceEmpty" /></span>
              <div class="w-full h-[clamp(0rem,100cqh-4.5rem,3rem)] flex flex-col items-center justify-end transition-opacity effects-fast opacity-0 [@container(min-height:7.5rem)]:opacity-100">
                <p class="pane shrink-0 max-w-full truncate rounded-full px-4 py-1.5 text-title font-semibold">{{ view.app?.name ?? T.title }}</p>
              </div>
            </div>
          </div>

          <!-- 넓은 화면: 봇과 단계 목록. 끝난 단계는 눌러 돌아간다 -->
          <aside class="max-md:hidden pane rounded-(--r-window) p-(--pad-window) flex flex-col gap-6">
            <div class="flex flex-col items-center gap-3 pt-4 text-center">
              <span class="rounded-full p-1.5" :class="faceRing"><BotFace ref="faceLarge" :app="view.app" :size="88" class="ring-3 ring-surface" :empty="faceEmpty" /></span>
              <p class="max-w-full truncate text-title-lg font-semibold">{{ view.app?.name ?? T.title }}</p>
            </div>
            <nav :aria-label="T.title">
              <ol class="flex flex-col">
                <li v-for="(one, i) in STEPS" :key="one">
                  <button type="button" class="w-full flex items-center gap-3 min-h-13 rounded-md px-2 text-left disabled:cursor-default" :class="canGo(one) && 'state-layer cursor-pointer'" :disabled="!canGo(one)" :aria-current="i === at ? 'step' : undefined" @click="go(one)">
                    <StepMark :n="i + 1" :done="i !== at && finished(one)" :current="i === at" large />
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-sm" :class="i === at ? 'font-semibold' : !finished(one) && 'text-on-surface-variant'">{{ stepName(one) }}</span>
                      <span v-if="finished(one) && i !== at && summary[one]" class="block truncate text-xs text-on-surface-variant">{{ summary[one] }}</span>
                    </span>
                  </button>
                </li>
              </ol>
            </nav>
          </aside>

          <section class="pane @container/card max-md:min-h-64 md:shrink-0 rounded-(--r-window) p-(--pad-window) md:p-6 md:min-h-124 flex flex-col">
            <div class="md:hidden mb-4 flex items-center gap-3" role="img" :aria-label="T.stepOf(at + 1, STEPS.length)">
              <span class="flex-1 flex gap-1"><span v-for="(one, i) in STEPS" :key="one" class="h-1 flex-1 rounded-full transition-colors" :class="i <= at ? 'bg-primary' : 'bg-secondary-container'"></span></span>
              <span class="nums text-xs text-on-surface-variant">{{ at + 1 }}/{{ STEPS.length }}</span>
            </div>
            <!-- 단계 사이는 M3 의 앞뒤 이동(공유 축 X): 둘이 같은 쪽으로 움직이고, 나가는 쪽이 다 흐려진 뒤 들어온다. 미끄러진 만큼은 카드 가장자리에서 잘린다.
                 토큰을 확인한 직후에는 화면 색이 봇에 맞춰 바뀌는 중이라, 그동안 넘김을 끄는 규칙(data-shifting)을 이 넘김만 ! 로 이긴다. 움직임 줄이기에서는 바로 바뀐다 -->
            <!-- 위아래 여백은 가장자리의 포커스 고리와 넓힌 터치 영역(tap)이 잘리거나 스크롤을 만들지 않게 하는 자리 -->
            <div ref="pageBox" class="grow -mx-(--pad-window) -mt-1 -mb-4 scroll-py-6 px-(--pad-window) md:-mx-6 md:px-6 overflow-x-clip max-md:min-h-0 max-md:overflow-y-auto overscroll-contain scrollbar-none" :style="pageFade">
              <div ref="pageSize" class="pt-1 pb-4" :inert="moving">
                <Transition
                  mode="out-in"
                  enter-active-class="motion-safe:[transition:opacity_250ms_var(--ease-effects),translate_460ms_var(--ease-spring)]!"
                  leave-active-class="motion-safe:[transition:opacity_160ms_var(--ease-effects),translate_160ms_var(--ease-effects)]!"
                  :enter-from-class="forward ? 'opacity-0 translate-x-8' : 'opacity-0 -translate-x-8'"
                  :leave-to-class="forward ? 'opacity-0 -translate-x-8' : 'opacity-0 translate-x-8'"
                  @before-leave="moving = true"
                  @enter="entered"
                  @after-enter="heading?.focus({ preventScroll: true })"
                >
                  <div :key="view.progress ? 'progress' : step" class="flex flex-col gap-4">
                    <h1 ref="heading" tabindex="-1" class="text-title-lg font-semibold outline-none" :aria-live="view.progress ? 'polite' : undefined">{{ title }}</h1>
                    <SetupProgress v-if="view.progress" :view="view" :progress="view.progress" :target="target" />
                    <StepToken v-else-if="step === 'token'" :view="view" @apply="apply" @next="next" />
                    <StepIntents v-else-if="step === 'intents'" :view="view" @apply="apply" @next="next" @back="back" />
                    <StepAddress v-else-if="step === 'address'" :view="view" @apply="apply" @next="next" @back="back" />
                    <StepLogin v-else-if="step === 'login'" :view="view" @apply="apply" @next="next" @back="back" />
                    <StepBasics v-else-if="step === 'basics'" :view="view" @apply="apply" @next="next" @back="back" />
                    <StepStart v-else :view="view" @apply="apply" @back="back" @go="go" />
                  </div>
                </Transition>
              </div>
            </div>
            <StepFooter v-if="footer && !view.progress" :key="footer.id" ref="footerRow" :now="footer" :first="!before" :inert="moving" />
          </section>
          <!-- 좁은 화면: 카드 아래 여유. 안드로이드 크롬이 화면 아래에 띄우는 알림(탭 닫음)이 버튼 줄을 가리지 않게 한다. 로고가 다 줄어도 모자랄 때만 줄어든다 -->
          <div class="md:hidden -mt-(--gap-in) basis-[12dvh] shrink-1000"></div>
        </div>
      </Transition>
      <!-- 첫 설정을 진행하는 언어. 언제든 바꾸게 카드 밖 구석에 둔다. 지금 글을 읽지 못해도 찾게 지구본과 그 언어로 쓴 이름을 보인다 -->
      <Transition enter-active-class="transition-opacity effects-slow delay-180 motion-reduce:delay-0!" enter-from-class="opacity-0">
        <SingleSelect v-if="view && !greeting && !closed && view.language.choices.length > 1" :model-value="setupLanguage" :options="languageOptions" :label="T.language.setup" :panel-width="224" class="absolute! right-(--gap-out) top-(--gap-out)" trigger-class="pane state-layer h-9 px-3.5 rounded-full flex items-center gap-1.5 text-xs font-medium cursor-pointer" @update:model-value="pickLanguage($event as Language)">
          <template #trigger><Icon name="language" :size="18" />{{ nameOf(setupLanguage) }}</template>
        </SingleSelect>
      </Transition>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, provide, reactive, ref } from "vue";
import { useElementSize } from "@vueuse/core";
import AppWallpaper from "../components/AppWallpaper.vue";
import Icon from "../components/BaseIcon.vue";
import SingleSelect from "../components/SingleSelect.vue";
import { useScrollFade } from "../composables/scroll-fade.ts";
import { releasePageArt, setPageArt } from "../theme/theme.ts";
import BotFace from "./BotFace.vue";
import SetupHello from "./SetupHello.vue";
import SetupProgress from "./SetupProgress.vue";
import StepAddress from "./StepAddress.vue";
import StepBasics from "./StepBasics.vue";
import StepFooter from "./StepFooter.vue";
import StepIntents from "./StepIntents.vue";
import StepLogin from "./StepLogin.vue";
import StepMark from "./StepMark.vue";
import StepStart from "./StepStart.vue";
import StepToken from "./StepToken.vue";
import type { Language } from "../../../src/rules/languages.ts";
import { call } from "./api.ts";
import { useEasedHeight } from "./ease-height.ts";
import { useReveal } from "./reveal.ts";
import { FOOTER, type Footer } from "./step.ts";
import type { SetupView } from "../../../src/dashboard/contract/setup.ts";
import { T, setupLanguage, useSetupLanguage } from "./text.ts";

/** home: 켜진 뒤에 갈 주소. 없으면 정한 대시보드 주소 */
const props = defineProps<{ home?: string }>();

const STEPS = ["token", "intents", "address", "login", "basics", "start"] as const;
type Step = (typeof STEPS)[number];

const view = ref<SetupView | null>(null);
const step = ref<Step>("token");
const closed = ref(false);
/** 첫 화면(인사와 언어 고르기)에서 아직 고르는 중 */
const greeting = ref(false);
/** 첫 화면이 떠 있다. 고른 뒤에도 인사말의 파형이 봇 로고로 모일 때까지 설정 화면 위에 남는다 */
const hello = ref(false);
/** 파형이 닿기 전이라 로고 자리를 비워 둔다 */
const faceEmpty = ref(false);
const faceSmall = ref<InstanceType<typeof BotFace> | null>(null);
const faceLarge = ref<InstanceType<typeof BotFace> | null>(null);
/** 지금 폭에서 보이는 로고의 자리 */
function faceBox(): DOMRect | null {
  const boxes = [faceSmall.value, faceLarge.value].map((one) => (one?.$el as HTMLElement | undefined)?.getBoundingClientRect());
  return boxes.find((box) => box?.width) ?? null;
}
const heading = ref<HTMLElement | null>(null);

const faceRing = computed(() => (view.value?.app ? "bg-[linear-gradient(45deg,var(--md-primary),var(--md-tertiary))]" : "bg-surface-container-highest"));

/** 지금 단계가 버튼 줄에 띄운 것. 단계가 바뀌는 사이에는 앞 단계의 것이 남는다 */
const footer = ref<Footer | null>(null);
const footerRow = ref<InstanceType<typeof StepFooter> | null>(null);
provide(FOOTER, { now: footer, focus: () => footerRow.value?.focus() });
/** 앞 단계가 나가는 중. 남은 버튼이나 입력란의 Enter 가 다시 눌려 한 단계를 건너뛰지 않게 막는다 */
const moving = ref(false);
/** 마지막으로 옮긴 쪽 */
const forward = ref(true);
const pageBox = ref<HTMLElement | null>(null);
const pageSize = ref<HTMLElement | null>(null);
useEasedHeight(pageBox, pageSize);
useReveal(pageSize);
const { height: pageHeight } = useElementSize(pageSize);
const pageFade = useScrollFade(
  pageBox,
  () => true,
  24,
  () => pageHeight.value,
);
function entered() {
  moving.value = false;
  pageBox.value?.scrollTo(0, 0);
}

const at = computed(() => STEPS.indexOf(step.value));
const target = computed(() => props.home ?? view.value?.address?.url ?? "/");
const stepName = (one: Step) => (one === "start" && view.value && !view.value.starts ? T.start.save : T.steps[one]);
const title = computed(() => {
  const progress = view.value?.progress;
  if (!progress) return stepName(step.value);
  if (progress.failed !== null) return progress.phase === "save" ? T.progress.saveFailedTitle : T.progress.failedTitle;
  if (!view.value?.starts) return progress.done ? T.progress.saved : T.progress.saving;
  return progress.done ? T.progress.done : T.progress.title;
});

/** 넣지 않고도 넘어갈 수 있는 단계(봇 권한) 중 지난 것. 값만으로는 지났는지 알 수 없다 */
const passed = reactive(new Set<Step>());
const applied = (now: SetupView) => Boolean(now.intents?.messageContent && now.intents.guildMembers && !now.userInstall);

/** 다음으로 갈 수 있게 끝난 단계인지 */
function finished(one: Step): boolean {
  const now = view.value;
  if (!now) return false;
  if (one === "token") return Boolean(now.app);
  if (one === "intents") return Boolean(now.app) && (applied(now) || passed.has(one));
  if (one === "address") return Boolean(now.address);
  if (one === "login") return now.secret && now.redirect !== null;
  if (one === "basics") return now.settled.basics || now.basics !== null;
  return Boolean(now.progress?.done);
}
/** 물을 것이 없는 단계: 이미 정해진 값, 이미 권장대로인 권한 */
function skipped(one: Step): boolean {
  const now = view.value;
  if (!now) return false;
  if (one === "token") return now.settled.token;
  if (one === "intents") return applied(now);
  if (one === "address") return now.settled.address;
  if (one === "basics") return now.settled.basics;
  return one === "login" && now.settled.secret && now.redirect === "ok";
}
/** 앞 단계가 모두 끝났으면 갈 수 있다. 답을 기다리는 중에 떠나면 그 답을 받을 단계가 없어 막는다 */
const canGo = (one: Step) => one !== step.value && !view.value?.progress && !footer.value?.busy && !skipped(one) && STEPS.slice(0, STEPS.indexOf(one)).every(finished);

const summary = computed<Partial<Record<Step, string>>>(() => {
  const now = view.value;
  if (!now) return {};
  return {
    token: now.settled.token ? T.done.settled : (now.app?.name ?? ""),
    intents: applied(now) ? T.done.applied : T.done.notApplied,
    address: now.settled.address ? T.done.settled : (now.address?.url ?? ""),
    login: now.settled.secret ? T.done.settled : T.done.login,
    basics: now.language.choices.length > 1 && now.basics ? nameOf(now.basics.bot) : "",
  };
});

function go(one: Step) {
  forward.value = STEPS.indexOf(one) > at.value;
  moving.value = true;
  step.value = one;
}
function next() {
  if (moving.value) return;
  passed.add(step.value);
  const rest = STEPS.slice(at.value + 1).find((one) => !skipped(one));
  if (rest) go(rest);
}
/** 이전으로 갈 단계. 앞이 모두 물을 것 없는 단계면 없다 */
const before = computed(() => STEPS.slice(0, at.value).findLast((one) => !skipped(one)));
function back() {
  if (!moving.value && before.value) go(before.value);
}

/** 새로고침해도 이어지게 이 탭에만 둔다 */
const LANGUAGE_KEY = "setup:language";
const nameOf = (tag: Language) => view.value?.language.choices.find((one) => one.tag === tag)?.name ?? tag;
const languageOptions = computed(() => (view.value?.language.choices ?? []).map(({ tag, name }) => ({ value: tag, label: name })));
function pickLanguage(tag: Language) {
  sessionStorage.setItem(LANGUAGE_KEY, tag);
  void useSetupLanguage(tag);
}
async function greeted(tag: Language) {
  sessionStorage.setItem(LANGUAGE_KEY, tag);
  // 그 언어를 받지 못해도 넘어간다. 봇이 꺼진 것이면 다음 요청이 알린다
  await useSetupLanguage(tag).catch(() => undefined);
  greeting.value = false;
}

const ART = Symbol("setup");
/** 켜지는 동안 과정을 다시 묻는 간격(ms) */
const POLL_MS = 500;
/** 켜지는 동안 답이 이만큼 이어서 없으면 봇이 꺼진 것으로 본다(번) */
const LOST_MAX = 20;
let poll = 0;
let lost = 0;

/** 처음 받은 상태: 언어를 고르게 할지, 어느 단계부터 보일지 정한다 */
function start(now: SetupView) {
  const kept = sessionStorage.getItem(LANGUAGE_KEY);
  greeting.value = hello.value = faceEmpty.value = !kept && !now.progress;
  void useSetupLanguage(now.language.choices.find((one) => one.tag === kept)?.tag ?? now.language.start);
  // 새로고침하면 지난 단계의 기억이 없다. 그 뒤의 값이 있으면 지난 것이다
  if (now.address && !now.settled.address) passed.add("intents");
  step.value = now.progress ? "start" : (STEPS.find((one) => !skipped(one) && !finished(one)) ?? "start");
}

function apply(now: SetupView) {
  const before = view.value;
  // 다른 봇이면 권한 단계를 다시 지난다
  if (before?.app?.id !== now.app?.id) passed.delete("intents");
  if (now.progress) forward.value = true;
  view.value = now;
  if (!before) start(now);
  if (now.app?.iconUrl) setPageArt(ART, now.app.iconUrl, "avatar");
  else releasePageArt(ART);
  clearTimeout(poll);
  if (now.progress && !now.progress.done && now.progress.failed === null) poll = window.setTimeout(load, POLL_MS);
}

async function load() {
  const answer = await call("GET", "");
  if ("view" in answer) {
    lost = 0;
    closed.value = false;
    return apply(answer.view);
  }
  const now = view.value;
  if (!now?.progress) return void (closed.value = true);
  // 켜지는 동안 잠깐 끊긴 것이면 다시 묻는다
  if (answer.refusal.reason === "network" && ++lost < LOST_MAX) poll = window.setTimeout(load, POLL_MS);
  else view.value = { ...now, progress: { ...now.progress, failed: T.progress.lost } };
}

onMounted(load);
onUnmounted(() => {
  clearTimeout(poll);
  releasePageArt(ART);
});
</script>
