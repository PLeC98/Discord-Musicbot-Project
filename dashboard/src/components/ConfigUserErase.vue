<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 사용자 데이터 삭제(운영자 패널 백업 탭). ID로 조회해 대상 카드(디스코드 계정, 지금 DB에 남은 데이터)를 확인한 뒤 지운다.
       입력을 바꾸면 대상 카드를 지운다(확인하지 않은 ID를 지우지 않게). 지우기 전에 최근 로그인을 확인한다 -->
  <div>
    <BaseCard icon="person_off" :title="T.title">
      <p class="text-sm text-on-surface-variant mb-3">{{ T.desc }}</p>
      <form class="flex flex-wrap items-end gap-2" @submit.prevent="lookup">
        <label class="flex-1 min-w-48">
          <span :class="FIELD_LABEL">{{ T.idLabel }}</span>
          <input v-model.trim="typed" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" :class="[FIELD, 'w-full font-mono']" :placeholder="T.idPlaceholder" />
        </label>
        <BaseButton type="submit" variant="secondary" :disabled="busy || !typed">{{ looking ? T.looking : T.lookup }}</BaseButton>
      </form>

      <div v-if="target" class="mt-4 rounded-(--r-inner) bg-surface-container p-4">
        <div class="flex items-center gap-3">
          <img v-if="target.avatar" :src="target.avatar" alt="" class="size-10 rounded-full shrink-0" />
          <span v-else class="size-10 rounded-full shrink-0 flex items-center justify-center bg-surface-container-highest text-on-surface-variant"><Icon name="person" :size="20" /></span>
          <span class="flex-1 min-w-0">
            <span class="block text-body font-medium truncate" :class="target.name ? 'text-on-surface' : 'text-on-surface-variant'">{{ target.name ?? (target.lookup === "missing" ? T.missing : T.failed) }}</span>
            <span class="block text-label text-on-surface-variant font-mono">{{ target.userId }}</span>
          </span>
          <BaseButton v-if="target.lookup === 'failed'" variant="ghost" size="sm" :disabled="busy" @click="lookup">{{ T.retry }}</BaseButton>
        </div>
        <dl class="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <template v-for="row in rows" :key="row.label">
            <dt class="text-on-surface-variant">{{ row.label }}</dt>
            <dd class="text-on-surface tabular-nums">{{ row.value }}</dd>
          </template>
        </dl>
        <p v-if="target.pending" class="mt-3 text-sm text-on-surface-variant">{{ T.pending }}</p>
        <p v-else-if="nothingLeft" class="mt-3 text-sm text-on-surface-variant">{{ T.empty }}</p>
        <div class="mt-3 flex justify-end">
          <BaseButton variant="danger" :disabled="busy" @click="void ask()">{{ T.erase }}</BaseButton>
        </div>
      </div>
    </BaseCard>

    <!-- 설명, 삭제되는 데이터, 주의는 계정 삭제 확인과 같은 문장. 맨 위에 대상을 둔다 -->
    <ConfirmDialog v-model="asking" icon="person_off" :title="T.confirmTitle" :confirm-label="T.erase" :busy="busy" @confirm="erase"
      ><template v-if="target"
        ><strong class="font-semibold text-on-surface">{{ T.target(target.userId, target.name) }}</strong
        >{{ NL }}{{ NL }}{{ A.eraseBody }}{{ NL }}{{ NL }}<strong class="font-semibold text-on-surface">{{ A.eraseItems.label }}</strong
        >: {{ A.eraseItems.list }}{{ NL }}{{ NL }}<strong class="font-semibold text-error">{{ A.eraseWarningLabel }}</strong
        >:
        <template v-for="(part, i) in warning" :key="i"
          ><strong v-if="i % 2" class="font-semibold text-error">{{ part }}</strong
          ><template v-else>{{ part }}</template></template
        ></template
      >
    </ConfirmDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import axios from "axios";
import BaseCard from "./BaseCard.vue";
import BaseButton from "./BaseButton.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import Icon from "./BaseIcon.vue";
import { text } from "../text/index.ts";
import { notifyDone, notifyProblem } from "../composables/toasts.ts";
import { ensureRecentLogin } from "../composables/session.ts";
import { FIELD, FIELD_LABEL } from "../utils/field.ts";
import type { AccountErased } from "../../../src/dashboard/contract/identity.ts";
import type { UserEraseBody, UserEraseTarget } from "../../../src/dashboard/contract/user-erase.ts";
const T = text.userErase;
// 삭제 확인의 설명(계정 삭제와 같은 문장). 읽을 때 꺼낸다(언어를 바꾸면 함수가 바뀐다)
const A = computed(() => text.bot.privacy.account());
const NL = "\n";
// 주의 문장을 굵게 그릴 조각으로 나눈다(홀수 번째를 굵게)
const MARK = "\u0000";
const warning = computed(() => A.value.eraseWarning((part) => `${MARK}${part}${MARK}`).split(MARK));

const API = "/api/admin/users";
const typed = ref("");
const target = ref<UserEraseTarget | null>(null);
const busy = ref(false);
const looking = ref(false);
const asking = ref(false);
watch(typed, () => {
  target.value = null;
  asking.value = false;
});

const rows = computed(() => {
  const t = target.value;
  if (!t) return [];
  const { items } = T;
  return [
    { label: items.settings, value: T.has(t.settings) },
    { label: items.personalPlays, value: T.count(t.personalPlays) },
    { label: items.savedRecaps, value: T.count(t.savedRecaps) },
    { label: items.queueRows, value: T.count(t.queueRows) },
    { label: items.sessions, value: T.count(t.sessions) },
  ];
});
const nothingLeft = computed(() => {
  const t = target.value;
  return t != null && !t.settings && t.personalPlays + t.savedRecaps + t.queueRows + t.sessions === 0;
});

async function lookup() {
  const userId = typed.value;
  if (!userId || busy.value) return;
  busy.value = looking.value = true;
  try {
    const { data } = await axios.post<UserEraseTarget>(`${API}/lookup`, { userId } satisfies UserEraseBody);
    // 응답을 기다리는 동안 입력이 바뀌었으면 결과를 버린다
    if (typed.value === userId) target.value = data;
  } catch (e) {
    notifyProblem(e, T.lookupFailed);
  } finally {
    busy.value = looking.value = false;
  }
}
async function ask() {
  // 로그인한 지 오래됐으면 로그인 창을 먼저(그만두면 확인 창을 열지 않는다)
  if (await ensureRecentLogin()) asking.value = target.value != null;
}
async function erase() {
  const t = target.value;
  if (!t) return;
  busy.value = true;
  let erased = false;
  try {
    const { data } = await axios.post<AccountErased>(`${API}/erase`, { userId: t.userId } satisfies UserEraseBody);
    notifyDone(T.done, T.doneBody(data.counts));
    asking.value = false;
    erased = true;
  } catch (e) {
    notifyProblem(e, T.eraseFailed);
  } finally {
    busy.value = false;
  }
  // 지운 뒤 남은 데이터와 처리 중 표시를 다시 받는다(lookup 은 busy 면 바로 반환하므로 busy 를 내린 뒤에 부른다)
  if (erased) await lookup();
}
</script>
