// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/app/startup-prepare.ts: 화면 빌드가 없거나 오래됐으면 기동할 때 빌드하고, ffmpeg를 목표에 맞춘다. 최신 상태이거나 개발 모드이거나 빌드 도구가 없으면 건너뛰고, 실패해도 기동을 막지 않는다.
// 진짜 Vite 대신 빌드 정보를 남기는 가짜 vite.js를 임시 저장소에 둔다

import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildDashboardIfStale, alignFfmpegAtStartup, startupPreparation, type DashboardPaths } from "../../src/app/startup-prepare.ts";
import { _resetJobs } from "../../src/infra/script-job.ts";
import { TARGETS } from "../../src/media/ffmpeg/release.ts";
import { withConfig } from "../helpers/config.ts";
import logSink from "../../src/infra/log/sink.ts";
import { folderNames } from "../helpers/folder-names.ts";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "startup-prepare-"));
after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }));
afterEach(() => _resetJobs());
const events: string[] = [];
logSink.addDestination((rec) => void (typeof rec.event === "string" && events.push(rec.event)));

let n = 0;
/** 화면 소스 하나와 가짜 빌드 도구가 있는 임시 저장소. fail: 빌드 도구가 실패로 끝난다, noTool: 빌드 도구가 없다 */
function repo({ fail = false, noTool = false }: { fail?: boolean; noTool?: boolean } = {}): DashboardPaths & { runs: () => number } {
  const root = path.join(base, `repo-${++n}`);
  const dashboard = path.join(root, "dashboard");
  const dist = path.join(dashboard, "dist");
  fs.mkdirSync(path.join(dashboard, "src"), { recursive: true });
  fs.writeFileSync(path.join(dashboard, "src", "main.ts"), "export {};\n");
  const runs = path.join(root, "runs.log");
  if (!noTool) {
    const bin = path.join(dashboard, "node_modules", "vite", "bin");
    fs.mkdirSync(bin, { recursive: true });
    const body = fail
      ? `require("fs").appendFileSync(${JSON.stringify(runs)}, "x"); console.error("빌드 오류"); process.exit(1);`
      : `const fs = require("fs"), path = require("path");
fs.appendFileSync(${JSON.stringify(runs)}, "x");
fs.mkdirSync("dist", { recursive: true });
fs.writeFileSync(path.join("dist", "index.html"), "<html></html>");
fs.writeFileSync(path.join("dist", ".build-inputs.json"), JSON.stringify({ builtAt: Date.now() + 1000, files: ["dashboard/src/main.ts"] }));`;
    fs.writeFileSync(path.join(bin, "vite.js"), body);
  }
  return { root, dashboard, dist, runs: () => (fs.existsSync(runs) ? fs.readFileSync(runs, "utf8").length : 0) };
}

test("빌드가 없으면 빌드하고, 최신 상태가 된 뒤에는 다시 빌드하지 않는다", async () => {
  const r = repo();
  await buildDashboardIfStale(r);
  assert.equal(r.runs(), 1);
  assert.equal(fs.existsSync(path.join(r.dist, "index.html")), true);
  await buildDashboardIfStale(r);
  assert.equal(r.runs(), 1, "최신 상태면 건너뛴다");
});

test("빌드한 뒤 화면 소스가 바뀌면 다시 빌드한다", async () => {
  const r = repo();
  await buildDashboardIfStale(r);
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(path.join(r.dashboard, "src", "main.ts"), later, later);
  await buildDashboardIfStale(r);
  assert.equal(r.runs(), 2);
});

test("빌드에 실패해도 예외 없이 끝난다(기존 화면 유지)", async () => {
  const r = repo({ fail: true });
  await buildDashboardIfStale(r);
  assert.equal(r.runs(), 1);
});

test("빌드 도구가 없거나 개발 모드면 건너뛴다", async () => {
  const none = repo({ noTool: true });
  await buildDashboardIfStale(none);
  assert.equal(fs.existsSync(none.dist), false);
  const dev = repo();
  await withConfig({ dashboard: { devOrigin: true } }, () => buildDashboardIfStale(dev));
  assert.equal(dev.runs(), 0);
});

test("ffmpeg 맞추기: 받기 스크립트를 인자 없이 돌리고, 끝난 뒤 가리키지 않는 옛 폴더를 정리한다", { skip: !TARGETS[`${process.platform}-${process.arch}`] && "번들 ffmpeg가 없는 플랫폼은 맞추지 않는다" }, async () => {
  const dir = path.join(base, `ffmpeg-${++n}`);
  const release = "autobuild-2026-10-31-12-59";
  fs.mkdirSync(path.join(dir, `${release}-1`), { recursive: true });
  fs.mkdirSync(path.join(dir, `${release}-2`), { recursive: true });
  const script = path.join(base, `install-${n}.mjs`);
  const seen = path.join(base, `args-${n}.json`);
  // 가짜 받기 스크립트: 받은 인자를 적고, 두 번째 폴더를 가리키게 기록한다
  fs.writeFileSync(
    script,
    `import fs from "node:fs";
fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify(process.argv.slice(2)));
fs.writeFileSync(${JSON.stringify(path.join(dir, "state.json"))}, JSON.stringify({ active: { folder: "${release}-2", release: "${release}", asset: "a", sha256: "x", version: "v" }, previous: null, rejected: [], pin: null }));
console.log("✅ [ffmpeg] 설치");`,
  );
  await alignFfmpegAtStartup(dir, script);
  assert.deepEqual(JSON.parse(fs.readFileSync(seen, "utf8")), []);
  assert.deepEqual(folderNames(dir), [`${release}-2`, "state.json"]);
});

/** 기록이 folder를 가리키게 쓰고 line을 찍는 가짜 받기 스크립트 */
function fakeInstall(dir: string, folder: string, line: string): string {
  const script = path.join(base, `install-${++n}.mjs`);
  const state = { active: { folder, release: "autobuild-2026-10-31-12-59", asset: "a", sha256: "x", version: "v" }, previous: null, rejected: [], pin: null };
  fs.writeFileSync(
    script,
    `import fs from "node:fs";
fs.writeFileSync(${JSON.stringify(path.join(dir, "state.json"))}, ${JSON.stringify(JSON.stringify(state))});
console.log(${JSON.stringify(line)});`,
  );
  return script;
}

test("ffmpeg 맞추기: 바꿨는지는 스크립트가 찍은 글이 아니라 기록의 지금 빌드 폴더로 본다(바꿨을 때만 결과 줄을 남긴다)", { skip: !TARGETS[`${process.platform}-${process.arch}`] && "번들 ffmpeg가 없는 플랫폼은 맞추지 않는다" }, async () => {
  const dir = path.join(base, `ffmpeg-${++n}`);
  fs.mkdirSync(path.join(dir, "build-1"), { recursive: true });
  fs.mkdirSync(path.join(dir, "build-2"), { recursive: true });
  const aligned = () => events.filter((event) => event === "core.ffmpegAligned").length;
  const start = aligned();
  await alignFfmpegAtStartup(dir, fakeInstall(dir, "build-1", "INFO  [ffmpeg] already in use"));
  assert.equal(aligned(), start + 1, "기록이 없다가 생기면 남긴다");
  await alignFfmpegAtStartup(dir, fakeInstall(dir, "build-1", "INFO  [ffmpeg] installed"));
  assert.equal(aligned(), start + 1, "같은 폴더면 글과 상관없이 남기지 않는다");
  await alignFfmpegAtStartup(dir, fakeInstall(dir, "build-2", "INFO  [ffmpeg] 이미 사용 중"));
  assert.equal(aligned(), start + 2, "폴더가 바뀌면 글과 상관없이 남긴다");
});

test("ffmpeg 맞추기: FFMPEG_PATH를 쓰면 하지 않는다", async () => {
  const script = path.join(base, `never-${++n}.mjs`);
  fs.writeFileSync(script, `require("fs").writeFileSync(${JSON.stringify(path.join(base, "never-ran"))}, "x")`);
  await withConfig({ ffmpeg: { path: "C:/ffmpeg.exe" } }, () => alignFfmpegAtStartup(path.join(base, "none"), script));
  assert.equal(fs.existsSync(path.join(base, "never-ran")), false);
});

test("기동 준비는 처음 기다릴 때 한 번만 시작하고, 화면이 준비된 뒤 나머지를 차례로 한다", async () => {
  const seen: string[] = [];
  const step = (name: string) => async () => void seen.push(name);
  const prepare = startupPreparation({ screen: step("screen"), tools: [step("ffmpeg"), step("bgutil")] });
  assert.deepEqual(seen, []);
  await prepare.screen();
  await prepare.all();
  await prepare.screen();
  assert.deepEqual(seen, ["screen", "ffmpeg", "bgutil"]);
});
