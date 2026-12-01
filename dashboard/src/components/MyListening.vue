<template>
  <!-- 설정 창의 내 청취 기록(디스코드 /privacy와 같은 값). 삭제는 확인 창을 거친다 -->
  <div class="flex flex-col mb-4">
    <div class="-mx-3 px-3 py-2 min-h-14 flex items-center gap-4">
      <Icon name="headphones" :size="20" class="text-on-surface-variant" />
      <span class="flex-1 min-w-0">
        <span class="block text-body font-medium">{{ T.label }}</span>
        <span class="block text-label text-on-surface-variant">{{ T.desc }}</span>
      </span>
    </div>
    <p v-if="loadError" class="text-label text-error py-2">{{ loadError }}</p>
    <div v-else-if="state" class="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span class="text-label font-semibold text-on-surface-variant">{{ stateText }}</span>
      <div class="flex flex-wrap gap-2 ml-auto">
        <BaseButton v-if="state.kind !== 'off'" variant="text" size="sm" @click="toRecap"><Icon name="music_history" :size="18" />{{ T.myRecap }}</BaseButton>
        <template v-if="state.kind === 'on'">
          <BaseButton variant="ghost" size="sm" :disabled="busy" @click="save('pause')">{{ T.pause }}</BaseButton>
          <BaseButton variant="danger" size="sm" :disabled="busy" @click="asking = true">{{ T.pauseAndDelete }}</BaseButton>
        </template>
        <template v-else-if="state.kind === 'paused'">
          <BaseButton variant="primary" size="sm" :disabled="busy" @click="save('on')">{{ T.resume }}</BaseButton>
          <BaseButton variant="danger" size="sm" :disabled="busy" @click="asking = true">{{ T.delete }}</BaseButton>
        </template>
        <BaseButton v-else variant="primary" size="sm" :disabled="busy" @click="save('on')">{{ T.turnOn }}</BaseButton>
      </div>
    </div>
    <TimeZoneSelect v-if="zones" class="mt-3" :model-value="zones.timeZone" :default-zone="zones.defaultTimeZone" :disabled="busy" @update:model-value="saveZone" />
    <RetentionSelect v-if="zones" class="mt-3" :model-value="retention" :disabled="busy" @update:model-value="pickRetention" />
    <ConfirmDialog :model-value="shrinkTo !== null" icon="delete" :title="R.confirmTitle" :body="R.confirmBody(shrinkTo ?? 0)" :confirm-label="R.confirmOk" :busy="busy" @update:model-value="(open) => !open && (shrinkTo = null)" @confirm="saveRetention(shrinkTo)" />
    <ConfirmDialog v-model="asking" icon="delete" :title="T.confirmTitle" :body="T.confirmBody" :confirm-label="T.confirmDelete" :busy="busy" @confirm="remove" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import axios from "axios";
import { useRouter } from "vue-router";
import Icon from "./BaseIcon.vue";
import BaseButton from "./BaseButton.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import TimeZoneSelect from "./TimeZoneSelect.vue";
import RetentionSelect from "./RetentionSelect.vue";
import { notifyProblem } from "../composables/toasts.ts";
import { problemText } from "../utils/problem.ts";
import type { MyListening, MyListeningBody, RetentionBody, TimeZoneBody } from "../../../src/dashboard/contract/identity.ts";
import { shortens, type PersonalState } from "../../../src/rules/listening.ts";
import { text } from "../text/index.ts";
const T = text.settings.listening;
const R = text.settings.retention;

// navigate: 내 리캡으로 이동한다(호출하는 쪽이 설정 창을 닫는다)
const emit = defineEmits<{ navigate: [] }>();

const router = useRouter();
function toRecap() {
  emit("navigate");
  void router.push("/me/recap");
}

const state = ref<PersonalState | null>(null);
// 내 통계의 시간대(정한 것, 정하지 않았을 때 쓰는 것)
const zones = ref<Pick<MyListening, "timeZone" | "defaultTimeZone"> | null>(null);

// 내 기록의 보관 기간(개월, 무기한이면 null)
const retention = ref<number | null>(null);

function take(mine: MyListening) {
  state.value = mine.state;
  retention.value = mine.retention;
  zones.value = { timeZone: mine.timeZone, defaultTimeZone: mine.defaultTimeZone };
}
const loadError = ref("");
const busy = ref(false);
const asking = ref(false);

const stateText = computed(() => {
  const now = state.value;
  if (now?.kind === "on") return T.on;
  return now?.kind === "paused" ? T.paused : T.off;
});

async function save(action: MyListeningBody["action"]) {
  if (busy.value) return;
  busy.value = true;
  try {
    take((await axios.put<MyListening>("/api/me/listening", { action } satisfies MyListeningBody)).data);
    asking.value = false;
  } catch (error) {
    notifyProblem(error, T.saveFailed);
  } finally {
    busy.value = false;
  }
}

const remove = () => save("delete");

async function saveZone(timeZone: string | null) {
  if (busy.value) return;
  busy.value = true;
  try {
    take((await axios.put<MyListening>("/api/me/listening/time-zone", { timeZone } satisfies TimeZoneBody)).data);
  } catch (error) {
    notifyProblem(error, text.settings.timeZone.failed);
  } finally {
    busy.value = false;
  }
}

// 줄이면 확인을 먼저 받는다
const shrinkTo = ref<number | null>(null);
function pickRetention(months: number | null) {
  if (months !== null && shortens(months, retention.value)) shrinkTo.value = months;
  else void saveRetention(months);
}

async function saveRetention(months: number | null) {
  if (busy.value) return;
  busy.value = true;
  try {
    take((await axios.put<MyListening>("/api/me/listening/retention", { months } satisfies RetentionBody)).data);
  } catch (error) {
    notifyProblem(error, text.settings.retention.failed);
  } finally {
    busy.value = false;
    shrinkTo.value = null;
  }
}

onMounted(async () => {
  try {
    take((await axios.get<MyListening>("/api/me/listening")).data);
  } catch (error) {
    loadError.value = problemText(error, T.loadFailed);
  }
});
</script>
