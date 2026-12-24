<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 토큰, 시크릿 입력란. 가려서 보이고 눈 버튼으로 잠깐 본다.
       비밀번호 칸(type=password)으로 두면 값을 확인해 칸이 사라질 때 브라우저가 비밀번호로 저장할지 묻고, autocomplete="off" 로는 막히지 않는다.
       그래서 글자 칸을 점으로 가려 보인다. text 가 아니라 search 인 까닭은 SearchInput 과 같다(안드로이드 크롬의 자동 채우기 바). search 는 Esc 를 누르면 값을 지우므로 막는다. data-* 는 확장 프로그램형 비밀번호 관리자에게 건너뛰라고 알린다(1Password, LastPass, Bitwarden, Dashlane) -->
  <div class="min-w-0">
    <label :for="id" :class="FIELD_LABEL">{{ label }}</label>
    <div class="relative">
      <input
        :id="id"
        ref="field"
        :value="model"
        :type="MASKS || shown ? 'search' : 'password'"
        data-1p-ignore
        data-lpignore="true"
        data-bwignore
        data-form-type="other"
        autocomplete="off"
        autocapitalize="off"
        enterkeyhint="done"
        spellcheck="false"
        :placeholder="placeholder"
        :readonly="busy"
        :aria-invalid="Boolean(problem)"
        :aria-describedby="problem ? `${id}-problem` : undefined"
        :class="[FIELD, 'w-full pr-12 font-mono placeholder:font-sans [&::-webkit-search-cancel-button]:hidden', !shown && model && '[-webkit-text-security:disc]', problem && 'border-error!']"
        @input="typed"
        @keydown.esc.prevent
        @keydown.enter="!composing($event) && emit('submit', false)"
      />
      <span class="absolute right-1 top-1">
        <button type="button" :class="iconButton(32, 'plain')" :aria-label="shown ? T.hide : T.show" v-tooltip="shown ? T.hide : T.show" @click="shown = !shown"><Icon :name="shown ? 'visibility_off' : 'visibility'" :size="20" /></button>
      </span>
    </div>
    <p v-if="problem" :id="`${id}-problem`" role="alert" class="mt-1 text-xs text-error">{{ problem }}</p>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onMounted, ref, useId } from "vue";
import Icon from "../components/BaseIcon.vue";
import { FIELD, FIELD_LABEL } from "../utils/field.ts";
import { composing, valueOf } from "../utils/dom.ts";
import { iconButton } from "../utils/icon-button.ts";
import { T } from "./text.ts";

/** 글자를 점으로 가리는 CSS 를 아는 브라우저인가. 모르면(Firefox 113 까지) 비밀번호 칸으로 둔다 */
const MASKS = CSS.supports("-webkit-text-security", "disc");

/** submitOnPaste: 붙여 넣으면 바로 submit 을 낸다, focused: 나타나면 바로 입력을 받는다 */
const props = withDefaults(defineProps<{ label: string; placeholder?: string; problem?: string; busy?: boolean; submitOnPaste?: boolean; focused?: boolean }>(), { placeholder: "", problem: "", busy: false, submitOnPaste: false, focused: false });
/** pasted: 누른 것이 아니라 붙여 넣어서 낸다 */
const emit = defineEmits<{ submit: [pasted: boolean] }>();
const model = defineModel<string>({ default: "" });
const id = useId();
const shown = ref(false);
const field = ref<HTMLInputElement | null>(null);
onMounted(() => props.focused && field.value?.focus());

// paste 이벤트는 값이 들어오기 전에 온다. 들어온 뒤의 input 에서 붙여 넣은 것인지 가린다
function typed(e: Event) {
  model.value = valueOf(e);
  if (props.submitOnPaste && (e as InputEvent).inputType === "insertFromPaste") void nextTick(() => emit("submit", true));
}
</script>
