<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 언어 카드의 로그 언어. DB를 열기 전부터 쓰는 값이라 운영 설정값이 아니라 접속 정보와 함께 저장된다. 환경 변수로 정했으면 읽기 전용 -->
  <div v-if="view" class="grid grid-cols-1 gap-3 @md/card:grid-cols-2">
    <div class="min-w-0">
      <span :class="FIELD_LABEL" class="flex items-center gap-1">{{ text.setup.language.log.label }}<Icon name="info" :size="14" class="cursor-help" v-tooltip="T.tip" /><Icon v-if="view.preset.logLanguage" name="lock" :size="14" v-tooltip="text.connection.presetTip" /></span>
      <SingleSelect v-model="draft" :options="OPTIONS" :disabled="view.preset.logLanguage || busy" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import axios from "axios";
import Icon from "./BaseIcon.vue";
import SingleSelect from "./SingleSelect.vue";
import { useSaveTarget } from "../composables/save-targets.ts";
import { notifyDone, notifyProblem } from "../composables/toasts.ts";
import { FIELD_LABEL } from "../utils/field.ts";
import type { Option } from "../utils/options.ts";
import { infoOf } from "../../../src/rules/languages.ts";
import { LOG_LANGUAGES } from "../../../src/infra/log/language.ts";
import type { ConnectionView } from "../../../src/dashboard/contract/connection.ts";
import { text } from "../text/index.ts";
const T = text.connection.logLanguage;

const props = defineProps<{ canRestart: boolean }>();
const OPTIONS: Option[] = LOG_LANGUAGES.map((tag) => ({ value: tag, label: infoOf(tag).name }));
const view = ref<ConnectionView | null>(null);
const draft = ref("");
const busy = ref(false);
// 저장한 값이 없으면 봇이 OS 언어로 고른 것을 보여 준다
const kept = computed(() => view.value?.logLanguage.saved ?? view.value?.logLanguage.now ?? "");
const dirty = computed(() => Boolean(view.value) && draft.value !== kept.value);

function show(next: ConnectionView) {
  view.value = next;
  draft.value = kept.value;
}
onMounted(async () => {
  try {
    show((await axios.get<ConnectionView>("/api/admin/connection")).data);
  } catch (error) {
    notifyProblem(error, text.connection.loadFailed);
  }
});

async function save(restarting: boolean): Promise<boolean> {
  busy.value = true;
  try {
    show((await axios.put<ConnectionView>("/api/admin/connection/log-language", { value: draft.value })).data);
    if (!restarting) notifyDone(text.tunables.savedDone, text.tunables.savedRestart(text.setup.language.log.label));
    return true;
  } catch (error) {
    notifyProblem(error, T.saveFailed);
    return false;
  } finally {
    busy.value = false;
  }
}
useSaveTarget({ tab: "settings", dirty, saving: busy, restart: computed(() => dirty.value && props.canRestart), save, revert: () => void (draft.value = kept.value) });
</script>
