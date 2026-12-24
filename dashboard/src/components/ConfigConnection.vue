<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 봇이 디스코드와 대시보드에 연결하는 값. 토큰과 시크릿은 하나씩, 대시보드 주소 묶음은 한 번에 바꾸고 새 주소로 로그인해야 확정된다 -->
  <BaseCard icon="hub" :title="T.title" data-search="connection">
    <p class="mb-3 text-sm text-on-surface-variant">{{ T.desc }}</p>
    <NoticeBox v-if="loadError" variant="note" tone="error" icon="cancel" class="mt-0!">{{ loadError }}</NoticeBox>
    <Transition name="fade" mode="out-in">
      <SkeletonBlock v-if="shown" shape="fields" :count="4" :columns="1" />
      <div v-else-if="view" class="flex flex-col gap-4">
        <NoticeBox v-if="view.tokenRejected" variant="note" tone="error" icon="error" class="mt-0!">{{ view.preset.token ? T.rejectedPreset : T.rejected }}</NoticeBox>
        <NoticeBox v-else-if="view.tokenWaiting" variant="note" tone="info" icon="info" class="mt-0!">{{ T.token.waiting }}</NoticeBox>
        <NoticeBox v-if="insecure && !(view.preset.token && view.preset.secret)" variant="note" tone="notice" icon="lock" class="mt-0!">{{ T.insecure }}</NoticeBox>
        <div class="grid grid-cols-1 gap-4 @2xl/card:grid-cols-2 @2xl/card:gap-x-8">
          <SavedSecretRow :label="T.token.label" :tip="T.token.tip" :placeholder="setup.token.placeholder" :save="view.canRestart ? T.token.save : T.token.saveOnly" :saved="view.token" :preset="view.preset.token" :locked="insecure || Boolean(view.trial)" :send="saveToken" />
          <SavedSecretRow :label="T.secret.label" :tip="T.secret.tip" :placeholder="setup.login.secretPlaceholder" :save="T.secret.save" :saved="view.secret" :preset="view.preset.secret" :locked="insecure || Boolean(view.trial)" :send="saveSecret" />
        </div>

        <section class="flex flex-col gap-3 border-t border-outline-variant/40 pt-4">
          <h3 class="flex items-center gap-2 text-sm font-semibold">
            {{ T.address.title }}
            <span v-if="view.preset.bundle" class="inline-flex items-center gap-1 text-xs font-normal text-on-surface-variant" v-tooltip="T.presetTip"><Icon name="lock" :size="14" />{{ T.presetTag }}</span>
          </h3>
          <!-- 시험하는 동안에는 입력란 자리에 남은 시간과 할 일 -->
          <div v-if="view.trial" class="flex flex-col gap-3 rounded-(--r-inner) bg-tertiary-container text-on-tertiary-container px-4 py-3" role="status">
            <div class="flex items-start gap-3">
              <Icon name="hourglass_empty" :size="20" class="shrink-0" />
              <div class="min-w-0">
                <p class="text-sm font-medium">{{ trialText.title }}</p>
                <p class="mt-1 text-sm">{{ trialText.body }}</p>
                <p v-if="view.trial.state !== 'over'" class="mt-1 font-mono text-sm break-all">{{ view.trial.bundle.url }}</p>
              </div>
            </div>
            <div v-if="view.trial.state !== 'over'" class="flex flex-wrap gap-2">
              <BaseButton size="sm" :href="loginAt(view.trial.bundle.url)" target="_blank" rel="noopener"><Icon name="open_in_new" :size="18" />{{ T.trial.open }}</BaseButton>
              <BaseButton size="sm" variant="text" class="text-on-tertiary-container!" :loading="reverting" @click="revert">{{ T.trial.revert }}</BaseButton>
            </div>
          </div>
          <template v-else>
            <div class="grid grid-cols-1 gap-3 @md/card:grid-cols-[minmax(0,1fr)_8rem]">
              <label class="block min-w-0"
                ><span :class="FIELD_LABEL">{{ T.address.url }}</span
                ><input v-model="draft.url" type="url" autocomplete="off" spellcheck="false" :disabled="view.preset.bundle" :class="[FIELD, 'w-full font-mono disabled:opacity-60', refusedAt === 'url' && 'border-error!']"
              /></label>
              <label class="block min-w-0"
                ><span :class="FIELD_LABEL">{{ T.address.port }}</span
                ><input v-model="draft.port" inputmode="numeric" autocomplete="off" :disabled="view.preset.bundle" :class="[FIELD, 'w-full font-mono disabled:opacity-60', refusedAt === 'port' && 'border-error!']"
              /></label>
            </div>
            <p v-if="refusal && !inExtra" role="alert" class="-mt-2 text-xs text-error">{{ refusalText(refusal) }}</p>
            <!-- 드물게 바꾸는 값. 기본값이 아니면 펼쳐 둔다 -->
            <div>
              <button type="button" class="tap flex items-center gap-1 text-sm text-on-surface-variant cursor-pointer hover:text-on-surface" :aria-expanded="advanced" @click="advanced = !advanced"><Icon name="expand_more" :size="20" class="transition-transform spring-fast" :class="advanced && 'rotate-180'" />{{ setup.address.advanced }}</button>
              <CollapseTransition>
                <div v-if="advanced" class="pt-3">
                  <div class="grid grid-cols-1 gap-3 @md/card:grid-cols-2">
                    <label v-for="one in EXTRA" :key="one.key" class="block min-w-0"
                      ><span :class="FIELD_LABEL" class="flex items-center gap-1">{{ one.label }}<Icon name="info" :size="14" class="cursor-help" v-tooltip="one.tip" /></span><input v-model="draft[one.key]" autocomplete="off" spellcheck="false" :placeholder="one.empty" :disabled="view.preset.bundle" :class="[FIELD, 'w-full font-mono placeholder:font-sans disabled:opacity-60', refusedAt === one.key && 'border-error!']"
                    /></label>
                  </div>
                  <p v-if="refusal && inExtra" role="alert" class="mt-1 text-xs text-error">{{ refusalText(refusal) }}</p>
                </div>
              </CollapseTransition>
            </div>
            <CollapseTransition>
              <div v-if="changed" class="flex flex-col gap-3">
                <div v-if="newRedirect" class="rounded-(--r-inner) bg-surface-container-high px-4 py-3">
                  <p class="text-sm">{{ T.address.redirect }}</p>
                  <div class="mt-1 flex items-center gap-1">
                    <code class="min-w-0 flex-1 font-mono text-sm break-all select-all">{{ newRedirect }}</code>
                    <a :href="`https://discord.com/developers/applications/${view.appId}/oauth2`" target="_blank" rel="noopener noreferrer" :class="iconButton(32, 'plain')" :aria-label="setup.login.open" v-tooltip="setup.login.open"><Icon name="open_in_new" :size="20" /></a>
                    <button type="button" :class="iconButton(32, 'plain')" :aria-label="setup.copy" v-tooltip.stay="copied ? setup.copied : setup.copy" @click="copy"><Icon :name="copied ? 'check' : 'content_copy'" :size="20" /></button>
                  </div>
                </div>
                <div class="flex gap-2">
                  <BaseButton :loading="saving" @click="confirming = true">{{ saveLabel }}</BaseButton>
                  <BaseButton variant="text" :disabled="saving" @click="reset">{{ T.cancel }}</BaseButton>
                </div>
              </div>
            </CollapseTransition>
          </template>
        </section>
      </div>
    </Transition>
    <ConfirmDialog :model-value="confirming" icon="restart_alt" tone="primary" :title="T.address.confirmTitle" :body="T.address.confirmBody(originOf(draft.url), view?.canRestart ?? false)" :confirm-label="saveLabel" @update:model-value="(v: boolean) => !v && (confirming = false)" @confirm="saveBundle" />
  </BaseCard>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import axios from "axios";
import BaseButton from "./BaseButton.vue";
import BaseCard from "./BaseCard.vue";
import CollapseTransition from "./CollapseTransition.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import Icon from "./BaseIcon.vue";
import NoticeBox from "./NoticeBox.vue";
import SavedSecretRow from "./SavedSecretRow.vue";
import SkeletonBlock from "./SkeletonBlock.vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import { ensureRecentLogin, live } from "../composables/session.ts";
import { notifyDone, notifyProblem } from "../composables/toasts.ts";
import { FIELD, FIELD_LABEL } from "../utils/field.ts";
import { iconButton } from "../utils/icon-button.ts";
import { problemText } from "../utils/problem.ts";
import { refusalText } from "../utils/refusal.ts";
import { currentPid, waitRestart } from "../composables/bot-restart.ts";
import { callbackOf } from "../../../src/rules/login-callback.ts";
import type { ConnectionRefusal, ConnectionView } from "../../../src/dashboard/contract/connection.ts";
import { text } from "../text/index.ts";
const T = text.connection;
const setup = text.setup;

const URL_BASE = "/api/admin/connection";
const EXTRA = computed(() => [
  { key: "host" as const, label: T.address.host, tip: T.address.hostTip, empty: T.address.hostAuto },
  { key: "trustProxy" as const, label: T.address.trust, tip: T.address.trustTip, empty: T.address.trustNone },
]);
/** 새 주소를 확인하는 동안 상태를 다시 읽는 간격(ms) */
const FOLLOW_MS = 3000;

// 브라우저가 이 연결을 안전하다고 보는가(https이거나 이 기기의 주소). 서버도 같은 기준으로 거절한다(routes/connection)
const insecure = !window.isSecureContext;
const view = ref<ConnectionView | null>(null);
const loadError = ref("");
const { shown } = useDelayedBusy(() => !view.value && !loadError.value);
const draft = reactive({ url: "", port: "", host: "", trustProxy: "" });
const advanced = ref(false);
const confirming = ref(false);
const saving = ref(false);
const reverting = ref(false);
const refusal = ref<ConnectionRefusal | null>(null);

/** 거절된 값의 입력란 */
const REFUSED_AT: Partial<Record<ConnectionRefusal["reason"], keyof typeof draft>> = { "host-bad": "host", "proxy-bad": "trustProxy", "port-bad": "port", "port-used": "port", "port-denied": "port" };
const refusedAt = computed(() => refusal.value && (REFUSED_AT[refusal.value.reason] ?? "url"));
const inExtra = computed(() => refusedAt.value === "host" || refusedAt.value === "trustProxy");
const saveLabel = computed(() => (view.value?.canRestart ? T.address.save : T.address.saveOnly));

watch(draft, () => (refusal.value = null));

const originOf = (url: string) => URL.parse(url)?.origin ?? url;
/** 새 주소의 로그인 링크. trial: 봇이 새 주소를 확인하는 로그인으로 안다(routes/auth) */
const loginAt = (url: string) => new URL("/auth/login?trial=1", url).href;
const changed = computed(() => {
  const now = view.value?.bundle;
  return Boolean(now) && !view.value?.preset.bundle && (originOf(draft.url) !== now?.url || draft.port !== String(now.port) || draft.host.trim() !== now.host || draft.trustProxy.trim() !== now.trustProxy);
});
/** 주소가 바뀌면 디스코드에 먼저 등록해야 하는 돌아올 주소 */
const newRedirect = computed(() => (view.value && originOf(draft.url) !== view.value.bundle.url && URL.canParse(draft.url) ? callbackOf(originOf(draft.url)) : ""));

function reset() {
  const now = view.value?.bundle;
  if (!now) return;
  Object.assign(draft, { url: now.url, port: String(now.port), host: now.host, trustProxy: now.trustProxy });
  refusal.value = null;
}

let deadline = 0;
const now = ref(Date.now());
function show(next: ConnectionView) {
  // 고치던 주소는 그 사이 저장된 주소가 바뀌었거나 시험이 시작됐을 때만 버린다(토큰, 시크릿을 저장해도 남는다)
  const stale = !view.value || next.trial !== null || JSON.stringify(view.value.bundle) !== JSON.stringify(next.bundle);
  view.value = next;
  advanced.value ||= Boolean(next.bundle.host || next.bundle.trustProxy);
  if (next.trial?.leftMs != null) deadline = Date.now() + next.trial.leftMs;
  now.value = Date.now();
  if (stale) reset();
}

const trialText = computed(() => {
  const state = view.value?.trial?.state;
  if (state === "over") return { title: T.trial.overTitle, body: T.trial.overBody };
  if (state !== "running") return { title: T.trial.waitingTitle, body: T.trial.waitingBody };
  const seconds = Math.max(0, Math.round((deadline - now.value) / 1000));
  return { title: T.trial.title, body: T.trial.body(Math.floor(seconds / 60), seconds % 60) };
});

/** 서버의 확인에서 거절됐으면 그 까닭, 아니면 null */
const refusalOf = (error: unknown): ConnectionRefusal | null => (axios.isAxiosError(error) ? ((error.response?.data as { refusal?: ConnectionRefusal } | undefined)?.refusal ?? null) : null);

const saveToken = (value: string) =>
  sendSecret("token", value, (before) => {
    if (before === null) notifyDone(T.token.savedLater);
    else void waitRestart(before);
  });
const saveSecret = (value: string) => sendSecret("secret", value, () => notifyDone(T.secret.saved));

/** 비밀을 보낸다. 거절되면 그 까닭의 글, 됐으면 빈 글. done: 저장한 뒤. before: 다시 시작하기 전의 봇 프로세스(스스로 다시 시작하지 않으면 null) */
async function sendSecret(which: "token" | "secret", value: string, done: (before: number | null) => void): Promise<string> {
  if (!(await ensureRecentLogin())) return T.reloginNeeded;
  try {
    const before = which === "token" && view.value?.canRestart ? await currentPid() : null;
    show((await axios.put<ConnectionView>(`${URL_BASE}/${which}`, { value })).data);
    done(before);
    return "";
  } catch (error) {
    const refused = refusalOf(error);
    return refused ? refusalText(refused) : problemText(error, T.loadFailed);
  }
}

async function saveBundle() {
  confirming.value = false;
  if (saving.value || !(await ensureRecentLogin())) return;
  saving.value = true;
  try {
    show((await axios.put<ConnectionView>(`${URL_BASE}/bundle`, { ...draft, port: Number(draft.port) })).data);
  } catch (error) {
    refusal.value = refusalOf(error);
    if (!refusal.value) notifyProblem(error, T.address.failed);
    if (inExtra.value) advanced.value = true;
  } finally {
    saving.value = false;
  }
}

async function revert() {
  reverting.value = true;
  try {
    show((await axios.delete<ConnectionView>(`${URL_BASE}/trial`)).data);
    if (!view.value?.trial) notifyDone(T.trial.reverted);
  } catch (error) {
    notifyProblem(error, T.trial.revertFailed);
  } finally {
    reverting.value = false;
  }
}

const load = async () => show((await axios.get<ConnectionView>(URL_BASE)).data);
// 시험하는 동안 다시 읽는다: 봇이 다시 켜졌는지, 다른 창에서 로그인해 확정됐는지. 이 화면의 주소로는 봇에 닿지 않을 수 있어 실패는 넘긴다
const clock = window.setInterval(() => (now.value = Date.now()), 1000);
const following = window.setInterval(() => {
  if (view.value?.trial && live()) load().catch(() => undefined);
}, FOLLOW_MS);

const copied = ref(false);
let copyTimer = 0;
async function copy() {
  await navigator.clipboard.writeText(newRedirect.value);
  copied.value = true;
  clearTimeout(copyTimer);
  copyTimer = window.setTimeout(() => (copied.value = false), 2000);
}

onMounted(() => load().catch((error: unknown) => (loadError.value = problemText(error, T.loadFailed))));
onUnmounted(() => {
  clearInterval(clock);
  clearInterval(following);
  clearTimeout(copyTimer);
});
</script>
