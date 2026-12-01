<!-- 리캡의 기간과 서버 고르기. 휴대폰과 좁은 화면은 표지의 고르기 판 안에, 넓은 화면은 표지 동안 스테이지 왼쪽 창에 놓인다.
     기간은 날짜 선택기의 연, 월 보기처럼 한 해씩 넘기며 그해의 칸만 표시한다(월간 12칸, 분기 4칸). 기록이 없는 칸은 누를 수 없다. 연간은 연도 칸 몇 개.
     그래서 기간이 얼마나 쌓여도 크기가 같다. 서버(내 리캡)는 찾기와 목록이고, 목록만 남는 높이 안에서 굴러간다 -->
<template>
  <div class="flex flex-col gap-4 min-h-0">
    <div v-if="kinds" class="flex gap-0.5" role="radiogroup" :aria-label="H.period">
      <button v-for="(one, i) in RECAP_KINDS" :key="one" type="button" role="radio" :aria-checked="kind === one" :class="segment(kind === one, i, RECAP_KINDS.length)" @click.stop="emit('kind', one)">{{ H.kinds[one] }}</button>
    </div>

    <section v-if="periods" class="flex flex-col gap-2" :aria-label="S.cover.pickPeriod">
      <div v-if="kind !== 'year'" class="flex items-center gap-2">
        <button type="button" :class="iconButton(40)" :disabled="!before" :aria-label="S.cover.prevYear" v-tooltip="S.cover.prevYear" @click.stop="year = before ?? year"><Icon name="chevron_right" class="rotate-180" /></button>
        <p class="flex-1 text-center text-base font-semibold nums">{{ P.year(year) }}</p>
        <button type="button" :class="iconButton(40)" :disabled="!after" :aria-label="S.cover.nextYear" v-tooltip="S.cover.nextYear" @click.stop="year = after ?? year"><Icon name="chevron_right" /></button>
      </div>
      <div class="grid gap-1" :class="kind === 'year' ? 'grid-cols-3' : 'grid-cols-4'">
        <button v-for="cell in cells" :key="cell.key" type="button" class="tap h-10 rounded-full text-sm nums cursor-pointer disabled:cursor-not-allowed disabled:opacity-38" :class="cell.key === periodKey ? 'bg-primary text-on-primary font-semibold' : 'state-layer'" :disabled="!cell.open" :aria-pressed="cell.key === periodKey" @click.stop="emit('period', cell.key)">{{ cell.label }}</button>
      </div>
    </section>

    <section v-if="guilds && guildOptions.length > 1" class="flex flex-col gap-2 min-h-0 flex-1" :aria-label="S.cover.pickServer">
      <SearchInput v-model="query" :placeholder="S.cover.search" :aria-label="S.cover.search" :input-class="[SEARCH_FIELD, 'w-full']" />
      <ul class="flex-1 min-h-0 overflow-y-auto touch-pan-y flex flex-col gap-0.5 -mx-2" data-scroll>
        <li v-for="g in shownGuilds" :key="g.value ?? ''">
          <button type="button" :class="[SELECT_ROW, 'tap min-h-12 gap-3', guildFilter === g.value && SELECT_ROW_ON]" :aria-pressed="guildFilter === g.value" @click.stop="emit('guild', g.value)">
            <img v-if="g.icon" :src="g.icon" alt="" class="size-8 rounded-[50%] object-cover shrink-0" />
            <span v-else class="size-8 rounded-[50%] bg-surface-container-highest flex items-center justify-center shrink-0"><Icon :name="g.value ? 'dns' : 'apps'" :size="18" /></span>
            <span class="flex-1 min-w-0 truncate">{{ g.label }}</span>
          </button>
        </li>
        <li v-if="!shownGuilds.length" class="px-3 py-3 text-sm text-on-surface-variant">{{ S.cover.noMatch }}</li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import Icon from "./BaseIcon.vue";
import SearchInput from "./SearchInput.vue";
import { iconButton } from "../utils/icon-button.ts";
import { segment } from "../utils/segment.ts";
import { SEARCH_FIELD } from "../utils/field.ts";
import { SELECT_ROW, SELECT_ROW_ON } from "../utils/select-row.ts";
import { useGuildsStore } from "../stores/guilds.ts";
import { koMatch } from "../../../src/rules/ko-search.ts";
import { RECAP_KINDS, recapKey, type RecapPeriod } from "../../../src/rules/local-clock.ts";
import { text } from "../text/index.ts";
const S = text.listeningRecap.story;
const H = text.listeningRecap.head;
const P = text.listeningRecap.periods;

/**
 * kind, periodKey: 고른 기간 종류와 기간, choices: 기록이 있어 고를 수 있는 기간, guildFilter, guildOptions: 내 리캡의 서버(null은 모든 서버).
 * kinds, periods, guilds: 그 부분을 표시한다(판은 기간이나 서버 하나만, 넓은 화면의 창은 모두)
 */
const props = defineProps<{ kind: RecapPeriod["kind"]; periodKey: string; choices: RecapPeriod[]; guildFilter: string | null; guildOptions: { value: string; label: string }[]; kinds?: boolean; periods?: boolean; guilds?: boolean }>();
/** kind, period, guild: 고른 것 */
const emit = defineEmits<{ kind: [kind: RecapPeriod["kind"]]; period: [key: string]; guild: [id: string | null] }>();

// 보는 해. 고른 기간이 바뀌면 그해로
const open = computed(() => new Set(props.choices.map((one) => recapKey(one))));
const years = computed(() => [...new Set(props.choices.map((one) => one.y))].sort((a, b) => a - b));
const picked = computed(() => props.choices.find((one) => recapKey(one) === props.periodKey) ?? props.choices[0] ?? null);
const year = ref(picked.value?.y ?? new Date().getFullYear());
watch(picked, (now) => now && (year.value = now.y));
const before = computed(() => years.value.filter((y) => y < year.value).at(-1) ?? null);
const after = computed(() => years.value.find((y) => y > year.value) ?? null);

// 보이는 칸: 월간은 그해 12달, 분기는 4분기, 연간은 기록이 있는 해 모두
const cells = computed(() => {
  const at = (period: RecapPeriod, label: string) => ({ key: recapKey(period), label, open: open.value.has(recapKey(period)) });
  if (props.kind === "month") return Array.from({ length: 12 }, (_, i) => at({ kind: "month", y: year.value, m: i + 1 }, P.short.month(i + 1)));
  if (props.kind === "quarter") return Array.from({ length: 4 }, (_, i) => at({ kind: "quarter", y: year.value, q: i + 1 }, P.short.quarter(i + 1)));
  return years.value.map((y) => at({ kind: "year", y }, String(y)));
});

// 서버: 모든 서버가 먼저, 찾는 글자가 든 이름만(한글 검색). 아이콘은 서버 목록에서
const guildStore = useGuildsStore();
const query = ref("");
const iconOf = (id: string | null) => (id ? (guildStore.guilds.find((g) => g.id === id)?.icon ?? null) : null);
const allGuilds = computed(() => [{ value: null as string | null, label: S.cover.allServers, icon: null as string | null }, ...props.guildOptions.map((g) => ({ value: g.value as string | null, label: g.label, icon: iconOf(g.value) }))]);
const shownGuilds = computed(() => {
  const q = query.value.trim();
  return q ? allGuilds.value.filter((g) => koMatch(g.label, q)) : allGuilds.value;
});
</script>
