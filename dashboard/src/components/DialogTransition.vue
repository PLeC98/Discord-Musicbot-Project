<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 대화상자 전환. 바깥 요소(막) 하나만 감싸고, 레이어(막의 첫 자식)에는 dialog-panel 을 붙인다 -->
  <Transition v-if="from" :css="false" @enter="enter" @leave="leave">
    <slot />
  </Transition>
  <Transition v-else name="dialog" :duration="DIALOG_MS">
    <slot />
  </Transition>
</template>

<script setup lang="ts">
import { DIALOG_MS } from "../utils/motion.ts";
import { MORPH_BACK_MS, morphIn, morphOut, type MorphParts } from "../utils/container-transform.ts";

/** from: 있으면 레이어가 그 요소(누른 카드, 버튼)에서 커져 나오고 닫으면 그리로 줄어든다. 열고 닫을 때마다 부른다(그새 없어졌으면 null) */
const props = defineProps<{ from?: () => HTMLElement | null }>();

const SCRIM_MS = 250;
const ease = () => getComputedStyle(document.documentElement).getPropertyValue("--ease-effects").trim() || "ease";
function partsOf(el: Element): MorphParts | null {
  const panel = el.firstElementChild;
  if (!(panel instanceof HTMLElement)) return null;
  return { clip: panel, surface: panel, panel, content: [...panel.children].filter((c) => c instanceof HTMLElement), radius: getComputedStyle(panel).borderTopLeftRadius };
}
// 막은 투명도가 아니라 바탕색으로 나타나고 사라진다(투명도를 주면 안의 판과 레이어까지 같이 흐려진다)
function scrim(el: Element, show: boolean, duration: number) {
  const color = getComputedStyle(el).backgroundColor;
  const frames = [{ backgroundColor: "transparent" }, { backgroundColor: color }];
  el.animate(show ? frames : frames.reverse(), { duration, easing: ease(), fill: show ? "none" : "forwards" });
}
function enter(el: Element, done: () => void) {
  scrim(el, true, SCRIM_MS);
  const parts = partsOf(el);
  if (parts) morphIn(parts, props.from?.() ?? null, done);
  else done();
}
function leave(el: Element, done: () => void) {
  scrim(el, false, MORPH_BACK_MS);
  const parts = partsOf(el);
  if (parts) morphOut(parts, props.from?.() ?? null, done);
  else done();
}
</script>
