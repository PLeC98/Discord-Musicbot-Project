// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/player/track-state.ts: 현재곡, 대기열, 기록은 이 파일만 바꾼다(src 전체를 훑는다). 다른 곳에서 직접 바꾸면 저장이 그 변화를 모른다.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";

const ROOT = path.join(import.meta.dirname, "..", "..");
const DIRS = ["src"];
const OWNER = path.join("src", "player", "track-state.ts");

const FORBIDDEN = [/\.queue\s*=(?!=)/, /\.queue\.(push|unshift|splice|shift|pop|sort|reverse|fill|copyWithin)\(/, /\.queue\[[^\]]*\]\]?\s*=(?!=)/, /\.currentTrack\s*=(?!=)/, /\.previousTracks\s*=(?!=)/, /\.previousTracks\.(push|unshift|splice|shift|pop)\(/];

// 코드 파일(.js, .ts). 선언 파일(.d.ts)은 코드가 아니다
const isCode = (name: string) => /\.(js|ts)$/.test(name) && !name.endsWith(".d.ts");

function codeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...codeFiles(rel));
    else if (isCode(entry.name)) out.push(rel);
  }
  return out;
}

test("현재곡, 대기열, 기록을 trackState 밖에서 직접 바꾸지 않는다", () => {
  const files = DIRS.flatMap(codeFiles).filter((f) => f !== OWNER);
  assert.ok(files.length > 50, `검사 대상이 너무 적다 (${files.length}개)`);

  const hits: string[] = [];
  for (const file of files) {
    const lines = fs.readFileSync(path.join(ROOT, file), "utf8").split("\n");
    lines.forEach((raw, i) => {
      const line = raw.replace(/(^|\s)\/\/.*$/, "");
      if (FORBIDDEN.some((re) => re.test(line))) hits.push(`${file}:${i + 1}  ${raw.trim()}`);
    });
  }
  assert.deepEqual(hits, [], "trackState의 함수를 쓸 것");
});
