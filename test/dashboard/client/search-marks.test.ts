// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// dashboard/src/utils/search-marks: 탭 페이지(운영자 패널, 설정)의 검색이 데려갈 표식 목록과 화면의 data-search 표식이 서로 맞는다(목록에만 있으면 결과를 눌러도 갈 곳이 없다)

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SEARCH_MARKS, SEARCH_MARK_PREFIXES, SETTINGS_MARKS } from "../../../dashboard/src/utils/search-marks.ts";

const ROOT = path.resolve(import.meta.dirname, "../../../dashboard/src");
const vueFiles = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? vueFiles(path.join(dir, e.name)) : e.name.endsWith(".vue") ? [path.join(dir, e.name)] : []));
const sources = vueFiles(ROOT).map((file) => fs.readFileSync(file, "utf8"));
// 고정 표식(data-search="id")과 반복 행의 표식(:data-search="`접두어:${…}`")
const fixed = sources.flatMap((s) => [...s.matchAll(/(?<![:\w-])data-search="([^"]+)"/g)].map((m) => m[1] as string));
const prefixes = sources.flatMap((s) => [...s.matchAll(/:data-search="`([\w-]+):\$\{/g)].map((m) => m[1] as string));

test("목록의 표식은 모두 화면에 있고, 화면의 고정 표식은 모두 목록에 있다", () => {
  const ids = [...SEARCH_MARKS, ...SETTINGS_MARKS].map((m) => m.id);
  assert.deepEqual(
    ids.filter((id) => !fixed.includes(id)),
    [],
  );
  assert.deepEqual(
    [...new Set(fixed)].filter((id) => !ids.includes(id)),
    [],
  );
  assert.equal(new Set(ids).size, ids.length, "id가 겹치지 않는다");
});

test("반복 행의 표식은 정해 둔 접두어만 쓰고, 접두어마다 화면에 표식이 있다", () => {
  assert.deepEqual([...new Set(prefixes)].sort(), [...SEARCH_MARK_PREFIXES].sort());
});
