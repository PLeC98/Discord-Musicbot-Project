// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/infra/log/file.ts: NDJSON 파일 destination (원본 보존 / ANSI 제거 / 크기 회전 / 실패 시 조용히 중단)

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { createFileDestination, startFileCleanup, hasLogFiles, backupPath, nextBackupPath, stripAnsi, stamp, LINE_MAX } from "../../src/infra/log/file.ts";
const dirs: string[] = [];
after(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});
function tmpdir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "logfile-test-"));
  dirs.push(dir);
  return dir;
}

const rec = (msg: string, extra = {}) => ({ time: 1757400000000, level: 30, msg, ...extra });
const lines = (file: string) =>
  fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));

test("한 줄에 레코드 하나, 바인딩을 그대로 보존한다", () => {
  const file = path.join(tmpdir(), "bot.log");
  const dest = createFileDestination({ file, maxBytes: 1e9, maxAgeDays: 0, totalBytes: 0 });
  dest.write(rec("첫 줄", { category: "player", sub: "play", tags: ["retry"] }));
  dest.write(rec("둘째 줄", { category: "watchdog" }));
  dest.close();

  const out = lines(file);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], { time: 1757400000000, level: 30, msg: "첫 줄", category: "player", sub: "play", tags: ["retry"] });
  assert.equal(out[1].category, "watchdog");
});

test("ANSI만 벗긴다. 색이 남으면 grep이 깨진다", () => {
  const file = path.join(tmpdir(), "bot.log");
  const dest = createFileDestination({ file, maxBytes: 1e9, maxAgeDays: 0, totalBytes: 0 });
  dest.write(rec("\u001b[31m❌ 실패\u001b[39m"));
  dest.close();

  assert.equal(lines(file)[0].msg, "❌ 실패");
});

test("이어 쓰기: 재시작해도 기존 내용을 덮지 않는다", () => {
  const file = path.join(tmpdir(), "bot.log");
  const first = createFileDestination({ file, maxBytes: 1e9, maxAgeDays: 0, totalBytes: 0 });
  first.write(rec("이전 기동"));
  first.close();

  const second = createFileDestination({ file, maxBytes: 1e9, maxAgeDays: 0, totalBytes: 0 });
  second.write(rec("이번 기동"));
  second.close();

  assert.deepEqual(
    lines(file).map((l) => l.msg),
    ["이전 기동", "이번 기동"],
  );
});

// 분리된 파일에는 번호가 아니라 분리한 시각이 붙는다 (bot-2026-09-10T14-23-05.123.log).
// 번호 방식은 회전마다 파일 전부를 rename해야 하고, 번호의 뜻이 회전할 때마다 바뀐다.
// 이름순 정렬이 곧 시간순이라는 것이 이 방식의 계약이다.
const rotated = (dir: string) =>
  fs
    .readdirSync(dir)
    .filter((n) => /^bot-\d{4}-\d{2}-\d{2}T/.test(n))
    .sort();

test("합친 크기가 상한을 넘으면 오래된 떼어 낸 파일부터 지운다", () => {
  const dir = tmpdir();
  const file = path.join(dir, "bot.log");
  const dest = createFileDestination({ file, maxBytes: 120, maxAgeDays: 0, totalBytes: 400 });
  for (let i = 0; i < 8; i++) dest.write(rec(`줄 ${i} ${"x".repeat(100)}`));
  dest.close();
  const total = [file, ...rotated(dir).map((n) => path.join(dir, n))].reduce((sum, f) => sum + fs.statSync(f).size, 0);
  assert.ok(total <= 400 + 200, `합계 ${total}`);
  assert.ok(rotated(dir).length >= 1, "최근 것은 남긴다");
});

test("분리된 파일 이름은 시간순으로 정렬된다", () => {
  const dir = tmpdir();
  const file = path.join(dir, "bot.log");
  const dest = createFileDestination({ file, maxBytes: 120, maxAgeDays: 0, totalBytes: 0 });
  for (let i = 0; i < 4; i++) dest.write(rec(`줄 ${i} ${"x".repeat(100)}`));
  dest.close();

  const names = rotated(dir);
  assert.ok(names.length >= 3, `분리본이 쌓여야 한다 (${names.join(", ")})`);
  // 이름순 = 시간순이면, 첫 파일이 가장 먼저 쓴 줄을 담고 있어야 한다.
  assert.match(lines(path.join(dir, names[0]))[0].msg, /줄 0/);
  assert.deepEqual(names, [...names].sort(), "이름순이 곧 시간순");
});

test("분리 후에도 최신 줄은 bot.log에 있다", () => {
  const dir = tmpdir();
  const file = path.join(dir, "bot.log");
  const dest = createFileDestination({ file, maxBytes: 200, maxAgeDays: 0, totalBytes: 0 });
  dest.write(rec(`오래된 ${"x".repeat(150)}`)); // 여기서 분리
  dest.write(rec("최신"));
  dest.close();

  assert.match(lines(file).at(-1).msg, /최신/);
});

test("maxBytes=0이면 분리하지 않고 한 파일에 계속 쓴다", () => {
  const dir = tmpdir();
  const file = path.join(dir, "bot.log");
  const dest = createFileDestination({ file, maxBytes: 0, maxAgeDays: 0, totalBytes: 0 });
  for (let i = 0; i < 5; i++) dest.write(rec(`줄 ${i} ${"x".repeat(40)}`));
  dest.close();

  assert.equal(lines(file).length, 5);
  assert.equal(rotated(dir).length, 0, "분리본이 생기면 안 된다");
});

test("보관 일수와 합계 상한이 0이면 떼기는 하되 지우지 않는다", () => {
  const dir = tmpdir();
  const file = path.join(dir, "bot.log");
  const dest = createFileDestination({ file, maxBytes: 50, maxAgeDays: 0, totalBytes: 0 });
  for (let i = 0; i < 5; i++) dest.write(rec(`줄 ${i} ${"x".repeat(40)}`));
  dest.close();

  assert.ok(rotated(dir).length >= 4, "제한이 없으므로 계속 쌓인다");
});

test("로컬 날짜가 바뀌면 어제까지의 줄을 떼고, 떼어 낸 이름은 그 파일에 마지막으로 쓴 시각이다", () => {
  const dir = tmpdir();
  const file = path.join(dir, "bot.log");
  let at = new Date(2026, 11, 3, 23, 59, 0).getTime();
  const dest = createFileDestination({ file, maxBytes: 0, maxAgeDays: 0, totalBytes: 0, now: () => at });
  dest.write(rec("어제"));
  at = new Date(2026, 11, 4, 0, 0, 5).getTime();
  dest.write(rec("오늘"));
  dest.close();
  assert.deepEqual(rotated(dir), ["bot-2026-12-03T23-59-00.000.log"]);
  assert.deepEqual(
    lines(file).map((line) => line.msg),
    ["오늘"],
  );
});

test("며칠 꺼져 있다 켜면 열 때 옛 날짜의 파일을 뗀다", () => {
  const dir = tmpdir();
  const file = path.join(dir, "bot.log");
  fs.writeFileSync(file, `${JSON.stringify({ time: 0, level: 30, msg: "지난주" })}\n`);
  const lastWeek = new Date(2026, 10, 26, 12, 0, 0);
  fs.utimesSync(file, lastWeek, lastWeek);
  const dest = createFileDestination({ file, maxBytes: 0, maxAgeDays: 0, totalBytes: 0, now: () => new Date(2026, 11, 3, 9, 0, 0).getTime() });
  dest.close();
  assert.deepEqual(rotated(dir), ["bot-2026-11-26T12-00-00.000.log"]);
  assert.equal(fs.statSync(file).size, 0);
});

test("보관 일수가 지난 떼어 낸 파일은 열 때 지운다(이름의 시각 기준)", () => {
  const dir = tmpdir();
  const file = path.join(dir, "bot.log");
  for (const name of ["bot-2026-10-01T10-00-00.000.log", "bot-2026-11-20T10-00-00.000.log"]) fs.writeFileSync(path.join(dir, name), "x\n");
  const dest = createFileDestination({ file, maxBytes: 0, maxAgeDays: 30, totalBytes: 0, now: () => new Date(2026, 11, 3, 9, 0, 0).getTime() });
  dest.close();
  assert.deepEqual(rotated(dir), ["bot-2026-11-20T10-00-00.000.log"]);
});

test("파일 로그를 끈 동안에도 보관 일수가 지난 파일을 지운다: 현재 파일은 떼어 두었다가 기한이 지나면 지운다", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const dir = tmpdir();
  const file = path.join(dir, "bot.log");
  fs.writeFileSync(file, "x\n");
  const wrote = new Date(2026, 11, 1, 9, 0, 0);
  fs.utimesSync(file, wrote, wrote);
  fs.writeFileSync(path.join(dir, "bot-2026-10-01T10-00-00.000.log"), "x\n");
  let at = new Date(2026, 11, 3, 9, 0, 0).getTime();
  const cleanup = startFileCleanup({ file, maxAgeDays: 30, totalBytes: 0, now: () => at, tidyMs: 1000 });
  assert.deepEqual(rotated(dir), ["bot-2026-12-01T09-00-00.000.log"]);
  assert.equal(fs.existsSync(file), false);
  assert.equal(hasLogFiles(file), true);
  at += 29 * 24 * 60 * 60_000;
  t.mock.timers.tick(1000);
  assert.deepEqual(rotated(dir), []);
  assert.equal(hasLogFiles(file), false);
  cleanup.close();
});

test("파일 로그를 끈 동안 쓴 파일이 없으면 폴더를 만들지 않고 아무것도 알리지 않는다", () => {
  const file = path.join(tmpdir(), "logs", "bot.log");
  const notices: string[] = [];
  startFileCleanup({ file, maxAgeDays: 30, totalBytes: 100, notice: (line) => notices.push(line) }).close();
  assert.equal(fs.existsSync(path.dirname(file)), false);
  assert.deepEqual(notices, []);
});

test("직렬화 불가(순환 참조)여도 예외를 던지지 않고 메시지는 남긴다", () => {
  const file = path.join(tmpdir(), "bot.log");
  const dest = createFileDestination({ file, maxBytes: 1e9, maxAgeDays: 0, totalBytes: 0 });
  const circular: { self?: object } = {};
  circular.self = circular;
  dest.write(rec("순환 포함", { ctx: circular, category: "player", event: "player.demo" }));
  dest.close();

  assert.deepEqual(lines(file)[0], { time: 1757400000000, level: 30, category: "player", event: "player.demo", msg: "순환 포함" }, "분류와 문구 코드도 남긴다");
});

test("한 줄이 상한(LINE_MAX)을 넘으면 시각, 레벨, 카테고리, 글만 남기고 뺀 필드를 글 뒤에 적는다. 상한까지는 그대로", () => {
  const file = path.join(tmpdir(), "bot.log");
  const dest = createFileDestination({ file, maxBytes: 0, maxAgeDays: 0, totalBytes: 0 });
  // 상한에 1바이트 모자란 줄(줄바꿈 포함)
  const base = JSON.stringify(rec("", { category: "youtube", body: "" })).length + 1;
  dest.write(rec("", { category: "youtube", body: "a".repeat(LINE_MAX - base) }));
  dest.write(rec("", { category: "youtube", body: "a".repeat(LINE_MAX - base + 1) }));
  dest.write(rec("\x1b[31m긴 응답\x1b[0m", { category: "youtube", sub: "search", tags: ["retry"], list: ["가".repeat(200_000), "나".repeat(200_000)] }));
  dest.close();

  const raw = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  assert.deepEqual(
    raw.map((line) => Buffer.byteLength(line) + 1 <= LINE_MAX),
    [true, true, true],
  );
  const [exact, over, list] = raw.map((line) => JSON.parse(line));
  assert.equal(Buffer.byteLength(raw[0]) + 1, LINE_MAX);
  assert.equal(exact.body.length, LINE_MAX - base, "상한까지는 그대로");
  assert.deepEqual(over, { time: 1757400000000, level: 30, category: "youtube", msg: ` | 로그 줄이 상한을 넘어(${LINE_MAX + 1}바이트) 뺀 필드: body` });
  const listBytes = Buffer.byteLength(JSON.stringify(rec("긴 응답", { category: "youtube", sub: "search", tags: ["retry"], list: ["가".repeat(200_000), "나".repeat(200_000)] }))) + 1;
  assert.deepEqual(list, { time: 1757400000000, level: 30, category: "youtube", sub: "search", msg: `긴 응답 | 로그 줄이 상한을 넘어(${listBytes}바이트) 뺀 필드: tags, list` });
});

test("필드가 아주 많아 상한을 넘어도 줄인 레코드는 뺀 필드 이름을 몇 개만 적어 상한 안이다", () => {
  const file = path.join(tmpdir(), "bot.log");
  const dest = createFileDestination({ file, maxBytes: 0, maxAgeDays: 0, totalBytes: 0 });
  const many = Object.fromEntries(Array.from({ length: 20_000 }, (_, i) => [`${"k".repeat(60)}${i}`, i]));
  dest.write(rec("필드 많음", { ...many, event: "demo.many" }));
  dest.close();
  const [raw] = fs.readFileSync(file, "utf8").split("\n");
  assert.ok(Buffer.byteLength(raw!) + 1 <= LINE_MAX, `${Buffer.byteLength(raw!)}바이트`);
  const names = Array.from({ length: 10 }, () => "k".repeat(40)).join(", ");
  assert.match(JSON.parse(raw!).msg, new RegExp(`^필드 많음 \\| 로그 줄이 상한을 넘어\\(\\d+바이트\\) 뺀 필드: ${names} 외 19990개$`));
  assert.equal(JSON.parse(raw!).event, "demo.many", "문구 코드는 남긴다");
});

test("파일을 못 열면 예외를 던지지 않고 조용히 중단한다 (로깅이 봇을 멈추지 않는다)", () => {
  const blocker = path.join(tmpdir(), "blocked");
  fs.writeFileSync(blocker, "이건 파일이라 디렉터리로 못 만든다");
  const notices: string[] = []; // 안내 한 줄은 테스트 출력 대신 여기로
  const dest = createFileDestination({ file: path.join(blocker, "bot.log"), maxBytes: 1e9, maxAgeDays: 0, totalBytes: 0, notice: (line) => notices.push(line) });
  dest.write(rec("아무 데도 안 감"));
  dest.close();
  assert.equal(notices.length, 1, "멈춘다는 것을 한 번 알린다");
});

// 한 번 실패해도 실행 내내 멈추지 않는다. 간격을 두고 다시 열고, 멈췄던 동안을 파일에도 남긴다
test("멈춘 파일 로그는 간격마다 다시 열어 보고, 열리면 한 줄 알리고 멈췄던 동안을 파일에 남긴다", () => {
  const dir = path.join(tmpdir(), "later");
  fs.writeFileSync(dir, "지금은 파일이라 디렉터리로 못 만든다");
  let clock = 1_000_000;
  const notices: string[] = [];
  const dest = createFileDestination({ file: path.join(dir, "bot.log"), maxBytes: 1e9, maxAgeDays: 0, totalBytes: 0, notice: (line) => notices.push(line), retryMs: 30_000, now: () => clock });
  dest.write(rec("못 남김 1"));
  clock += 10_000;
  dest.write(rec("못 남김 2")); // 아직 간격 전: 다시 열어 보지 않는다
  assert.equal(notices.length, 1, "처음 한 번만 알린다");
  assert.match(notices[0], /파일 로그\(.*\) 실패: 파일을 열 수 없음/);

  clock += 30_000;
  dest.write(rec("못 남김 3")); // 간격이 지났지만 아직 막혀 있다: 같은 원인은 다시 알리지 않는다
  assert.equal(notices.length, 1);

  fs.rmSync(dir);
  clock += 30_000;
  dest.write(rec("다시 남김"));
  dest.close();
  assert.equal(notices.length, 2);
  assert.match(notices[1], /복구\(실패 2회\)/);
  const got = lines(path.join(dir, "bot.log"));
  assert.match(String(got[0].msg), /^파일 로그가 70초 동안 멈췄다가 재개됨\. 그동안 3줄을 남기지 못함$/);
  assert.equal(got[0].event, "log.fileResumed");
  assert.deepEqual(got[0].args, { seconds: 70, lost: 3 });
  assert.equal(got[1].msg, "다시 남김");
});

test("backupPath: 확장자 앞에 시각을 넣고, 확장자가 없으면 뒤에 붙인다", () => {
  const at = new Date(2026, 8, 10, 14, 23, 5, 123); // 월은 0부터라 8이 9월
  assert.equal(backupPath("/a/bot.log", at), "/a/bot-2026-09-10T14-23-05.123.log");
  assert.equal(backupPath("/a/bot", at), "/a/bot-2026-09-10T14-23-05.123");
});

// 같은 밀리초에 두 번 회전할 때 번호를 덧붙이면(`…407-2.log`) `-`가 `.`보다 작아
// 번호 붙은 쪽이 원본보다 앞으로 정렬된다(빠른 러너에서만 드러난다).
test("이름이 겹치면 시각을 밀어서 비운다. 이름순이 곧 시간순이어야 한다", () => {
  const at = new Date(2026, 8, 10, 14, 23, 5, 123);
  const taken = new Set(["/a/bot-2026-09-10T14-23-05.123.log", "/a/bot-2026-09-10T14-23-05.124.log"]);

  const first = nextBackupPath("/a/bot.log", (p) => taken.has(p), at);
  assert.equal(first, "/a/bot-2026-09-10T14-23-05.125.log");
  assert.deepEqual([...taken, first].sort(), [...taken].sort().concat(first), "나중 것이 이름순으로도 뒤");
  assert.equal(
    nextBackupPath("/a/bot.log", () => false, at),
    backupPath("/a/bot.log", at),
    "안 겹치면 그대로",
  );
});

test("stamp: 파일명에 못 쓰는 `:`를 쓰지 않는다", () => {
  assert.equal(stamp(new Date(2026, 0, 2, 3, 4, 5, 6)), "2026-01-02T03-04-05.006");
});

test("stripAnsi: 문자열이 아니면 그대로 통과", () => {
  assert.equal(stripAnsi(42), 42);
  assert.equal(stripAnsi(undefined), undefined);
});
