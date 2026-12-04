// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// dashboard/src/composables/admin-search: 운영자 패널 검색의 항목(보이는 탭만, 운영 설정값의 표시 조건)과 순서(이름의 시작, 이름, 있는 곳)

import { test } from "node:test";
import assert from "node:assert/strict";
import { searchEntries } from "../../../dashboard/src/composables/admin-search.ts";
import { searchAmong, type SearchEntry } from "../../../dashboard/src/composables/panel-search.ts";
import { showAdvanced } from "../../../dashboard/src/composables/advanced-settings.ts";
import { TUNABLES } from "../../../src/rules/tunables.ts";

const TABS = [
  { id: "settings", label: "일반", icon: "tune" },
  { id: "youtube", label: "유튜브", icon: "smart_display" },
  { id: "keys", label: "API 키", icon: "key" },
  { id: "backup", label: "백업 및 초기화", icon: "settings_backup_restore" },
] as const;

test("보이는 탭과 그 탭의 운영 설정값, 카드만 넣는다. 운영 설정값의 행은 data-tunable로, 카드는 data-search로 데려간다", () => {
  const entries = searchEntries(TABS);
  const tabs = new Set(entries.map((e) => e.tab));
  assert.deepEqual([...tabs].sort(), ["backup", "keys", "settings", "youtube"]);
  const bgutil = entries.find((e) => e.id === "tunable:BGUTIL_ENABLED");
  assert.equal(bgutil?.target, '[data-tunable="BGUTIL_ENABLED"]');
  assert.equal(bgutil?.where[0], "유튜브");
  assert.ok(entries.some((e) => e.target === '[data-search="reset"]'));
  assert.ok(entries.some((e) => e.id.startsWith("service-key:")));
  assert.ok(!entries.some((e) => e.tab === "appearance"), "숨은 탭의 항목은 없다");
});

test("상세 화면 안의 항목은 그 상세를 열고, 카드가 하나뿐인 탭은 카드 이름과 탭 이름이 같으면 탭 항목 하나로 둔다. 이름과 있는 곳이 모두 같은 항목은 없다", () => {
  const tabs = [...TABS, { id: "ai", label: "AI 보조", icon: "campaign" }, { id: "presence", label: "상태 문구", icon: "headphones" }, { id: "autoplay", label: "자동재생", icon: "music_note" }] as const;
  const entries = searchEntries(tabs);
  const provider = entries.find((e) => e.id === "card:ai-provider");
  assert.deepEqual([provider?.open, provider?.target], ["model", '[data-search="ai-provider"]']);
  assert.equal(entries.find((e) => e.id === "card:genre-blocked")?.open, "@defaults");
  assert.ok(!entries.some((e) => e.id === "card:presence" || e.id === "card:ai"), "탭 이름과 같은 카드는 탭 항목으로");
  const keys = entries.map((e) => `${e.label}|${e.where.join(">")}`);
  assert.deepEqual(
    keys.filter((k, i) => keys.indexOf(k) !== i),
    [],
  );
});

test("고급 항목은 고급 설정 보기를 켰을 때만 찾는다(화면에 보이는 것과 같다)", () => {
  const advanced = TUNABLES.find((one) => one.advanced && one.group === "dashboard");
  assert.ok(advanced);
  showAdvanced.value = false;
  assert.ok(!searchEntries(TABS).some((e) => e.id === `tunable:${advanced.key}`));
  showAdvanced.value = true;
  assert.ok(searchEntries(TABS).some((e) => e.id === `tunable:${advanced.key}`));
  showAdvanced.value = false;
});

test("순서: 이름이 검색어로 시작하는 것, 이름에 든 것, 있는 곳에 든 것. 초성으로도 찾는다", () => {
  const entry = (label: string, where: string[] = []): SearchEntry => ({ id: label, label, where, tab: "settings", icon: "tune", open: null, target: null });
  const list = [entry("캐시 크기", ["일반"]), entry("오디오 캐시"), entry("음량", ["캐시"]), entry("언어")];
  assert.deepEqual(
    searchAmong(list, "캐시").map((e) => e.label),
    ["캐시 크기", "오디오 캐시", "음량"],
  );
  assert.deepEqual(
    searchAmong(list, "ㅇㅇ").map((e) => e.label),
    ["언어"],
  );
  assert.deepEqual(searchAmong(list, "  "), []);
});
