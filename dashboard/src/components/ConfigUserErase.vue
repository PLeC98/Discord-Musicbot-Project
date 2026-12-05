<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 사용자 데이터 삭제(운영자 패널 백업 탭). ID로 조회해 대상 카드(디스코드 계정, 지금 DB에 남은 데이터)를 확인한 뒤 지운다.
       입력을 바꾸면 대상 카드를 지운다(확인하지 않은 ID를 지우지 않게). 지우기 전에 최근 로그인을 확인한다 -->
  <div>
    <BaseCard icon="person_off" :title="T.title" data-search="user-erase">
      <p class="text-sm text-on-surface-variant">
        <template v-for="(part, i) in intro" :key="i"
          ><strong v-if="i % 2" class="font-semibold text-on-surface">{{ part }}</strong
          ><template v-else>{{ part }}</template></template
        >
      </p>
      <NoticeBox variant="note" tone="error" icon="warning" class="mt-3"
        ><span
          ><template v-for="(part, i) in caution" :key="i"
            ><strong v-if="i % 2" class="font-semibold">{{ part }}</strong
            ><template v-else>{{ part }}</template></template
          ></span
        ></NoticeBox
      >
      <section class="mt-4">
        <h4 class="flex items-center gap-2 text-sm font-semibold text-on-surface"><Icon name="check_circle" :size="18" class="text-primary" />{{ T.useWhen.title }}</h4>
        <ol class="mt-1 list-decimal pl-6 text-sm text-on-surface-variant flex flex-col gap-1">
          <li v-for="item in T.useWhen.items" :key="item">{{ item }}</li>
        </ol>
      </section>
      <section class="mt-4">
        <h4 class="flex items-center gap-2 text-sm font-semibold text-on-surface"><Icon name="info" :size="18" class="text-on-surface-variant" />{{ T.verifyFirst.title }}</h4>
        <ul class="mt-1 list-disc pl-6 text-sm text-on-surface-variant flex flex-col gap-1">
          <li v-for="item in T.verifyFirst.items" :key="item">{{ item }}</li>
        </ul>
        <p class="mt-2 text-sm text-on-surface-variant">{{ T.verifyFirst.then }}</p>
      </section>
      <p class="mt-4 flex gap-2 text-sm text-on-surface-variant"><Icon name="schedule" :size="18" class="shrink-0 mt-0.5" />{{ T.deadline }}</p>

      <div class="mt-4 border-t border-outline-variant/40 py-2">
        <button type="button" :class="foldRow" :aria-expanded="refuseOpen" @click="refuseOpen = !refuseOpen">
          <span class="flex-1 text-body font-medium text-on-surface">{{ T.refuse.title }}</span>
          <Icon name="expand_more" :size="20" class="text-on-surface-variant transition-transform spring-fast" :class="refuseOpen && 'rotate-180'" />
        </button>
        <CollapseTransition>
          <div v-if="refuseOpen" class="flex flex-col gap-3 py-2">
            <div class="flex flex-wrap gap-2">
              <label class="flex-1 min-w-40">
                <span :class="FIELD_LABEL">{{ T.refuse.reason }}</span>
                <select v-model="reason" :class="[FIELD, 'w-full']">
                  <option v-for="one in REFUSE_REASONS" :key="one" :value="one">{{ T.refuse.reasons[one] }}</option>
                </select>
              </label>
              <label class="flex-1 min-w-40">
                <span :class="FIELD_LABEL">{{ T.receivedOn }}</span>
                <input v-model="received" type="date" :class="[FIELD, 'w-full']" />
              </label>
              <label class="flex-1 min-w-40">
                <span :class="FIELD_LABEL">{{ T.refuse.channel }}</span>
                <input v-model.trim="channel" type="text" :class="[FIELD, 'w-full']" :placeholder="T.refuse.channelPlaceholder" />
              </label>
            </div>
            <label>
              <span :class="FIELD_LABEL">{{ T.refuse.unverified }}</span>
              <textarea v-model="unverified" rows="3" class="block" :class="AREA"></textarea>
            </label>
            <div :class="templateBox">
              <p class="mb-2 text-label text-on-surface-variant">{{ T.subject }}: {{ T.refuse.subject }}</p>
              <pre :class="templateText">{{ refuseText }}</pre>
              <div class="mt-2 flex flex-wrap justify-end gap-2">
                <BaseButton variant="ghost" size="sm" @click="download"><Icon name="download" :size="18" />{{ T.refuse.download }}</BaseButton>
                <BaseButton variant="ghost" size="sm" @click="copy(refuseText)"><Icon name="content_copy" :size="18" />{{ T.copy }}</BaseButton>
              </div>
            </div>
          </div>
        </CollapseTransition>
      </div>

      <!-- 펼쳐야 ID 입력란이 나온다(조건을 읽지 않고 지우지 않게) -->
      <div class="border-t border-outline-variant/40 pt-2">
        <button type="button" :class="foldRow" :aria-expanded="confirmedOpen" @click="confirmedOpen = !confirmedOpen">
          <span class="flex-1 min-w-0">
            <span class="block text-body font-medium text-on-surface">{{ T.confirmed }}</span>
            <span class="block text-label text-on-surface-variant">{{ T.confirmedDesc }}</span>
          </span>
          <Icon name="expand_more" :size="20" class="text-on-surface-variant transition-transform spring-fast" :class="confirmedOpen && 'rotate-180'" />
        </button>
        <CollapseTransition>
          <div v-if="confirmedOpen" class="pt-2">
            <form class="flex flex-wrap items-end gap-2" @submit.prevent="lookup">
              <label class="min-w-40">
                <span :class="FIELD_LABEL">{{ T.receivedOn }}</span>
                <input v-model="received" type="date" :class="[FIELD, 'w-full']" />
              </label>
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

            <!-- 지운 뒤: 요청한 사람에게 보낼 통보. 입력을 바꾸면 사라진다 -->
            <div v-if="notice" class="mt-4">
              <h4 class="flex items-center gap-2 text-sm font-semibold text-on-surface"><Icon name="check_circle" :size="18" class="text-primary" />{{ T.notice.title }}</h4>
              <div :class="templateBox" class="mt-2">
                <p class="mb-2 text-label text-on-surface-variant">{{ T.subject }}: {{ T.notice.subject }}</p>
                <pre :class="templateText">{{ notice }}</pre>
                <div class="mt-2 flex justify-end">
                  <BaseButton variant="ghost" size="sm" @click="copy(notice)"><Icon name="content_copy" :size="18" />{{ T.copy }}</BaseButton>
                </div>
              </div>
            </div>
          </div>
        </CollapseTransition>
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
import CollapseTransition from "./CollapseTransition.vue";
import Icon from "./BaseIcon.vue";
import { text } from "../text/index.ts";
import { notifyDone, notifyProblem } from "../composables/toasts.ts";
import { ensureRecentLogin } from "../composables/session.ts";
import NoticeBox from "./NoticeBox.vue";
import { AREA, FIELD, FIELD_LABEL } from "../utils/field.ts";
import { shell } from "../shell/shell-state.ts";
import type { AccountErased } from "../../../src/dashboard/contract/identity.ts";
import { REFUSE_REASONS, type RefuseReason, type UserEraseBody, type UserEraseTarget } from "../../../src/dashboard/contract/user-erase.ts";
const T = text.userErase;
// 삭제 확인의 설명(계정 삭제와 같은 문장). 읽을 때 꺼낸다(언어를 바꾸면 함수가 바뀐다)
const A = computed(() => text.bot.privacy.account());
const NL = "\n";
// 굵게 표시할 부분이 있는 문장을 조각으로 나눈다(홀수 번째를 굵게)
const MARK = "\u0000";
const pieces = (write: (strong: (part: string) => string) => string) => write((part) => `${MARK}${part}${MARK}`).split(MARK);
const warning = computed(() => pieces(A.value.eraseWarning));
const intro = computed(() => pieces(T.intro));
const caution = computed(() => pieces(T.caution));

const API = "/api/admin/users";
const foldRow = "flex items-center gap-3 min-h-12 -mx-2 px-2 w-[calc(100%+1rem)] rounded-(--r-row) text-left state-layer";
const templateBox = "rounded-(--r-inner) bg-surface-container-highest p-3";
const templateText = "whitespace-pre-wrap break-words font-[inherit] font-normal text-sm text-on-surface";

const refuseOpen = ref(false);
const confirmedOpen = ref(false);
const typed = ref("");
const target = ref<UserEraseTarget | null>(null);
const busy = ref(false);
const looking = ref(false);
const asking = ref(false);
/** 지운 뒤 요청한 사람에게 보낼 통보 */
const notice = ref<string | null>(null);
watch(typed, () => {
  target.value = null;
  asking.value = false;
  notice.value = null;
});

// 요청을 받은 날(date 입력의 YYYY-MM-DD, 처음은 오늘). 답장과 통지서의 날짜는 그날의 한국어 표기
const isoDay = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
const received = ref(isoDay(new Date()));
const channel = ref("");
const reason = ref<RefuseReason>("identity");
// 고치기 전에는 사유의 기본 문장(언어를 바꾸면 그 언어의 기본 문장). 사유를 바꾸면 고친 것을 버린다
const unverifiedEdit = ref<string | null>(null);
const unverified = computed({ get: () => unverifiedEdit.value ?? T.refuse.unverifiedDefault[reason.value], set: (value: string) => void (unverifiedEdit.value = value) });
watch(reason, () => (unverifiedEdit.value = null));
const dayOf = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return T.dateOf(y && m && d ? new Date(y, m - 1, d) : new Date());
};

const botName = computed(() => shell.botName ?? T.botFallback);
const refuseText = computed(() => T.refuse.body({ bot: botName.value, received: dayOf(received.value), date: T.dateOf(new Date()), reason: reason.value }));
// 통지서는 txt 로 내려받아 답장에 붙인다
function download() {
  const body = T.refuse.notice({ bot: botName.value, received: dayOf(received.value), channel: channel.value, reason: reason.value, unverified: unverified.value.trim() || T.refuse.unverifiedDefault[reason.value], date: T.dateOf(new Date()), dashboard: location.origin });
  const url = URL.createObjectURL(new Blob([body], { type: "text/plain;charset=utf-8" }));
  Object.assign(document.createElement("a"), { href: url, download: T.refuse.fileName }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// 안전하지 않은 출처처럼 못 쓰는 환경이면 복사만 안 될 뿐이다
function copy(value: string) {
  navigator.clipboard
    ?.writeText(value)
    .then(() => notifyDone(T.copied))
    .catch(() => {
      /* 복사만 안 된다 */
    });
}

// 지운 것(지우기 전의 설정 행 유무와 삭제 결과의 개수)으로 통보를 만든다. 0개인 것은 적지 않는다
function noticeOf(before: UserEraseTarget, done: AccountErased): string {
  const R = T.notice.removed;
  const c = done.counts;
  const removed = [before.settings ? R.settings : null, c.personalPlays ? R.personalPlays(c.personalPlays) : null, c.savedRecaps ? R.savedRecaps(c.savedRecaps) : null, c.sessions ? R.sessions(c.sessions) : null, c.queueRows ? R.queueRows(c.queueRows) : null].filter((one): one is string => one !== null);
  return T.notice.body({ bot: botName.value, received: dayOf(received.value), date: T.dateOf(new Date(done.at)), id: before.userId, removed, retention: before.retention });
}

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
    notice.value = noticeOf(t, data);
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
