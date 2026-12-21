// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// locales/ko/bot: 디스코드 문구의 아이콘은 문구를 부를 때 고른다. 불러올 때 icon()을 부르면 앱 이모지를 동기화하기 전의 유니코드로 굳는다
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { iconEntries, useUploaded } from "../../src/ui/icons.ts";

const DIR = path.join(import.meta.dirname, "../../locales/ko/bot");
const APP_EMOJI = /<a?:\w+:\d+>/;

// 함수는 부르지 않고 값만 본다
function frozen(value: unknown, at: string, out: string[], seen = new Set<unknown>()) {
  if (typeof value === "string") {
    if (APP_EMOJI.test(value)) out.push(at);
    return;
  }
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  for (const [key, inner] of Object.entries(value)) frozen(inner, `${at}.${key}`, out, seen);
}

test("문구 모듈을 불러올 때 아이콘을 고른 값이 없다", async () => {
  useUploaded(new Map(iconEntries().map((entry, i) => [entry.name, { id: String(i + 1), animated: false }])));
  const found: string[] = [];
  for (const file of fs.readdirSync(DIR).filter((name) => name.endsWith(".ts"))) {
    frozen(await import(pathToFileURL(path.join(DIR, file)).href), file, found);
  }
  assert.deepEqual(found, []);
});
