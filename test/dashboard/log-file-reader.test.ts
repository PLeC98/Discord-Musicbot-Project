// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/log-file-reader.ts: 로그 파일 읽기(끝에서부터 페이지, 뒤로 이어 읽기, 시각으로 가기, 필터, 떼어진 파일 따라가기, 덜 된 줄)

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { listLogFiles, readLogPage, resolveLogFile, filteredLines, formatLogLine } from "../../src/dashboard/log-file-reader.ts";
import { backupPath, createFileDestination } from "../../src/infra/log/file.ts";

const T0 = 1_760_000_000_000;
/** i 번째 줄: 1초 간격, 셋마다 warn, 다섯마다 youtube 카테고리, retry 태그 */
const record = (i: number) => ({ time: T0 + i * 1000, level: i % 3 === 0 ? 40 : 30, msg: `줄 ${i} 재생 시작`, ...(i % 5 === 0 ? { category: "youtube", sub: "client", tags: ["retry"] } : { category: "player" }) });

const dirs: string[] = [];
after(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

function writeLog(n: number, extra = "") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "logread-test-"));
  dirs.push(dir);
  const file = path.join(dir, "bot.log");
  fs.writeFileSync(file, Array.from({ length: n }, (_, i) => JSON.stringify(record(i)) + "\n").join("") + extra);
  return { dir, file };
}
const all = { limit: 300, filter: {} };
const texts = (page: { lines: Array<{ text: string }> } | null) => page?.lines.map((l) => Number(l.text.split(" ")[1])) ?? [];

test("끝에서부터 페이지: 마지막 줄들이 순서대로, 앞에 더 있으면 more", async () => {
  const { file } = writeLog(1000);
  const target = await resolveLogFile(file, "bot.log");
  assert.ok(target);
  const page = await readLogPage(target, { ...all, limit: 10 });
  assert.deepEqual(texts(page), [990, 991, 992, 993, 994, 995, 996, 997, 998, 999]);
  assert.equal(page?.more, true);
  assert.equal(page?.later, false);
  assert.equal(page?.since, T0);
  // 그 앞 페이지: 첫 줄의 위치 앞
  const earlier = await readLogPage(target, { ...all, limit: 10, before: page?.lines[0].offset });
  assert.deepEqual(texts(earlier), [980, 981, 982, 983, 984, 985, 986, 987, 988, 989]);
  // 맨 앞까지
  const first = await readLogPage(target, { ...all, limit: 10, before: (await readLogPage(target, { ...all, limit: 995 }))?.lines[0].offset });
  assert.equal(first?.more, false);
});

test("뒤로 이어 읽기(after): 그 줄 다음부터, 끝까지 못 읽었으면 later", async () => {
  const { file } = writeLog(100);
  const target = (await resolveLogFile(file, "bot.log"))!;
  const head = (await readLogPage(target, { ...all, limit: 100 }))!;
  const page = await readLogPage(target, { ...all, limit: 5, after: head.lines[10].offset });
  assert.deepEqual(texts(page), [11, 12, 13, 14, 15]);
  assert.equal(page?.later, true);
  const tail = await readLogPage(target, { ...all, limit: 5, after: head.lines[95].offset });
  assert.deepEqual(texts(tail), [96, 97, 98, 99]);
  assert.equal(tail?.later, false);
});

test("시각으로 가기(at): 그 시각 이상인 첫 줄이 포함되고, 그 뒤 50줄까지 받는다", async () => {
  const { file } = writeLog(1000);
  const target = (await resolveLogFile(file, "bot.log"))!;
  const page = (await readLogPage(target, { ...all, limit: 100, at: T0 + 400_500 }))!;
  const nums = texts(page);
  assert.ok(nums.includes(401), "400.5초 뒤의 첫 줄은 401");
  assert.equal(nums.at(-1), 451);
  assert.equal(page.later, true);
  // 파일보다 앞, 뒤의 시각
  assert.equal(texts(await readLogPage(target, { ...all, limit: 100, at: T0 - 5000 }))[0], 0, "파일보다 이르면 첫 줄부터");
  assert.equal(texts(await readLogPage(target, { ...all, limit: 10, at: T0 + 10_000_000 })).at(-1), 999);
});

test("필터: 레벨, 카테고리, 태그, 검색(실시간 로그와 같은 규칙), 검색어가 있으면 파일 전체에서 일치하는 줄 수", async () => {
  const { file } = writeLog(100);
  const target = (await resolveLogFile(file, "bot.log"))!;
  const warn = (await readLogPage(target, { limit: 300, filter: { levels: new Set(["warn"] as const) } }))!;
  assert.ok(warn.lines.every((l) => l.level === "warn"));
  assert.equal(warn.lines.length, 34);
  assert.equal(warn.matches, undefined);
  const yt = (await readLogPage(target, { limit: 3, filter: { category: "youtube", tag: "retry" } }))!;
  assert.deepEqual(texts(yt), [85, 90, 95]);
  const found = (await readLogPage(target, { limit: 3, filter: { q: "줄 4" } }))!;
  assert.equal(found.matches, 11, "줄 4, 40 ~ 49");
  const ko = (await readLogPage(target, { limit: 3, filter: { q: "ㅈㅅ" } }))!;
  assert.equal(ko.matches, 100, "초성 ㅈㅅ(재생 시작)");
  assert.equal((await readLogPage(target, { limit: 3, filter: { levels: new Set() } }))!.lines.length, 0, "레벨을 모두 끄면 없다");
});

test("덜 써진 마지막 줄, 읽을 수 없는 줄은 건너뛴다", async () => {
  const { file } = writeLog(5, 'not json\n{"time":1,"lev');
  const target = (await resolveLogFile(file, "bot.log"))!;
  assert.deepEqual(texts(await readLogPage(target, all)), [0, 1, 2, 3, 4]);
  const [info] = await listLogFiles(file);
  assert.equal(info.lines, 5);
});

test("목록: 지금 파일이 먼저, 분리된 파일은 최근 것부터. 줄 수, 카테고리, 태그, 처음과 끝 시각", async () => {
  const { dir, file } = writeLog(10);
  fs.renameSync(file, backupPath(file, new Date(2026, 0, 1)));
  fs.writeFileSync(file, JSON.stringify(record(20)) + "\n");
  fs.writeFileSync(backupPath(file, new Date(2025, 0, 1)), JSON.stringify(record(-10)) + "\n");
  const files = await listLogFiles(file);
  assert.deepEqual(
    files.map((f) => [f.name, f.current, f.lines]),
    [
      ["bot.log", true, 1],
      [path.basename(backupPath(file, new Date(2026, 0, 1))), false, 10],
      [path.basename(backupPath(file, new Date(2025, 0, 1))), false, 1],
    ],
  );
  assert.deepEqual([files[1].firstAt, files[1].lastAt], [T0, T0 + 9000]);
  assert.deepEqual([files[1].categories, files[1].tags], [["player", "youtube"], ["retry"]]);
  // 지금 파일이 늘면 늘어난 부분까지
  fs.appendFileSync(file, JSON.stringify(record(21)) + "\n");
  assert.equal((await listLogFiles(file))[0].lines, 2);
  assert.ok(fs.existsSync(dir));
});

test("이름: 목록의 이름만 받는다(경로, 다른 파일은 없음)", async () => {
  const { dir, file } = writeLog(3);
  fs.writeFileSync(path.join(dir, "secret.txt"), "x");
  assert.equal(await resolveLogFile(file, "../secret.txt"), null);
  assert.equal(await resolveLogFile(file, "secret.txt"), null);
  assert.equal(await resolveLogFile(file, path.join(dir, "bot.log")), null);
  assert.equal(await resolveLogFile(file, ""), null);
  assert.ok(await resolveLogFile(file, "bot.log"));
});

test("보던 지금 파일이 분리됐으면 첫 줄의 시각(since)으로 분리된 파일을 찾아 이어 읽는다", async () => {
  const { file } = writeLog(50);
  const target = (await resolveLogFile(file, "bot.log"))!;
  const page = (await readLogPage(target, { ...all, limit: 10 }))!;
  const moved = backupPath(file, new Date(2026, 5, 1));
  fs.renameSync(file, moved);
  fs.writeFileSync(file, JSON.stringify(record(100)) + "\n");
  const again = await resolveLogFile(file, "bot.log", page.since);
  assert.equal(again?.name, path.basename(moved));
  assert.deepEqual(texts(await readLogPage(again!, { ...all, limit: 5, before: page.lines[0].offset })), [35, 36, 37, 38, 39]);
  // since 없이 호출하면 지금 파일
  assert.equal((await resolveLogFile(file, "bot.log"))?.name, "bot.log");
  // 떼어 낸 파일도 삭제됐으면 없음
  fs.unlinkSync(moved);
  assert.equal(await resolveLogFile(file, "bot.log", page.since), null);
});

test("다운로드: 필터링한 줄을 화면과 같은 열로, 시각은 보는 사람의 시간대", async () => {
  const { file } = writeLog(10);
  const target = (await resolveLogFile(file, "bot.log"))!;
  const lines = [];
  for await (const batch of filteredLines(target, { category: "youtube" })) lines.push(...batch);
  assert.equal(lines.length, 2);
  const kst = formatLogLine(lines[1], -540);
  assert.match(kst, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} INFO {2}youtube\/client #retry 줄 5 재생 시작$/);
  const utc = new Date(T0 + 5000).toISOString().replace("T", " ").replace("Z", "");
  assert.equal(formatLogLine(lines[1], 0).slice(0, 23), utc);
});

test("실제 파일 로거가 크기를 넘겨 파일을 분리해도, 보던 페이지에서 앞뒤로 이어 읽는다", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "logread-rotate-"));
  dirs.push(dir);
  const file = path.join(dir, "bot.log");
  const dest = createFileDestination({ file, maxBytes: 64 * 1024, maxAgeDays: 0, totalBytes: 0 });
  const write = (from: number, to: number) => {
    for (let i = from; i < to; i++) dest.write(record(i));
  };
  try {
    write(0, 200);
    const target = (await resolveLogFile(file, "bot.log"))!;
    const seen = (await readLogPage(target, { ...all, limit: 20 }))!;
    assert.deepEqual(texts(seen).slice(-2), [198, 199]);
    // 보는 동안 계속 쌓여 크기를 넘긴다: 지금 파일이 떼어지고 새 파일이 시작된다
    write(200, 2000);
    assert.ok((await listLogFiles(file)).length > 1, "분리된 파일이 생겼다");
    // 앞 페이지: 보던 파일(첫 줄 0)을 따라가 그 앞의 줄
    const moved = (await resolveLogFile(file, "bot.log", seen.since))!;
    assert.notEqual(moved.name, "bot.log");
    assert.deepEqual(texts(await readLogPage(moved, { ...all, limit: 3, before: seen.lines[0].offset })), [177, 178, 179]);
    // 뒤 페이지: 보던 마지막 줄 뒤로 이어지는 줄
    const after = (await readLogPage(moved, { ...all, limit: 3, after: seen.lines.at(-1)!.offset }))!;
    assert.deepEqual(texts(after), [200, 201, 202]);
  } finally {
    dest.close();
  }
});
