<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- M3 대화상자의 막과 레이어. 바깥, Esc, 기기의 뒤로 가기를 누르면 close를 내고 닫을지는 부모 컴포넌트가 정한다. class, aria-label 같은 속성은 레이어에 붙는다 -->
  <Teleport to="body">
    <DialogTransition :from="from">
      <div v-if="open" class="fixed inset-0 bg-black/50 flex justify-center p-4" :class="[layer === 'session' ? 'z-400' : 'z-300', place === 'top' ? 'items-start pt-[12dvh]' : 'items-center']" :style="frame" @click.self="outside && emit('close')">
        <div ref="panel" v-bind="$attrs" :role="role" aria-modal="true" class="dialog-panel rounded-2xl bg-surface-container-high" :class="[WIDTHS[width], scroll && (frame ? SCROLL_FRAMED : SCROLL), padClass, from && 'relative']">
          <slot />
        </div>
      </div>
    </DialogTransition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import DialogTransition from "./DialogTransition.vue";
import { useCloseLayer } from "../composables/close-layer.ts";
import { useOverflowing } from "../composables/overflowing.ts";

defineOptions({ inheritAttrs: false });

type Width = "sm" | "md" | "lg" | "xl" | "3xl" | "4xl" | "fit";

/**
 * width: 레이어의 최대 폭(fit은 26rem ~ 48rem 안의 내용 폭). scroll: 레이어가 화면보다 길면 레이어 안에서 스크롤한다.
 * padding: editor는 보는 창을 넓게 쓰는 편집 창의 여백(20px)으로, 그 창의 폭 추산이 이 값에 기댄다. none은 여백을 안쪽 내용이 알아서 둔다.
 * outside: 바깥을 누르면 닫는가. layer: session이면 세션 띠 층(z 400)에 뜬다.
 * place: top이면 레이어를 화면 위쪽에 붙인다(내용이 늘고 줄어도 레이어 윗부분이 움직이지 않는다. 검색 팝업).
 * from: 레이어가 커져 나오고 줄어들어 돌아갈 요소를 돌려준다(DialogTransition). 그때 레이어는 relative 가 된다(움직이는 판보다 위에 그려지게).
 * frame: 막의 안쪽 여백(padding 스타일). 레이어는 그 안에 놓이고, scroll 이면 높이도 그 안에 맞춘다
 */
const props = withDefaults(defineProps<{ open: boolean; width?: Width; role?: "dialog" | "alertdialog"; scroll?: boolean; padding?: "dialog" | "editor" | "none"; outside?: boolean; layer?: "dialog" | "session"; place?: "center" | "top"; from?: () => HTMLElement | null; frame?: Record<string, string> }>(), { width: "sm", role: "dialog", scroll: false, padding: "dialog", outside: true, layer: "dialog", place: "center" });
const emit = defineEmits<{ close: [] }>();

const WIDTHS: Record<Width, string> = {
  sm: "w-full max-w-sm",
  md: "w-full max-w-md",
  lg: "w-full max-w-lg",
  xl: "w-full max-w-xl",
  "3xl": "w-full max-w-3xl",
  "4xl": "w-full max-w-4xl",
  fit: "w-fit min-w-[min(26rem,100%)] max-w-[min(48rem,100%)]",
};
// 스크롤바 트랙은 위아래를 레이어의 둥근 모서리만큼 비운다(WebKit 계열만)
const SCROLL = "max-h-[calc(100dvh-2rem)] overflow-y-auto [&::-webkit-scrollbar-track]:my-(--sb-inset-dialog)";
const SCROLL_FRAMED = "max-h-full overflow-y-auto [&::-webkit-scrollbar-track]:my-(--sb-inset-dialog)";

const panel = ref<HTMLElement | null>(null);
const overflowing = useOverflowing(panel);
const PADDING = { dialog: "p-6", editor: "p-5", none: "" } as const;
// 넘치는 동안은 스크롤바 폭(3px)만큼 오른쪽 여백을 줄여 막대까지가 왼쪽 여백과 같게 한다
const padClass = computed(() => (props.padding === "dialog" && props.scroll && overflowing.value ? "py-6 pl-6 pr-5.25" : PADDING[props.padding]));

useCloseLayer(
  computed(() => props.open),
  () => emit("close"),
);

/** panel: 레이어 요소(크기를 재는 쪽이 쓴다) */
defineExpose({ panel });
</script>
