<!-- 리캡에서 제외할 항목 창. 이 리캡의 상위 곡, 채널, 방송을 줄마다 제외하고, 제외한 것은 다시 넣는다.
     제외한 항목은 리캡의 모든 페이지와 청취 시간에서 빠지고 통계에는 그대로 나온다. 가수 줄은 제외할 수 없다(저장할 키가 없다) -->
<template>
  <BaseDialog :open="open" width="md" scroll class="flex flex-col gap-4" :aria-label="X.title" @close="emit('close')">
    <h2 class="text-xl font-round font-semibold text-on-surface">{{ X.title }}</h2>
    <p class="text-sm text-on-surface-variant">{{ X.note }}</p>

    <section v-for="group in groups" :key="group.kind" class="flex flex-col gap-1">
      <h3 class="text-xs font-semibold text-on-surface-variant">{{ group.title }}</h3>
      <ul class="flex flex-col">
        <li v-for="row in group.rows" :key="row.key" class="flex items-center gap-3 py-1.5 min-w-0">
          <StatsArt :src="row.thumbnail" :icon="group.icon" class="size-9" />
          <span class="flex-1 min-w-0 text-sm text-on-surface truncate">{{ row.name }}</span>
          <BaseButton variant="text" size="sm" :disabled="busy" @click="change({ add: row.keys })"><Icon name="visibility_off" :size="18" />{{ X.excludeTip }}</BaseButton>
        </li>
      </ul>
    </section>

    <section v-if="excluded.length" class="flex flex-col gap-1">
      <h3 class="text-xs font-semibold text-on-surface-variant">{{ X.title }}</h3>
      <ul class="flex flex-col">
        <li v-for="one in excluded" :key="one.key" class="flex items-center gap-3 py-1.5 min-w-0">
          <span class="flex-1 min-w-0 text-sm text-on-surface truncate">{{ one.title ?? X.unknown }}</span>
          <BaseButton variant="text" size="sm" :disabled="busy" @click="change({ remove: [one.key] })"><Icon name="undo" :size="18" />{{ X.restore }}</BaseButton>
        </li>
      </ul>
    </section>

    <div class="flex justify-end">
      <BaseButton variant="primary" @click="emit('close')">{{ text.listeningRecap.story.close }}</BaseButton>
    </div>
  </BaseDialog>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import BaseDialog from "./BaseDialog.vue";
import BaseButton from "./BaseButton.vue";
import Icon from "./BaseIcon.vue";
import StatsArt from "./StatsArt.vue";
import type { RecapChapter, RecapEntry } from "../../../src/rules/listening-recap.ts";
import type { RecapExcluded } from "../../../src/dashboard/contract/guilds.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const X = text.listeningRecap.excluded;
const C = text.bot.recapCards.cards;

/** open: 열림, chapters: 이 리캡의 장, excluded: 제외한 것, save: 제외할 키를 바꾸고 다시 불러온다 */
const props = defineProps<{ open: boolean; chapters: RecapChapter[]; excluded: RecapExcluded[]; save: (body: { add?: string[]; remove?: string[] }) => Promise<void> }>();
const emit = defineEmits<{ close: [] }>();

const KINDS = [
  { kind: "songs", icon: "music_note" },
  { kind: "channels", icon: "smart_display" },
  { kind: "broadcasts", icon: "sensors" },
] as const;

const groups = computed(() =>
  KINDS.map((k) => {
    const card = props.chapters.flatMap((c) => c.cards).find((c) => c.kind === k.kind);
    const entries = card && "entries" in card ? (card.entries as RecapEntry[]) : [];
    return { kind: k.kind, title: C[k.kind], icon: k.icon as IconName, rows: entries.filter((e) => e.keys.length).map((e) => ({ key: e.key, name: text.bot.labels.songTitle(e.title), thumbnail: e.thumbnail, keys: e.keys })) };
  }).filter((g) => g.rows.length),
);

const busy = ref(false);
async function change(body: { add?: string[]; remove?: string[] }) {
  busy.value = true;
  try {
    await props.save(body);
  } finally {
    busy.value = false;
  }
}
</script>
