<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 라이선스: 이 봇(AGPL, 소스 코드 링크), 화면이 내보내는 글꼴, 이미지, 라이브러리, 봇이 함께 배포하는 데이터(data/), 통계의 곡 정보를 조회하는 서비스.
       이 봇의 소스는 운영자가 고친 소스(SOURCE_REPO_URL)가 원본 프로젝트와 다르면 둘 다, 같으면 하나다. 주소를 못 불러오면 링크 없이 알린다 -->
  <BaseDialog :open="open" width="md" scroll aria-labelledby="license-title" @close="close">
    <div class="flex items-center gap-3 mb-4">
      <span class="size-9 rounded-full bg-secondary-container text-on-secondary-container flex items-center justify-center"><Icon name="license" :size="20" /></span>
      <h3 id="license-title" class="flex-1 text-xl font-round font-semibold">{{ T.title }}</h3>
      <button type="button" :class="[ICON_BTN, 'size-8']" :aria-label="text.common.close" @click="close"><Icon name="close" :size="20" /></button>
    </div>

    <div class="text-label font-semibold text-primary mb-2">{{ T.thisBot }}</div>
    <div class="flex flex-col mb-4">
      <template v-if="sourceRepo">
        <a :href="sourceRepo" target="_blank" rel="noopener" :class="row">
          <span class="flex-1 min-w-0">
            <span class="block text-body font-medium truncate">{{ botName || T.thisBot }}</span>
            <span class="block text-label text-on-surface-variant">GNU AGPL-3.0-or-later · {{ T.runningSource }}</span>
          </span>
          <Icon name="open_in_new" :size="20" class="shrink-0 text-on-surface-variant" />
        </a>
        <a v-if="modified" :href="projectRepo" target="_blank" rel="noopener" :class="row">
          <span class="flex-1 min-w-0">
            <span class="block text-body font-medium truncate">{{ T.originalProject }}</span>
            <span class="block text-label text-on-surface-variant">GNU AGPL-3.0-or-later · {{ T.originalSource }}</span>
          </span>
          <Icon name="open_in_new" :size="20" class="shrink-0 text-on-surface-variant" />
        </a>
      </template>
      <div v-else :class="row">
        <span class="flex-1 min-w-0">
          <span class="block text-body font-medium truncate">{{ botName || T.thisBot }}</span>
          <span v-if="sourceFailed" class="block text-label text-on-surface-variant">GNU AGPL-3.0-or-later · {{ T.sourceUnknown }}</span>
          <!-- 읽는 동안은 못 불러왔다고 하지 않는다 -->
          <span v-else class="h-5 flex items-center" role="progressbar" :aria-label="text.common.loading"><span v-if="boneShown" class="bone h-3 w-48 rounded-full"></span></span>
        </span>
      </div>
    </div>

    <template v-for="group in GROUPS" :key="group.title">
      <div class="text-label font-semibold text-primary mb-2">{{ group.title }}</div>
      <div class="flex flex-col mb-4 last:mb-0">
        <a v-for="item in group.items" :key="item.name" :href="item.url" target="_blank" rel="noopener" :class="row">
          <span class="flex-1 min-w-0">
            <span class="block text-body font-medium truncate">{{ item.name }}</span>
            <span class="block text-label text-on-surface-variant"
              >{{ item.license }}<template v-if="item.note"> · {{ item.note }}</template></span
            >
          </span>
          <Icon name="open_in_new" :size="20" class="shrink-0 text-on-surface-variant" />
        </a>
      </div>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { ICON_BTN } from "../utils/icon-button.ts";
import { computed, ref, watch } from "vue";
import axios from "axios";
import BaseDialog from "./BaseDialog.vue";
import Icon from "./BaseIcon.vue";
import { LIBRARIES, dataFiles, fontsAndArt, isModifiedSource, lookups } from "../utils/licenses.ts";
import type { BotInfo } from "../../../src/dashboard/contract/identity.ts";
import { text } from "../text/index.ts";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
const T = text.licenses;

const open = defineModel<boolean>({ required: true });
const close = () => (open.value = false);

const GROUPS = computed(() => [
  { title: T.groupFontsArt, items: fontsAndArt() },
  { title: T.groupLibraries, items: LIBRARIES },
  { title: T.groupData, items: dataFiles() },
  { title: T.groupLookups, items: lookups() },
]);

// 봇 이름, 소스 저장소(AGPL의 소스 제공. 서버의 SOURCE_REPO_URL, 없으면 원본 프로젝트)는 열 때 읽는다
const botName = ref("");
const sourceRepo = ref("");
const projectRepo = ref("");
const reading = ref(false);
const sourceFailed = ref(false);
const { shown: boneShown } = useDelayedBusy(reading);
/** 운영자가 고친 소스를 따로 공개했다(원본과 주소가 다르다) */
const modified = computed(() => isModifiedSource(sourceRepo.value, projectRepo.value));
watch(open, async (isOpen) => {
  if (!isOpen || sourceRepo.value) return;
  reading.value = true;
  sourceFailed.value = false;
  try {
    const { data } = await axios.get<BotInfo>("/api/bot", { quietSession: true });
    botName.value = data.name ?? "";
    sourceRepo.value = data.sourceRepo;
    projectRepo.value = data.projectRepo;
  } catch {
    // 못 읽으면 이름 없이, 소스 행은 링크 없이 못 불러왔다고 알린다(다음에 열 때 다시 읽는다)
    sourceFailed.value = true;
  } finally {
    reading.value = false;
  }
});

// 설정 페이지의 항목과 같은 모양(높이 56px 이상, 누르면 새 창)
const row = "state-layer -mx-3 px-3 py-2 min-h-14 rounded-2xl flex items-center gap-4 no-underline text-on-surface";
</script>
