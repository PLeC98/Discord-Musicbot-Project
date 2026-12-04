<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 설정 페이지의 개인 데이터: 받기(묶음 파일)와 계정 삭제. 삭제는 최근 로그인과 확인 창을 거치고, 끝나면 결과를 보여 준 뒤 첫 화면으로 간다 -->
  <div class="flex flex-col">
    <div class="-mx-3 px-3 py-2 min-h-14 flex items-center gap-4">
      <Icon name="download" :size="20" class="text-on-surface-variant" />
      <span class="flex-1 min-w-0">
        <span class="block text-body font-medium">{{ T.exportLabel }}</span>
        <span class="block text-label text-on-surface-variant">{{ T.exportDesc }}</span>
      </span>
      <BaseButton variant="ghost" size="sm" :disabled="busy" @click="exportNow">{{ T.exportButton }}</BaseButton>
    </div>
    <div class="-mx-3 px-3 py-2 min-h-14 flex items-center gap-4">
      <Icon name="person_off" :size="20" class="text-on-surface-variant" />
      <span class="flex-1 min-w-0">
        <span class="block text-body font-medium">{{ T.eraseLabel }}</span>
        <span class="block text-label text-on-surface-variant">{{ T.eraseDesc }}</span>
      </span>
      <BaseButton variant="danger" size="sm" :disabled="busy" @click="askErase">{{ T.eraseButton }}</BaseButton>
    </div>
    <!-- 설명, 삭제되는 데이터, 주의를 단락으로 나눈다(디스코드 확인 화면과 같은 구성) -->
    <ConfirmDialog v-model="asking" icon="person_off" :title="A.eraseTitle" :confirm-label="T.eraseLabel" :busy="busy" @confirm="erase"
      >{{ A.eraseBody }}{{ NL }}{{ NL }}<strong class="font-semibold text-on-surface">{{ A.eraseItems.label }}</strong
      >: {{ A.eraseItems.list }}{{ NL }}{{ NL }}<strong class="font-semibold text-error">{{ A.eraseWarningLabel }}</strong
      >:
      <template v-for="(part, i) in warning" :key="i"
        ><strong v-if="i % 2" class="font-semibold text-error">{{ part }}</strong
        ><template v-else>{{ part }}</template></template
      >
    </ConfirmDialog>
    <!-- 결과. 모든 세션이 끝났으니 닫으면 첫 화면으로 간다 -->
    <BaseDialog :open="erased" width="md" layer="session" class="text-center" :aria-labelledby="doneId" @close="leave">
      <span class="size-12 rounded-full bg-secondary-container text-on-secondary-container flex items-center justify-center mx-auto mb-4"><Icon name="check_circle" :size="24" /></span>
      <h3 :id="doneId" class="mb-4 text-xl font-round font-semibold text-on-surface">{{ A.erasedTitle }}</h3>
      <p class="mb-6 text-sm text-on-surface-variant">{{ A.erased }}</p>
      <div class="flex justify-end">
        <BaseButton variant="primary" @click="leave">{{ T.done }}</BaseButton>
      </div>
    </BaseDialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useId } from "vue";
import axios from "axios";
import Icon from "./BaseIcon.vue";
import BaseButton from "./BaseButton.vue";
import BaseDialog from "./BaseDialog.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import { notifyProblem } from "../composables/toasts.ts";
import { ensureRecentLogin, loginWindow } from "../composables/session.ts";
import type { AccountErased, AccountExport } from "../../../src/dashboard/contract/identity.ts";
import { text } from "../text/index.ts";
const T = text.settings.account;
// 삭제 확인과 결과의 설명(디스코드와 같은 문장). 읽을 때 꺼낸다(언어를 바꾸면 함수가 바뀐다)
const A = computed(() => text.bot.privacy.account());
const NL = "\n";
// 주의 문장을 굵게 그릴 조각으로 나눈다(홀수 번째를 굵게)
const MARK = "\u0000";
const warning = computed(() => A.value.eraseWarning((part) => `${MARK}${part}${MARK}`).split(MARK));

const busy = ref(false);
const asking = ref(false);
const erased = ref(false);
const doneId = useId();

// 다시 로그인이 필요하면 공통 요청 모듈이 로그인 창을 연 뒤 다시 보낸다. 받은 주소는 한 번만, 1분 안에 쓴다
async function exportNow() {
  busy.value = true;
  try {
    const { url } = (await axios.post<AccountExport>("/api/me/account/export")).data;
    Object.assign(document.createElement("a"), { href: url, download: "" }).click();
  } catch (error) {
    notifyProblem(error, T.exportFailed);
  } finally {
    busy.value = false;
  }
}

async function askErase() {
  if (await ensureRecentLogin()) asking.value = true;
}

// 이 기기의 세션도 끝난다. 그사이 다른 요청이 받는 401은 로그인 창을 기다릴 때처럼 모아 두어 세션 끝 안내가 결과 창을 가리지 않게 한다
async function erase() {
  busy.value = true;
  loginWindow.opened();
  try {
    await axios.post<AccountErased>("/api/me/account/erase", undefined, { quietSession: true });
    asking.value = false;
    erased.value = true;
  } catch (error) {
    notifyProblem(error, T.eraseFailed);
    void loginWindow.signedIn();
  } finally {
    busy.value = false;
  }
}

const leave = () => window.location.assign("/");
</script>
