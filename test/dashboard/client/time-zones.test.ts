// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// dashboard/src/utils/time-zones.ts: 시간대 메뉴는 같은 지역 이름, 같은 시차의 시간대를 한 줄로 묶어 시차 순으로 표시하고, 묶인 도시로도 찾는다

import { test } from "node:test";
import assert from "node:assert/strict";
import { groupOf, zoneName, zoneOptions } from "../../../dashboard/src/utils/time-zones.ts";
import { filterOptions } from "../../../dashboard/src/utils/options.ts";

test("IANA 시간대 전부보다 훨씬 적고, 시차 순이며, 이름은 표시 언어의 지역 이름이다", () => {
  const options = zoneOptions([]);
  assert.ok(options.length < Intl.supportedValuesOf("timeZone").length / 2, `${options.length}개`);
  const seoul = options.find((o) => groupOf("Asia/Seoul")?.zones.includes(String(o.value)));
  assert.equal(seoul?.label, "(UTC+09:00) 한국 표준시");
  assert.equal(zoneName("UTC"), "협정 세계시");
  const offsets = options.map((o) => Number(/UTC([+-]\d{2})?/.exec(o.label)?.[1] ?? 0));
  assert.deepEqual(
    offsets,
    [...offsets].sort((a, b) => a - b),
  );
});

test("현재 값이나 이 기기의 시간대가 묶음에 있으면 그것이 그 줄의 값이고, 묶인 시간대의 나라 이름과 IANA 이름으로 찾는다", () => {
  const options = zoneOptions(["America/Detroit"]);
  const eastern = options.find((o) => o.value === "America/Detroit");
  assert.ok(eastern?.keywords.includes("America/New_York"));
  // 도시 이름은 브라우저마다 다르게 나온다(크롬은 New York 시간). 나라 이름과 IANA 이름은 모든 브라우저에서 같다
  assert.ok(filterOptions(options, "미국").some((o) => o.value === "America/Detroit"));
  assert.ok(filterOptions(options, "new_york").some((o) => o.value === "America/Detroit"));
  assert.equal(groupOf("America/New_York")?.key, groupOf("America/Detroit")?.key);
  assert.notEqual(groupOf("America/Phoenix")?.key, groupOf("America/Denver")?.key, "서머타임이 다르면 따로");
});
