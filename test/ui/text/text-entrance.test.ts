// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 언어 폴더(locales/<언어>/)는 진입점으로만 import한다. 밖에서 직접 import하거나 모듈 맨 위에 문구표를 꺼내 두면 언어 선택을 건너뛰어 늘 한 언어가 된다.
// 층 지킴: 누가 보는지 모르는 층은 언어를 고르지 않고 코드와 값만 낸다(로그 언어로 그리는 로그는 된다)

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { LANGUAGES } from "../../../src/rules/languages.ts";

const ROOT = path.join(import.meta.dirname, "..", "..", "..");
const posix = (p: string) => p.split(path.sep).join("/");
const LANGUAGE_DIRS = LANGUAGES.map((one) => one.tag);

/** 아직 언어를 받을 수 없어 기준 언어로 import하는 자리. 언어를 받게 되면 뺀다 */
const NOT_YET: ReadonlySet<string> = new Set<string>([]);

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const entry of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      const child = posix(path.join(rel, entry.name));
      if (entry.isDirectory()) walk(child);
      else if (/\.(ts|vue)$/.test(entry.name)) out.push(child);
    }
  };
  walk(dir);
  return out;
}

// import, export ... from, import()의 경로(타입 import 포함)
const specifiersOf = (source: string) => [...source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^"';]*?from\s+"([^"]+)"|import\(\s*"([^"]+)"\s*\)/g)].map((m) => m[1] ?? m[2]);

/** 그 파일이 import한 언어 폴더(locales/<언어>/<bot, rules, screen, log>) */
function languageDirsCalled(file: string): string[] {
  const source = fs.readFileSync(path.join(ROOT, file), "utf8");
  return specifiersOf(source)
    .filter((spec) => spec.startsWith("."))
    .map((spec) => posix(path.join(path.dirname(file), spec)))
    .filter((target) => LANGUAGE_DIRS.some((tag) => ["bot", "rules", "screen", "log"].some((part) => target.startsWith(`locales/${tag}/${part}/`))))
    .map((target) => target.split("/").slice(0, 3).join("/"));
}

/** 언어 폴더를 import해도 되는 파일: 같은 언어 폴더, 진입점, 그 언어의 문구표 테스트 */
function allowed(file: string, dir: string): boolean {
  const [, tag, part] = dir.split("/");
  if (file.startsWith(`${dir}/`)) return true;
  if (part === "log") return file === "src/infra/log/text.ts";
  if (part !== "screen" && ["src/ui/text/index.ts", "src/ui/text/shared.ts", "src/ui/text/contract.ts", "src/rules/text/index.ts"].includes(file)) return true;
  if (part === "screen" && ["dashboard/src/text/index.ts", "dashboard/src/emoji-list/index.ts"].includes(file)) return true;
  // 화면의 같은 언어 번들(화면도 쓰는 봇 문구와 규칙 문구를 담는다)
  if (part !== "screen" && file === `locales/${tag}/screen/index.ts`) return true;
  // 같은 언어의 봇 문구가 규칙 문구(소스 이름 등)를 쓴다
  if (part === "rules" && file.startsWith(`locales/${tag}/bot/`)) return true;
  if (part === "screen" && ["test/dashboard/emoji-list.test.ts", "test/dashboard/twemoji-font.test.ts"].includes(file)) return true;
  // 그 언어의 문구표 테스트, 문구 번들 자체를 시험하는 테스트
  if (file.startsWith(`test/ui/text/${tag}/`) || /^test\/ui\/text\/[^/]+\.test\.ts$/.test(file)) return true;
  if (file.startsWith(`test/rules/text/${tag}/`) || /^test\/rules\/text\/[^/]+\.test\.ts$/.test(file)) return true;
  return NOT_YET.has(file);
}

test("언어 폴더는 진입점, 같은 언어 폴더, 그 언어의 문구표 테스트에서만 import한다", () => {
  const wrong = [...filesUnder("src"), ...filesUnder("locales"), ...filesUnder("dashboard/src"), ...filesUnder("test"), ...filesUnder("scripts")].flatMap((file) =>
    languageDirsCalled(file)
      .filter((dir) => !allowed(file, dir))
      .map((dir) => `${file} → ${dir}`),
  );
  assert.deepEqual([...new Set(wrong)], []);
});

test("허용 목록에 든 파일은 아직 언어 폴더를 import한다(옮겼으면 목록에서 뺀다)", () => {
  const stale = [...NOT_YET].filter((file) => !fs.existsSync(path.join(ROOT, file)) || languageDirsCalled(file).length === 0);
  assert.deepEqual(stale, []);
});

// 맨 위에서 문구표를 꺼내도 되는 파일
const TOP_ALLOWED: ReadonlySet<string> = new Set<string>([]);

test("모듈 맨 위에서 문구표를 꺼내 두지 않는다", () => {
  const TOP = /^(?:export\s+)?(?:const|let|var)\s+[^=]+=\s*(?:textFor|sharedTextFor|publicText|privateText|audienceText)\(/m;
  const wrong = [...filesUnder("src"), ...filesUnder("dashboard/src")].filter((file) => !TOP_ALLOWED.has(file) && TOP.test(fs.readFileSync(path.join(ROOT, file), "utf8")));
  assert.deepEqual(wrong, []);
});

/** 그 파일이 import한 src 안 모듈(src/ 기준 경로) */
function modulesCalled(file: string): string[] {
  const source = fs.readFileSync(path.join(ROOT, file), "utf8");
  return specifiersOf(source)
    .filter((spec) => spec.startsWith("."))
    .map((spec) => posix(path.join(path.dirname(file), spec)));
}

// 누가 보는지 모르는 층. 문구표는 로그 언어로만(textFor(logLanguage())) 호출할 수 있다
const NO_AUDIENCE = ["src/usecases", "src/player", "src/sources", "src/autoplay"];
// 문구표를 아예 import하지 않는 층
const NO_TEXT = ["src/rules", "src/config", "src/store"];
// 보낼 때 그 서버의 언어를 고르는 전달 어댑터
const PICKS_LANGUAGE: ReadonlySet<string> = new Set(["src/usecases/responders.ts"]);
const TEXT_ENTRANCES = ["src/ui/text/index.ts", "src/ui/text/shared.ts"];

test("재생, 유스케이스, 소스, 자동재생은 언어를 고르지 않고, 문구표는 로그 언어로만 호출한다. 규칙, 설정, 저장소는 문구표를 import하지 않는다", () => {
  const wrong = [...NO_AUDIENCE, ...NO_TEXT].flatMap(filesUnder).flatMap((file) => {
    const called = modulesCalled(file);
    const source = fs.readFileSync(path.join(ROOT, file), "utf8");
    const picks = called.includes("src/ui/language.ts") && !PICKS_LANGUAGE.has(file);
    const text = called.some((target) => TEXT_ENTRANCES.includes(target));
    const strict = NO_TEXT.some((dir) => file.startsWith(`${dir}/`));
    // 로그 언어가 아닌 인자로 문구표를 꺼낸다
    const notLog = [...source.matchAll(/\b(?:textFor|sharedTextFor)\(([^()]*(?:\(\))?)\)/g)].some((m) => m[1].trim() !== "logLanguage()");
    // 규칙 문구표(rules/text)는 이 층들도 호출하지만 로그 언어로만
    const ruleNotLog = [...source.matchAll(/\bruleTextFor\(([^()]*(?:\(\))?)\)/g)].some((m) => m[1].trim() !== "logLanguage()");
    return [picks && `${file}: ui/language`, text && (strict || notLog) && `${file}: 문구표`, ruleNotLog && `${file}: 규칙 문구표`].filter((one): one is string => Boolean(one));
  });
  assert.deepEqual(wrong, []);
});

test("화면이 닿는 모듈은 규칙 문구의 진입점(rules/text/index)을 import하지 않는다(모든 언어가 화면 번들에 담긴다. 화면은 같은 언어의 폴더를 번들로 받는다)", () => {
  const seen = new Set<string>();
  const visit = (rel: string) => {
    if (seen.has(rel) || !fs.existsSync(path.join(ROOT, rel))) return;
    seen.add(rel);
    for (const spec of specifiersOf(fs.readFileSync(path.join(ROOT, rel), "utf8"))) {
      if (spec.startsWith(".") && /\.(ts|vue)$/.test(spec)) visit(posix(path.join(path.dirname(rel), spec)));
    }
  };
  for (const file of filesUnder("dashboard/src")) visit(file);
  assert.ok(seen.has("src/rules/rule-problem.ts"), "따라가기가 규칙 문제 모듈까지 닿는다");
  assert.ok(!seen.has("src/rules/text/index.ts"));
  assert.ok(!seen.has("src/infra/log/text.ts"), "로그 문구 진입점도 import하지 않는다");
});
