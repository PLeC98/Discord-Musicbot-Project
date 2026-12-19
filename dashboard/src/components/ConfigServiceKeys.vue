<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <div class="flex flex-col gap-(--gap-in)">
    <NoticeBox v-if="loadError" variant="note" tone="error" icon="cancel" class="mt-0!">{{ loadError }}</NoticeBox>

    <BaseCard v-for="id in SERVICE_IDS" :key="id" icon="key" :title="T.services[id].title" :data-search="`service-key:${id}`">
      <template #actions>
        <a :href="KEY_PAGES[id]" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-xs text-primary hover:underline">{{ T.linkLabel }}<Icon name="open_in_new" :size="14" /></a>
      </template>
      <!-- 무엇에 쓰는지 한 줄, 없을 때의 일, 받는 법은 툴팁 -->
      <p class="mb-3 flex items-center gap-1 text-sm text-on-surface-variant">{{ T.services[id].purpose }}<Icon name="info" :size="16" class="shrink-0 cursor-help" v-tooltip="T.services[id].tip" /></p>

      <!-- 읽기 전에는 모두 "설정 안 됨"으로 보이지 않게 입력란 자리를 스켈레톤으로 둔다 -->
      <Transition name="fade" mode="out-in">
        <SkeletonBlock v-if="shown" shape="fields" :count="fieldsOf(id).length" :columns="1" />
        <div v-else-if="view" class="flex flex-col gap-3">
          <!-- 값은 쓰기 전용이다. 저장된 값은 끝 네 글자만 보인다 -->
          <label v-for="field in fieldsOf(id)" :key="field" class="block min-w-0">
            <span :class="FIELD_LABEL" class="flex items-center gap-2"
              >{{ fieldLabel(id, field) }}<span class="inline-flex items-center gap-1" :class="TONE[stateOf(id, field).state]" v-tooltip="tipOf(id, field)"><Icon :name="ICON[stateOf(id, field).state]" :size="14" :fill="stateOf(id, field).state === 'ok'" />{{ stateText(id, field) }}</span></span
            >
            <input :value="input[id][field]" type="password" autocomplete="off" spellcheck="false" :placeholder="stateOf(id, field).state === 'none' ? T.placeholderNew : T.placeholderReplace" :class="[FIELD, 'w-full font-mono placeholder:font-sans']" @input="input[id][field] = valueOf($event)" />
          </label>

          <div class="flex items-center gap-2 flex-wrap">
            <BaseButton :disabled="!typed(id) || (busy[id] !== null && busy[id] !== 'save')" :loading="busy[id] === 'save'" @click="save(id)">{{ T.save }}</BaseButton>
            <BaseButton variant="ghost" :disabled="!saved(id) || (busy[id] !== null && busy[id] !== 'test')" :loading="busy[id] === 'test'" @click="test(id)">{{ T.test }}</BaseButton>
            <button v-if="saved(id)" type="button" :class="[ICON_BTN, 'size-10']" class="hover:text-error" :disabled="busy[id] !== null" :aria-label="T.clear" v-tooltip="T.clear" @click="clear(id)"><Icon name="delete" :size="20" /></button>
          </div>
          <p v-if="checked[id]" role="status" class="flex items-center gap-1 text-xs" :class="checked[id]?.ok ? 'text-primary' : 'text-error'"><Icon :name="checked[id]?.ok ? 'check_circle' : 'error'" :size="16" :fill="checked[id]?.ok" />{{ checkText(checked[id]) }}</p>

          <!-- AcoustID는 키를 붙여 넣는 대신 AcoustID에서 승인해 연결할 수 있다 -->
          <div v-if="id === 'acoustid'" class="flex flex-col gap-2 border-t border-outline-variant/40 pt-3">
            <!-- 코드를 받기 전(pending이지만 주소가 없다)에는 누른 버튼의 로딩으로 -->
            <BaseButton v-if="link.state !== 'pending' || !link.url" variant="ghost" class="self-start" :loading="linkBusy || link.state === 'pending'" @click="startLink">{{ T.link.start }}</BaseButton>
            <template v-else>
              <p class="text-sm text-on-surface-variant" role="status">{{ T.link.pending }}</p>
              <div class="flex items-center gap-3 flex-wrap">
                <span class="text-sm"
                  >{{ T.link.code }} <span class="font-mono font-medium">{{ link.code }}</span></span
                >
                <a :href="link.url" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-sm text-primary hover:underline">{{ T.link.open }}<Icon name="open_in_new" :size="16" /></a>
                <BaseButton variant="ghost" @click="cancelLink">{{ T.link.cancel }}</BaseButton>
              </div>
            </template>
            <p v-if="linkEnded" role="status" class="flex items-center gap-1 text-xs text-error"><Icon name="error" :size="16" />{{ T.link.ended[linkEnded] }}</p>
          </div>
        </div>
      </Transition>
    </BaseCard>
  </div>
</template>

<script setup lang="ts">
import { reactive, ref, computed, onMounted, onUnmounted } from "vue";
import axios from "axios";
import BaseCard from "./BaseCard.vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import NoticeBox from "./NoticeBox.vue";
import SkeletonBlock from "./SkeletonBlock.vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import { ICON_BTN } from "../utils/icon-button.ts";
import { FIELD, FIELD_LABEL } from "../utils/field.ts";
import { valueOf } from "../utils/dom.ts";
import { problemText } from "../utils/problem.ts";
import { formatDate } from "../utils/locale.ts";
import { trackUnsaved } from "../composables/unsaved.ts";
import { notifyDone, notifyProblem } from "../composables/toasts.ts";
import { SERVICE_KEYS, SERVICE_IDS, type ServiceId } from "../../../src/rules/service-keys.ts";
import type { AcoustidLinkView, KeyCheck, SecretView, ServiceKeysView } from "../../../src/dashboard/contract/admin.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const T = text.serviceKeys;

// 서비스마다 키를 발급하는 곳
const KEY_PAGES: Record<ServiceId, string> = {
  spotify: "https://developer.spotify.com/dashboard",
  lastfm: "https://www.last.fm/api/account/create",
  listenbrainz: "https://listenbrainz.org/settings/",
  acoustid: "https://acoustid.org/api-key",
};

const ICON: Record<SecretView["state"], IconName> = { none: "radio_button_unchecked", ok: "check_circle", again: "sync_problem" };
const TONE: Record<SecretView["state"], string> = { none: "text-on-surface-variant", ok: "text-primary", again: "text-error" };
const NONE: SecretView = { state: "none", last4: null, updatedAt: null };

const fieldsOf = (id: ServiceId): readonly string[] => SERVICE_KEYS[id];
const fieldLabel = (id: ServiceId, field: string) => (T.services[id].fields as Record<string, string>)[field] ?? field;

const view = ref<ServiceKeysView | null>(null);
const loadError = ref("");
const { shown } = useDelayedBusy(() => !view.value && !loadError.value);
// 서비스마다 입력란에 입력한 값(저장 전). 저장하면 비운다
const input = reactive(Object.fromEntries(SERVICE_IDS.map((id) => [id, Object.fromEntries(fieldsOf(id).map((field) => [field, ""]))])) as Record<ServiceId, Record<string, string>>);
// 서비스마다 하는 일(저장, 테스트, 삭제), 마지막 연결 테스트 결과
const busy = reactive(Object.fromEntries(SERVICE_IDS.map((id) => [id, null])) as Record<ServiceId, "save" | "test" | "clear" | null>);
const checked = reactive(Object.fromEntries(SERVICE_IDS.map((id) => [id, null])) as Record<ServiceId, KeyCheck | null>);

const typed = (id: ServiceId) => Object.values(input[id]).some((value) => value.trim());
const stateOf = (id: ServiceId, field: string): SecretView => (view.value?.[id] as Record<string, SecretView> | undefined)?.[field] ?? NONE;
const saved = (id: ServiceId) => fieldsOf(id).some((field) => stateOf(id, field).state !== "none");

// 입력하고 저장하지 않은 값도 떠날 때 묻는다
trackUnsaved(
  "keys:service-keys",
  computed(() => SERVICE_IDS.some(typed)),
);

function stateText(id: ServiceId, field: string) {
  const one = stateOf(id, field);
  return one.state === "ok" ? T.state.ok(one.last4) : T.state[one.state];
}
function tipOf(id: ServiceId, field: string) {
  const one = stateOf(id, field);
  if (one.state === "again") return T.againTip;
  return one.updatedAt ? T.updated(formatDate(one.updatedAt, { year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" })) : null;
}
const checkText = (result: KeyCheck | null) => (!result ? "" : result.ok ? T.check.ok : T.check[result.reason]);

async function save(id: ServiceId) {
  busy[id] = "save";
  const title = T.services[id].title;
  try {
    const values = Object.fromEntries(Object.entries(input[id]).filter(([, value]) => value.trim()));
    view.value = (await axios.put<ServiceKeysView>(`/api/admin/service-keys/${id}`, { values })).data;
    for (const field of fieldsOf(id)) input[id][field] = "";
    checked[id] = null;
    notifyDone(T.savedDone(title));
  } catch (err) {
    notifyProblem(err, T.saveFailed(title));
  } finally {
    busy[id] = null;
  }
}

async function clear(id: ServiceId) {
  busy[id] = "clear";
  const title = T.services[id].title;
  try {
    view.value = (await axios.delete<ServiceKeysView>(`/api/admin/service-keys/${id}`)).data;
    checked[id] = null;
    notifyDone(T.clearedDone(title));
  } catch (err) {
    notifyProblem(err, T.clearFailed(title));
  } finally {
    busy[id] = null;
  }
}

async function test(id: ServiceId) {
  busy[id] = "test";
  try {
    checked[id] = (await axios.post<KeyCheck>(`/api/admin/service-keys/${id}/test`)).data;
  } catch (err) {
    notifyProblem(err, T.testFailed(T.services[id].title));
  } finally {
    busy[id] = null;
  }
}

// AcoustID 계정 연결의 진행. 기다리는 동안 이 간격(ms)으로 조회한다
const LINK_POLL_MS = 3_000;
const LINK_URL = "/api/admin/service-keys/acoustid/link";
const link = ref<AcoustidLinkView>({ state: "idle", url: null, code: null, expiresAt: null });
const linkBusy = ref(false);
let linkTimer: ReturnType<typeof setTimeout> | null = null;
const linkEnded = computed(() => (link.value.state === "declined" || link.value.state === "expired" || link.value.state === "revoked" || link.value.state === "failed" ? link.value.state : null));

// 진행을 반영하고, 기다리는 중이면 다시 조회를 예약한다. 승인되면 키 상태를 다시 불러온다
async function showLink(next: AcoustidLinkView) {
  const was = link.value.state;
  link.value = next;
  if (linkTimer) clearTimeout(linkTimer);
  linkTimer = next.state === "pending" ? setTimeout(() => void pollLink(), LINK_POLL_MS) : null;
  if (next.state !== "approved" || was !== "pending") return;
  checked.acoustid = null;
  notifyDone(T.link.done);
  try {
    view.value = (await axios.get<ServiceKeysView>("/api/admin/service-keys")).data;
  } catch (err) {
    notifyProblem(err, T.loadFailed);
  }
}

// 조회가 잇달아 실패하면 처음 한 번만 알린다
let linkPollFailing = false;
async function pollLink() {
  try {
    const next = (await axios.get<AcoustidLinkView>(LINK_URL)).data;
    linkPollFailing = false;
    await showLink(next);
  } catch (err) {
    // 잠깐 끊긴 것이면 다음 간격에 다시 조회한다
    if (!linkPollFailing) notifyProblem(err, T.link.pollFailed);
    linkPollFailing = true;
    linkTimer = setTimeout(() => void pollLink(), LINK_POLL_MS);
  }
}

async function startLink() {
  linkBusy.value = true;
  try {
    await showLink((await axios.post<AcoustidLinkView>(LINK_URL)).data);
  } catch (err) {
    notifyProblem(err, T.link.startFailed);
  } finally {
    linkBusy.value = false;
  }
}

async function cancelLink() {
  if (linkTimer) clearTimeout(linkTimer);
  linkTimer = null;
  try {
    link.value = (await axios.delete<AcoustidLinkView>(LINK_URL)).data;
  } catch (err) {
    // 서버에서는 아직 진행 중이다. 화면도 그대로 두고 다시 조회한다
    notifyProblem(err, T.link.cancelFailed);
    linkTimer = setTimeout(() => void pollLink(), LINK_POLL_MS);
  }
}

onUnmounted(() => {
  if (linkTimer) clearTimeout(linkTimer);
});

onMounted(async () => {
  void pollLink();
  try {
    view.value = (await axios.get<ServiceKeysView>("/api/admin/service-keys")).data;
  } catch (err) {
    loadError.value = problemText(err, T.loadFailed);
  }
});
</script>
