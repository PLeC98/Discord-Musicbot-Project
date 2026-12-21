// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/player-stream.ts: SSE 연결 회계(연결 캡, idempotent cleanup), 넛지, 넛지 합치기, 운영 설정값 반영
// 쓰기에 실패하면 구독과 함께 perKey(연결 캡)도 정리한다. close 이벤트에만 기대면 close가 안 오는 비정상 종료에서 캡이 영구 점유된다.

import { test, after, mock } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { Response } from "express";
import { fakeWith } from "../helpers/fake.ts";
import { createPlayerStream } from "../../src/dashboard/player-stream.ts";
import config from "../../src/config/index.ts";
import { tunablesChanged } from "../../src/config/tunables-changed.ts";

const { maxPerUser } = config.dashboard.sse;
const DashboardEvents = createPlayerStream();
after(() => DashboardEvents.close());

// 연결 하나. 쓴 것을 모으고, failWrite면 쓰기가 예외를 던진다. closed는 이미 끊긴 연결
function makeRes({ closed = false } = {}) {
  const res = fakeWith<Response>()(
    Object.assign(new EventEmitter(), {
      writes: [] as string[],
      failWrite: false,
      closed,
      writeHead: () => {},
      flushHeaders: () => {},
      write: (s: string) => {
        if (res.failWrite) throw new Error("EPIPE");
        res.writes.push(s);
      },
      status: (code: number) => {
        res.statusCode = code;
        const sent = { type: () => sent, json: () => sent };
        return sent;
      },
    }),
  );
  return res;
}

// 볼 수 있는 서버(보낼 때 확인하는 것)
const sees =
  (...ids: string[]) =>
  (guildId: string) =>
    ids.includes(guildId);

test("쓰기 실패 시 구독, 연결 캡이 전부 정리됨(close를 기다리지 않는다)", () => {
  const res = makeRes();
  DashboardEvents.addClient(res, sees("evG2", "evG3"), "evU2");
  assert.equal(DashboardEvents.perKey.get("evU2"), 1);

  res.failWrite = true; // close 이벤트가 오지 않는 비정상 상태 가정
  DashboardEvents._emit("evG2");

  assert.equal(DashboardEvents.subs.size, 0);
  assert.equal(DashboardEvents.perKey.has("evU2"), false, "연결 캡 해제");
});

test("idempotent: 쓰기 실패 정리 후 늦은 close가 와도 이중 감산 없음", () => {
  const resA = makeRes();
  const resB = makeRes();
  DashboardEvents.addClient(resA, sees("evG4"), "evU3");
  DashboardEvents.addClient(resB, sees("evG4"), "evU3");
  assert.equal(DashboardEvents.perKey.get("evU3"), 2);

  resA.failWrite = true;
  DashboardEvents._pingAll(); // 쓰기 실패로 resA 정리
  resA.emit("close"); // 뒤늦은 close: 같은 cleanup이라 no-op

  assert.equal(DashboardEvents.perKey.get("evU3"), 1, "resB에 해당하는 것은 유지");
  resB.emit("close");
  assert.equal(DashboardEvents.perKey.has("evU3"), false);
});

// 호출부가 기다리는 사이 끊긴 연결(Node는 res.closed로 알린다)
const makeClosed = () => makeRes({ closed: true });

test("등록 전에 끊긴 연결은 받지 않는다(멤버 확인을 기다리는 사이 끊김. 그 뒤 건 close 감시는 불리지 않는다)", () => {
  const gone = makeClosed();
  DashboardEvents.addClient(gone, sees("evG9"), "evU9");
  assert.equal(DashboardEvents.perKey.has("evU9"), false, "연결 캡을 쥐지 않는다");
  assert.equal(DashboardEvents.subs.size, 0);
  assert.deepEqual(gone.writes, []);
});

test("연결 캡: 초과분은 429, 정리 후 재접속 가능", () => {
  const held = [];
  for (let i = 0; i < maxPerUser; i++) {
    const r = makeRes();
    DashboardEvents.addClient(r, sees("evG5"), "evU4");
    held.push(r);
  }
  const over = makeRes();
  DashboardEvents.addClient(over, sees("evG5"), "evU4");
  assert.equal(over.statusCode, 429, "캡 초과 거부");

  held[0].emit("close"); // 슬롯 하나 반환
  const retry = makeRes();
  DashboardEvents.addClient(retry, sees("evG5"), "evU4");
  assert.notEqual(retry.statusCode, 429, "정리 후 재접속 허용");

  for (const r of held.slice(1)) r.emit("close");
  retry.emit("close");
  assert.equal(DashboardEvents.perKey.has("evU4"), false);
});

// 한 연결이 여러 서버를 받는다. 어느 서버의 변화인지 없으면 전부 다시 조회해야 하고,
// 재생 바, 서버 화면이 자기 서버만 필터링할 수 없다.
test("넛지 페이로드에 guildId가 담긴다", () => {
  const res = makeRes();
  DashboardEvents.addClient(res, sees("evG9", "evG8"), "evU9");
  res.writes.length = 0;

  DashboardEvents._emit("evG9");

  assert.equal(res.writes.length, 1);
  const [head, body] = res.writes[0].split("data: ");
  assert.equal(head, "", "SSE data: 필드 하나여야 한다");
  assert.deepEqual(JSON.parse(body.trim()), { t: "changed", g: "evG9" });

  res.emit("close");
});

test("볼 수 없는 서버의 넛지는 받지 않는다. 보기 권한은 보낼 때 확인해 연결을 연 뒤 보이게 된 서버도 받는다", () => {
  const res = makeRes();
  const visible = new Set(["evG7"]);
  DashboardEvents.addClient(res, (id: string) => visible.has(id), "evU7");
  res.writes.length = 0;

  DashboardEvents._emit("evG6");
  assert.equal(res.writes.length, 0);
  visible.add("evG6"); // 연결을 연 뒤 들어간 서버
  DashboardEvents._emit("evG6");
  assert.equal(res.writes.length, 1);
  assert.deepEqual([...DashboardEvents.listUsers()], ["evU7"], "연결을 연 사람");

  res.emit("close");
});

test("봇이 나간 서버: 이제 볼 수 없어도 나가기 전에 멤버였던 사람의 연결에 바로 보낸다", async () => {
  const { botLeftGuild } = await import("../../src/dashboard/routes/player-events.ts");
  const member = makeRes();
  const other = makeRes();
  DashboardEvents.addClient(member, sees(), "leftU1");
  DashboardEvents.addClient(other, sees(), "leftU2");
  member.writes.length = 0;
  other.writes.length = 0;

  botLeftGuild(DashboardEvents, { id: "leftG", members: { cache: new Set(["leftU1", "stranger"]) } });
  assert.deepEqual(
    member.writes.map((w) => JSON.parse(w.replace("data: ", "").trim())),
    [{ t: "changed", g: "leftG" }],
  );
  assert.equal(other.writes.length, 0, "그 서버 멤버가 아니었던 사람");

  member.emit("close");
  other.emit("close");
});

test("서버 배치 신호: 내용 없이 그 사용자의 모든 연결(탭, 기기)에만, 쓰기 실패한 연결은 정리", () => {
  const tabA = makeRes();
  const tabB = makeRes();
  const other = makeRes();
  DashboardEvents.addClient(tabA, sees("layG"), "layU1");
  DashboardEvents.addClient(tabB, sees(), "layU1");
  DashboardEvents.addClient(other, sees("layG"), "layU2");
  for (const res of [tabA, tabB, other]) res.writes.length = 0;
  tabB.failWrite = true;

  DashboardEvents.notifyUser("layU1");
  assert.deepEqual(
    tabA.writes.map((w) => JSON.parse(w.replace("data: ", "").trim())),
    [{ t: "layout" }],
  );
  assert.equal(other.writes.length, 0, "다른 사용자");
  assert.equal(DashboardEvents.perKey.get("layU1"), 1, "쓰지 못한 탭은 빠진다");

  tabA.emit("close");
  other.emit("close");
});

test("넛지 합치기: 창 안의 알림은 한 번으로, 창이 지나면 다시 예약한다. 그 서버를 볼 이가 없으면 예약도 안 한다", () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const hub = createPlayerStream({ heartbeatMs: 60_000, maxPerUser: 5, coalesceMs: 250 });
  try {
    const res = makeRes();
    hub.addClient(res, sees("cG1"), "cU1");
    const nudges = () => res.writes.filter((w) => w.includes('"t":"changed"')).length;

    hub.notify("cG1");
    hub.notify("cG1");
    mock.timers.tick(249);
    hub.notify("cG1");
    assert.equal(nudges(), 0, "창이 끝나기 전에는 보내지 않는다");
    mock.timers.tick(1);
    assert.equal(nudges(), 1, "창 안의 세 번이 한 번으로");

    hub.notify("cG1");
    mock.timers.tick(250);
    assert.equal(nudges(), 2, "보낸 뒤의 알림은 새 창을 연다");

    hub.notify("cG-nobody");
    assert.equal(hub.coalesceTimers.has("cG-nobody"), false);
  } finally {
    hub.close();
    mock.timers.reset();
  }
});

// 운영 설정값을 저장하면 바로 적용된다. 상한, 합치기 창은 쓸 때 읽고, 하트비트는 바뀐 간격으로 다시 건다
test("설정 객체를 넘기면 상한, 하트비트를 다시 시작하지 않고 바꾼다. 닫은 허브는 알림을 안 듣는다", () => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const options = { heartbeatMs: 60_000, maxPerUser: 1, coalesceMs: 250 };
  const hub = createPlayerStream(options);
  try {
    const one = makeRes();
    hub.addClient(one, sees("hG1"), "hU1");
    const two = makeRes();
    hub.addClient(two, sees("hG1"), "hU1");
    assert.equal(hub.subs.size, 1, "상한 1");
    options.maxPerUser = 2;
    hub.addClient(makeRes(), sees("hG1"), "hU1");
    assert.equal(hub.subs.size, 2, "상한은 쓸 때 읽는다");

    const pings = () => one.writes.filter((w) => w.startsWith(": ping")).length;
    options.heartbeatMs = 10_000;
    tunablesChanged();
    mock.timers.tick(10_000);
    assert.equal(pings(), 1, "바뀐 간격으로 다시 걸었다");
  } finally {
    hub.close();
  }
  options.heartbeatMs = 5_000;
  tunablesChanged();
  assert.equal(hub.heartbeatMs, 10_000, "닫은 허브는 다시 걸지 않는다");
  mock.timers.reset();
});

test("reserve: 상한의 슬롯 하나를 먼저 잡는다(멤버 확인 전에). 연결이 닫히면 그 슬롯이 풀리고, 풀기는 몇 번 불러도 한 번", () => {
  const held = [];
  for (let i = 0; i < maxPerUser; i++) {
    const r = makeRes();
    DashboardEvents.addClient(r, sees(), "evCap");
    held.push(r);
  }
  assert.equal(DashboardEvents.reserve("evCap"), null, "상한이면 잡지 못한다");
  held[0].emit("close");
  const slot = DashboardEvents.reserve("evCap");
  assert.ok(slot);
  slot.release();
  slot.release();
  assert.equal(DashboardEvents.perKey.get("evCap"), maxPerUser - 1, "두 번 풀어도 슬롯 하나");
  for (const r of held.slice(1)) r.emit("close");
});

test("open: 잡은 슬롯으로 연다. 그사이 닫힌 연결은 열지 않고 슬롯은 호출한 쪽이 푼다. drop은 닫힘을 기다리지 않고 뺀다", () => {
  const slot = DashboardEvents.reserve("evOpen")!;
  const closed = makeClosed();
  assert.equal(DashboardEvents.open(closed, slot, sees()), false);
  slot.release();
  assert.equal(DashboardEvents.perKey.get("evOpen"), undefined);

  const live = makeRes();
  assert.equal(DashboardEvents.open(live, DashboardEvents.reserve("evOpen")!, sees()), true);
  assert.equal(DashboardEvents.perKey.get("evOpen"), 1);
  DashboardEvents.drop(live);
  assert.equal(DashboardEvents.perKey.get("evOpen"), undefined);
  live.emit("close");
  assert.equal(DashboardEvents.perKey.get("evOpen"), undefined, "닫힘이 또 와도 한 번만 푼다");
});

test("watching, watch: 그 서버를 멤버로 확인한 연결의 사용자, 연결을 연 뒤 확인한 서버를 더한다", () => {
  const a = makeRes();
  const b = makeRes();
  DashboardEvents.addClient(a, sees(), "evWa", new Set(["evW1"]));
  DashboardEvents.addClient(b, sees(), "evWb", new Set(["evW2"]));
  assert.deepEqual([...DashboardEvents.watching("evW1")], ["evWa"]);
  DashboardEvents.watch("evWb", "evW1");
  assert.deepEqual([...DashboardEvents.watching("evW1")].sort(), ["evWa", "evWb"]);
  a.emit("close");
  assert.deepEqual([...DashboardEvents.watching("evW1")], ["evWb"], "닫힌 연결은 빠진다");
  b.emit("close");
});
