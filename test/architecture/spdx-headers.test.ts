// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 소스 파일 머리: 저장소의 코드 파일은 맨 위(셔뱅이 있으면 그다음)에 SPDX 두 줄(저작권, 라이선스)을 단다.
// 다른 프로젝트의 데이터를 담은 생성 파일만 정해 둔 다른 라이선스 식을 쓴다. 새 파일이 머리 없이 들어오지 않도록 검사한다

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const COPY = "SPDX-FileCopyrightText: 2026 PLeC";
const LICENSE = "AGPL-3.0-or-later";
const CODE = /\.(ts|vue|css|js|mjs|cjs)$/;
// 훑지 않는 폴더(바이트를 대조하는 시험 입력, 내려받은 패키지, 생성된 결과물)
const SKIP_DIRS = new Set(["node_modules", "dist", ".vite", "fixtures", "coverage"]);
const ROOTS = ["src", "dashboard", "test", "scripts", "locales"];
// emojibase-data(MIT)의 이름과 검색어를 담는다(scripts/build-emoji-list)
const MIXED: Record<string, { license: string; copy: string[] }> = {};
for (const lang of fs.readdirSync(path.join(ROOT, "locales"))) {
  if (fs.existsSync(path.join(ROOT, "locales", lang, "screen", "emoji.ts"))) MIXED[`locales/${lang}/screen/emoji.ts`] = { license: `${LICENSE} AND MIT`, copy: [COPY, "SPDX-FileCopyrightText: 2017-2019 Miles Johnson (emojibase-data)"] };
}

function codeFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (SKIP_DIRS.has(entry.name)) return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return codeFiles(full);
    return CODE.test(entry.name) ? [full] : [];
  });
}

// 주석 기호를 벗겨 머리 줄을 꺼낸다
function headOf(file: string): string[] {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  const from = lines[0]?.startsWith("#!") ? 1 : 0;
  const head: string[] = [];
  for (const line of lines.slice(from)) {
    const inner = /^(?:\/\/ |\/\* |<!-- )(SPDX-[^*]+?)(?: \*\/| -->)?\s*$/.exec(line);
    if (!inner) break;
    head.push(inner[1]);
  }
  return head;
}

test("코드 파일은 모두 맨 위에 SPDX 저작권 줄과 라이선스 줄을 단다", () => {
  const rootFiles = fs
    .readdirSync(ROOT)
    .filter((name) => CODE.test(name))
    .map((name) => path.join(ROOT, name));
  const files = [...rootFiles, ...ROOTS.flatMap((dir) => codeFiles(path.join(ROOT, dir)))];
  assert.ok(files.length > 1000, "훑은 파일 수");
  const wrong = files.flatMap((file) => {
    const rel = path.relative(ROOT, file).replace(/\\/g, "/");
    const want = MIXED[rel] ?? { license: LICENSE, copy: [COPY] };
    const expected = [...want.copy, `SPDX-License-Identifier: ${want.license}`];
    const got = headOf(file);
    return JSON.stringify(got) === JSON.stringify(expected) ? [] : [`${rel}: ${JSON.stringify(got)}`];
  });
  assert.deepEqual(wrong, [], "머리가 없거나 다른 파일");
});
