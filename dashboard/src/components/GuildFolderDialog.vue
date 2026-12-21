<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 폴더 설정 창: 이름과 색. 이름을 비우면 안의 서버 이름으로 부른다(placeholder 가 그 이름) -->
  <BaseDialog :open="open" width="sm" class="flex flex-col gap-4" :aria-label="T.title" @close="open = false">
    <h3 class="text-xl font-round font-semibold">{{ T.title }}</h3>
    <label class="block">
      <span :class="FIELD_LABEL">{{ T.name }}</span>
      <input ref="nameEl" v-model="name" type="text" :maxlength="LAYOUT_LIMITS.name" autocomplete="off" :placeholder="fallback" :class="[FIELD, 'w-full']" @keydown.enter="!composing($event) && save()" />
    </label>
    <div>
      <span :class="FIELD_LABEL" :id="colorLabel">{{ T.color }}</span>
      <div class="flex flex-wrap gap-2" role="radiogroup" :aria-labelledby="colorLabel">
        <button v-for="one in choices" :key="one.id" type="button" role="radio" :aria-checked="color === one.value" :aria-label="one.label" v-tooltip="one.label" class="tap relative size-9 rounded-full cursor-pointer flex items-center justify-center ring-offset-2 ring-offset-surface-container-high transition-shadow effects-fast" :class="color === one.value ? 'ring-2 ring-on-surface' : ''" :style="{ background: one.swatch }" @click="color = one.value">
          <Icon v-if="color === one.value" name="check" :size="20" :weight="600" class="text-white mix-blend-difference" />
        </button>
      </div>
    </div>
    <div class="flex justify-end gap-2">
      <BaseButton variant="ghost" @click="open = false">{{ text.common.cancel }}</BaseButton>
      <BaseButton @click="save">{{ T.save }}</BaseButton>
    </div>
  </BaseDialog>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from "vue";
import BaseDialog from "./BaseDialog.vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import { FIELD, FIELD_LABEL } from "../utils/field.ts";
import { composing } from "../utils/dom.ts";
import { FOLDER_COLORS, LAYOUT_LIMITS, type FolderColor, type LayoutFolder } from "../../../src/rules/guild-layout.ts";
import { folderColor } from "../utils/folder-color.ts";
import { text } from "../text/index.ts";

/** folder: 고칠 폴더, fallback: 이름을 비웠을 때 부를 이름 */
const props = defineProps<{ folder: LayoutFolder | null; fallback: string }>();
const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ save: [change: { name: string; color: FolderColor | null }] }>();
const T = computed(() => text.servers.layout.dialog);

const name = ref("");
const color = ref<FolderColor | null>(null);
const nameEl = ref<HTMLInputElement | null>(null);
const colorLabel = useId();
const choices = computed(() => [{ id: "none", value: null, label: T.value.noColor, swatch: folderColor(null) }, ...FOLDER_COLORS.map((one) => ({ id: one, value: one, label: text.servers.layout.colors[one], swatch: folderColor(one) }))]);

watch(open, async (now) => {
  if (!now) return;
  name.value = props.folder?.name ?? "";
  color.value = props.folder?.color ?? null;
  await nextTick();
  nameEl.value?.focus();
});

function save() {
  emit("save", { name: name.value, color: color.value });
  open.value = false;
}
</script>
