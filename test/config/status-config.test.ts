// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/config/status.ts, src/ui/bot-presence.ts: 상태 문구 설정(settings.db의 "status" 문서)과 그것을 읽는 BotPresence.
//
// 이 문서도 주인이 둘이라(손으로 고치는 운영자, 대시보드) 조용히 틀리는 것을 막는 게 핵심이다.
// 특히 날짜, 시간 비교가 문자열 비교라, 한 자리로 적으면 "형식 오류"가 아니라 "엉뚱한 날에 걸린다".

import { logRuleLine } from "../../src/rules/text/index.ts";
import { test, after } from "node:test";
import assert from "node:assert/strict";

import { useDocument, useDefaultDocuments } from "../helpers/config-docs.ts";
import * as documents from "../../src/config/documents.ts";
import * as statusConfig from "../../src/config/status.ts";
import type { StatusConfig } from "../../src/config/status.ts";
import sink from "../../src/infra/log/sink.ts";
import { BotPresence } from "../../src/ui/bot-presence.ts";
import { INTERVAL_DEFAULT } from "../../src/config/schema/status.ts";
import { ActivityType } from "discord.js";

after(() => useDefaultDocuments());

const ok = { messages: ["🎵 /play"] };

// ── 검사 ──────────────────────────────────────────────────────────────────

// 검사는 규칙 문제를 낸다. 여기서는 로그 언어로 변환해 문장으로 확인한다
const validateStatus = (data: unknown) => statusConfig.validateStatus(data).map(logRuleLine);

test("기본 문서는 아무 문제가 없다", () => {
  // 새로 설치한 사람이 곧바로 저장이 막히는 일이 없어야 한다
  assert.deepEqual(validateStatus(documents.defaultOf("status")), []);
});

test("활동 종류 목록은 BotPresence와 같다", () => {
  // 설정(config/)은 ui/ 의 BotPresence를 import할 수 없어(층 방향) 목록을 따로 들고 있다
  assert.deepEqual(Object.keys(BotPresence.TYPE_MAP), statusConfig.ACTIVITY_TYPES);
});

test("문구는 그냥 적어도 되고, 종류가 필요할 때만 풀어 적는다", () => {
  assert.deepEqual(validateStatus({ messages: ["🎵 /play", { text: "🎮 놀아요", type: "Playing" }] }), []);
});

test("쓸 수 없는 활동 종류는 걸린다", () => {
  // 잘못 적으면 오류 없이 "듣는 중"이 된다
  const problems = validateStatus({ messages: [{ text: "x", type: "playing" }] });
  assert.match(problems.join(" "), /활동 종류/);
});

test("기본 문구는 없어도 되고, 일정에는 하나는 있어야 한다. 빈 문구는 걸린다", () => {
  assert.deepEqual(validateStatus({ messages: [] }), []);
  assert.deepEqual(validateStatus({}), []);
  assert.match(validateStatus({ special: { 심야: { time: "22:00 ~ 06:00", messages: [] } } }).join(" "), /문구가 하나는/);
  assert.match(validateStatus({ messages: ["  "] }).join(" "), /빈 문구/);
});

test("문구가 128자를 넘으면 걸린다", () => {
  assert.match(validateStatus({ messages: ["가".repeat(129)] }).join(" "), /128자/);
});

test("interval은 10초보다 짧거나 하루보다 길 수 없다", () => {
  assert.match(validateStatus({ ...ok, interval: 5 }).join(" "), /10초 이상/);
  assert.match(validateStatus({ ...ok, interval: 86_401 }).join(" "), /86400초 이하/);
  for (const interval of [10, 86_400]) assert.deepEqual(validateStatus({ ...ok, interval }), []);
});

test("날짜, 시간은 두 자리로 적어야 한다", () => {
  // 비교가 문자열 비교라 "1-5"는 형식만 어긋나는 게 아니라 엉뚱한 날에 걸린다
  const of = (special: unknown) => validateStatus({ ...ok, special }).join(" ");

  assert.match(of({ 봄: { date: "3-1 ~ 3-31", messages: ["x"] } }), /두 자리/);
  assert.match(of({ 심야: { time: "2:00 ~ 6:00", messages: ["x"] } }), /두 자리/);
  assert.match(of({ 겨울: { date: "12-01", messages: ["x"] } }), /~로 나눠/);
  assert.match(of({ 이상: { date: "13-01 ~ 13-05", messages: ["x"] } }), /두 자리/);

  assert.deepEqual(validateStatus({ ...ok, special: { 봄: { date: "03-01 ~ 03-31", messages: ["x"] } } }), []);
  assert.deepEqual(validateStatus({ ...ok, special: { 심야: { time: "22:00 ~ 06:00", messages: ["x"] } } }), []);
});

test("조건이 하나도 없는 항목은 걸린다", () => {
  // 조건이 없으면 항상 맞아서 그 아래 항목이 전부 죽는다. 범위만 지우다 밟는 함정이다.
  const problems = validateStatus({ ...ok, special: { 아무때나: { messages: ["x"] } } });
  assert.match(problems.join(" "), /하나는 설정해야/);
});

test("항목 이름 규칙은 장르와 같다", () => {
  assert.match(validateStatus({ ...ok, special: { 2024: { date: "01-01 ~ 01-02", messages: ["x"] } } }).join(" "), /순서가 어긋나요/);
  assert.deepEqual(validateStatus({ ...ok, special: { "2024년": { date: "01-01 ~ 01-02", messages: ["x"] } } }), []);
});

// ── 읽기 ──────────────────────────────────────────────────────────────────

// 문서는 DB에 있고 고칠 대시보드가 실행돼야 하므로, 처음부터 틀렸어도 기동을 멈추지 않는다
test("처음 읽을 때 틀렸으면 문제를 한 줄씩 알리고 활동 문구 없이 돈다(예외를 던지지 않는다)", () => {
  const from = sink.buffer.length;
  useDocument("status", { interval: 1, messages: [""] });
  assert.deepEqual(statusConfig.status(), { messages: [] });
  const said = sink.buffer.slice(from).find((e) => e.level === "error");
  assert.ok(said?.text.startsWith(["활동 문구 설정 읽기 실패:", "   문구 변경 주기는 10초 이상 86400초 이하여야 해요", "   기본 문구: 빈 문구가 있어요"].join("\n")), said?.text);
});

test("돌던 중에 틀리면 예외를 던지지 않고 직전에 맞던 설정으로 돈다. 고치면 새 설정이 들어간다", () => {
  // status()는 회전 주기마다 setInterval 안에서 불리므로, 예외를 던지면 타이머에서 잡히지 않는 예외가 된다.
  useDocument("status", { interval: 30, messages: ["맞는 문구"] });
  assert.deepEqual(statusConfig.status().messages, ["맞는 문구"]);

  documents._use("status", { interval: 1, messages: [] });
  const kept = statusConfig.status();
  assert.equal(kept.interval, 30, "틀린 문서는 쓰지 않는다");
  assert.deepEqual(kept.messages, ["맞는 문구"]);

  documents._use("status", { interval: 60, messages: ["고친 문구"] });
  assert.deepEqual(statusConfig.status().messages, ["고친 문구"]);
});

// ── 선택 ────────────────────────────────────────────────────────────────

// 오늘이 언제인지를 정해 조건을 테스트한다
function managerAt({ date = "06-15", lunar = "05-10", time = "12:00" }) {
  return new BotPresence(NOT_READY, { calendar: { today: () => date, todayLunar: () => lunar, now: () => time } });
}

// 선택한 문구의 글자. 선택하지 못하면 실패
function textOf(manager: BotPresence, config: StatusConfig) {
  const entry = manager.getCurrentEntry(config);
  assert.ok(entry, "고른 문구가 있다");
  return entry.text;
}

const CONFIG_SAMPLE: StatusConfig = {
  messages: ["평소"],
  special: {
    크리스마스: { date: "12-24 ~ 12-26", messages: ["성탄"] },
    심야: { time: "22:00 ~ 06:00", messages: ["밤1", "밤2"] },
    설날: { lunar: "01-01 ~ 01-15", messages: ["설"] },
    겨울: { date: "12-01 ~ 12-31", messages: ["겨울"] },
  },
};

test("맞는 것이 없으면 기본 문구", () => {
  assert.equal(textOf(managerAt({}), CONFIG_SAMPLE), "평소");
});

test("위에서부터 먼저 맞는 것 하나를 쓴다", () => {
  // 크리스마스(12-24~26)가 겨울(12-01~31)보다 위에 있으므로 이긴다
  assert.equal(textOf(managerAt({ date: "12-25" }), CONFIG_SAMPLE), "성탄");
  assert.equal(textOf(managerAt({ date: "12-10" }), CONFIG_SAMPLE), "겨울");
});

test("자정을 걸친 시간대도 맞는다", () => {
  assert.equal(textOf(managerAt({ time: "23:30" }), CONFIG_SAMPLE), "밤1");
  assert.equal(textOf(managerAt({ time: "03:00" }), CONFIG_SAMPLE), "밤1");
  assert.equal(textOf(managerAt({ time: "12:00" }), CONFIG_SAMPLE), "평소");
});

test("음력 조건도 맞는다", () => {
  assert.equal(textOf(managerAt({ lunar: "01-03" }), CONFIG_SAMPLE), "설");
});

test("조건을 둘 이상 적으면 전부 맞아야 한다", () => {
  const config = { messages: ["평소"], special: { 이브밤: { date: "12-24 ~ 12-24", time: "20:00 ~ 23:59", messages: ["산타"] } } };

  assert.equal(textOf(managerAt({ date: "12-24", time: "21:00" }), config), "산타");
  assert.equal(textOf(managerAt({ date: "12-24", time: "10:00" }), config), "평소", "시간이 안 맞으면 안 쓴다");
  assert.equal(textOf(managerAt({ date: "12-23", time: "21:00" }), config), "평소", "날짜가 안 맞으면 안 쓴다");
});

test("문구는 순서대로 돌아간다", () => {
  const manager = managerAt({ time: "23:30" });
  const picked = [0, 1, 2].map((i) => {
    manager.rotationIndex = i;
    return textOf(manager, CONFIG_SAMPLE);
  });
  assert.deepEqual(picked, ["밤1", "밤2", "밤1"]);
});

test("풀어 적은 문구의 종류가 그대로 온다", () => {
  const config = { messages: [{ text: "놀아요", type: "Playing" }] };
  assert.deepEqual(managerAt({}).getCurrentEntry(config), { text: "놀아요", type: "Playing" });
});

// ── 걸기 ──────────────────────────────────────────────────────────────────

// 활동을 보내지 않는 클라이언트(달력, 설정만 볼 때)
const NOT_READY = { isReady: () => false };

// 건 활동. 여기서 보는 필드만. 지웠으면 undefined
type Activity = { name: string; type: number };

// ready: 게이트웨이 준비 여부다(client.isReady). 종료를 시작하면 false가 된다
function presenceClient() {
  const set: Array<Activity | undefined> = [];
  const state = { ready: true };
  return { set, state, client: { isReady: () => state.ready, user: { setActivity: (a?: Activity) => set.push(a) } } };
}

test("문구를 활동으로 건다. 종류를 안 적으면 듣는 중", () => {
  const { set, client } = presenceClient();
  let config: StatusConfig = { messages: ["평소", { text: "놀아요", type: "Playing" }] };
  const manager = new BotPresence(client, { load: () => config });

  manager.apply();
  manager.rotationIndex = 1;
  manager.apply();
  assert.deepEqual(set, [
    { name: "평소", type: ActivityType.Listening },
    { name: "놀아요", type: ActivityType.Playing },
  ]);

  // 로그인 전이면 건드리지 않는다
  const loggedOut = new BotPresence(NOT_READY, { load: () => ({ messages: ["x"] }) });
  loggedOut.apply();
  assert.equal(set.length, 2);
  config = { messages: [] };
  manager.apply();
  manager.apply();
  assert.deepEqual(set.slice(2), [undefined], "걸 문구가 없으면 걸어 둔 활동을 한 번만 지운다");
});

test("상태 문구를 끄면 활동을 지우고 다시 켜면 건다. 설정이 바뀌면 다음 주기를 기다리지 않고 새 주기로 돈다", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { set, client } = presenceClient();
  let config: StatusConfig = { interval: 60, messages: ["하나"] };
  const manager = new BotPresence(client, { load: () => config });
  manager.restart();
  assert.equal(set.length, 0, "시작하기 전에는 아무것도 안 한다");
  manager.start();

  config = { ...config, enabled: false };
  manager.restart();
  assert.deepEqual(
    set.map((a) => a?.name),
    ["하나", undefined],
  );
  config = { interval: 10, messages: ["둘"], enabled: true };
  manager.restart();
  t.mock.timers.tick(10_000);
  assert.deepEqual(
    set.map((a) => a?.name),
    ["하나", undefined, "둘", "둘"],
  );
  manager.stop();
});

test("간격마다 다음 문구로 돌리고, 간격은 10초보다 짧아지지 않는다. stop이 멈춘다", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { set, client } = presenceClient();
  const manager = new BotPresence(client, { load: () => ({ interval: 3, messages: ["하나", "둘"] }) });

  manager.start();
  assert.deepEqual(
    set.map((a) => a?.name),
    ["하나"],
    "시작하자마자 건다",
  );
  t.mock.timers.tick(9_999);
  assert.equal(set.length, 1, "3초로 적어도 10초");
  t.mock.timers.tick(1);
  assert.deepEqual(
    set.map((a) => a?.name),
    ["하나", "둘"],
  );

  manager.stop();
  t.mock.timers.tick(60_000);
  assert.equal(set.length, 2);
  manager.stop(); // 두 번 호출해도 된다
});

test("게이트웨이가 준비되지 않았으면(로그인 중, 끄는 중) 보내지 않는다. 끄는 중에 보내면 discord.js가 잡지 않는 rejection을 낸다", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { set, state, client } = presenceClient();
  const manager = new BotPresence(client, { load: () => ({ interval: 10, messages: ["하나", "둘"] }) });
  state.ready = false;
  manager.start();
  assert.equal(set.length, 0, "로그인 중에 늦게 온 시작");
  state.ready = true;
  t.mock.timers.tick(10_000);
  assert.equal(set.length, 1);
  state.ready = false;
  t.mock.timers.tick(30_000);
  assert.equal(set.length, 1, "끄는 중의 주기에는 보내지 않는다");
  manager.stop();
});

test("오늘, 음력 오늘, 지금은 MM-DD, HH:MM 모양", () => {
  const calendar = new BotPresence(NOT_READY).calendar;
  assert.equal(calendar, BotPresence.CALENDAR, "정하지 않으면 진짜 달력");
  assert.match(calendar.today(), /^\d{2}-\d{2}$/);
  assert.match(calendar.todayLunar(), /^\d{2}-\d{2}$/);
  assert.match(calendar.now(), /^\d{2}:\d{2}$/);
});

test("load는 설정 로더의 status()를 호출한다", () => {
  assert.equal(new BotPresence(NOT_READY).load(), statusConfig.status());
});

// 비운 간격은 봇, 대시보드가 같은 기본값을 쓰고, 그 값은 기본 문서에 적힌 것과 같다(손대지 않은 설정과 비운 필드가 같게 돈다)
test("간격의 기본값은 기본 문서의 값과 같다", () => {
  assert.equal((documents.defaultOf("status") as { interval?: unknown }).interval, INTERVAL_DEFAULT);
});
