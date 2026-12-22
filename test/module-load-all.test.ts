// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src 전체와 언어 폴더의 봇 문구, 규칙 문장(locales/<언어>/bot, rules): 봇 쪽 모듈을 전부 불러 본다.
//
// 옮기기만 하는 파일은 다른 테스트가 덜 덮어서, 경로가 깨져도 아무도 모를 수 있다. 파일을 옮길 때의
// 불러오기 실패를 여기서 먼저 잡는다. 진입 파일(src/index.ts)은 불러오는 순간 봇이 디스코드에 로그인하므로 꼭 뺀다.

import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

import { pathToFileURL } from "node:url";

const load = (file: string) => import(pathToFileURL(file).href);

const ROOT = path.join(import.meta.dirname, "..");
// 화면 문구(locales/<언어>/screen)는 Vue를 import하므로 Node에서는 import하지 않는다
const DIRS = [
  "src",
  ...fs
    .readdirSync(path.join(ROOT, "locales"), { withFileTypes: true })
    .filter((one) => one.isDirectory())
    .flatMap((one) => [`locales/${one.name}/bot`, `locales/${one.name}/rules`]),
];

function walk(dir: string, out: string[] = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    // 선언 파일(.d.ts)은 타입만 있어 불러올 것이 없다
    else if (/\.(c?js|ts)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

// 진입 파일. 불러오면 실제 봇이 켜진다(토큰으로 로그인, 대시보드, POToken 서버)
const ENTRY = path.join(ROOT, "src", "index.ts");
// 진입 파일의 첫 줄. 불러오면 .env가 없을 때 userdata/에 만들고 .env를 읽는다(테스트는 둘 다 하면 안 된다)
const BOOTSTRAP = path.join(ROOT, "src", "app", "env-bootstrap.ts");
const files = DIRS.flatMap((d) => walk(path.join(ROOT, d))).filter((f) => f !== ENTRY && f !== BOOTSTRAP);
const rel = (f: string) => path.relative(ROOT, f).replace(/\\/g, "/");

test("불러올 파일이 있다(폴더를 잘못 가리키면 아무것도 안 불러 보고 통과한다)", () => {
  assert.ok(files.length >= 100, `${files.length}개`);
});

test("진입 파일은 불러 보지 않는다(봇이 켜진다)", () => {
  assert.ok(fs.existsSync(ENTRY), "진입 파일 자리가 맞다");
  assert.equal(files.includes(ENTRY), false);
});

for (const file of files) {
  test(`불러오기: ${rel(file)}`, async () => {
    const mod = await load(file);
    assert.ok(mod !== undefined && mod !== null, "무언가를 내보낸다");
  });
}

// 목록 파일(index.ts)은 명령, 이벤트가 아니다
const modulesOf = (dir: string) => walk(path.join(ROOT, dir)).filter((f) => path.basename(f) !== "index.ts");

test("명령은 data와 execute를, 이벤트는 name과 execute를 가진다", async () => {
  for (const file of modulesOf(path.join("src", "discord", "commands"))) {
    const { default: cmd } = await load(file);
    assert.ok(cmd.data?.name, `${rel(file)}: data.name`);
    assert.equal(typeof cmd.execute, "function", `${rel(file)}: execute`);
  }
  for (const file of modulesOf(path.join("src", "discord", "events"))) {
    const { default: ev } = await load(file);
    assert.ok(ev.name, `${rel(file)}: name`);
    assert.equal(typeof ev.execute, "function", `${rel(file)}: execute`);
  }
});
