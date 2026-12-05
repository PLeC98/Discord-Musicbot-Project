// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/infra/http.ts, link-status.ts: 바깥 서비스로 나가는 요청은 한 클라이언트를 지나고, 서비스마다 호출한 결과를 남긴다

import { logRuleLine } from "../../src/rules/text/index.ts";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { httpFor } from "../../src/infra/http.ts";
import { rule } from "../../src/rules/rule-problem.ts";
import { _reset, linkStatus, RECENT } from "../../src/infra/link-status.ts";

beforeEach(_reset);

const answer = (status: number) => async () => new Response("{}", { status });
const fail = (error: Error) => async (): Promise<Response> => {
  throw error;
};
const outcomes = () => linkStatus("lastfm")?.recent.map((one) => [one.ok, one.error && logRuleLine(one.error)]);

test("응답을 받으면 성공(4xx 포함), 5xx, 429, 401, 403은 실패. 마지막 성공 때를 둔다", async () => {
  const http = httpFor("lastfm");
  assert.equal(linkStatus("lastfm"), null, "호출하기 전에는 없다");

  for (const status of [200, 404, 503, 429, 401]) {
    http.useFetch(answer(status));
    assert.equal((await http.fetch("https://example.test/")).status, status, "응답은 그대로 돌려준다");
  }
  assert.deepEqual(outcomes(), [
    [true, null],
    [true, null],
    [false, "서버 오류(HTTP 503)"],
    [false, "요청 제한(HTTP 429)"],
    [false, "인증 실패(HTTP 401)"],
  ]);
  const { recent, lastOkAt } = linkStatus("lastfm")!;
  assert.equal(lastOkAt, recent[1].at);
  assert.ok(recent.every((one) => one.ms >= 0));
});

test("연결 실패, 시간 초과는 원인을 남기고 예외를 던진다. 호출한 쪽이 끊은 것은 남기지 않는다", async () => {
  const http = httpFor("lastfm");
  const refused = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
  const aborted = Object.assign(new Error("aborted"), { name: "AbortError" });
  for (const error of [refused, timeout, aborted]) {
    http.useFetch(fail(error));
    await assert.rejects(http.fetch("https://example.test/"), error);
  }
  assert.deepEqual(outcomes(), [
    [false, "연결 거부(ECONNREFUSED)"],
    [false, "시간 초과"],
  ]);
  assert.equal(linkStatus("lastfm")!.lastOkAt, null);
});

test("서비스마다 따로, 최근 몇 번만 둔다", async () => {
  const lastfm = httpFor("lastfm");
  const vocadb = httpFor("vocadb");
  lastfm.useFetch(answer(200));
  vocadb.useFetch(answer(500));
  for (let i = 0; i < RECENT + 3; i++) await lastfm.fetch("https://example.test/");
  await vocadb.fetch("https://example.test/");
  assert.equal(linkStatus("lastfm")!.recent.length, RECENT);
  assert.deepEqual(
    linkStatus("vocadb")!.recent.map((one) => one.error && logRuleLine(one.error)),
    ["서버 오류(HTTP 500)"],
  );
});

test("read는 응답을 읽어 판정한 대로 한 번만 남긴다: 판정, 본문 읽기 실패, 연결 실패. 호출한 쪽이 끊은 것은 남기지 않는다", async () => {
  const http = httpFor("lastfm");
  const judge = async (res: Response) => {
    const body = (await res.json()) as { ok?: boolean };
    return { value: body, error: body.ok ? null : rule("link-bad-body") };
  };
  http.useFetch(async () => new Response('{"ok":true}', { status: 404 }));
  assert.deepEqual(await http.read("https://example.test/", undefined, judge), { ok: true }, "판정한 값을 돌려준다");
  http.useFetch(async () => new Response("{}", { status: 503 }));
  assert.deepEqual(await http.read("https://example.test/", undefined, judge), {}, "상태 코드로 판정하지 않는다");
  http.useFetch(async () => new Response("<html>", { status: 200 }));
  await assert.rejects(http.read("https://example.test/", undefined, judge), SyntaxError);
  http.useFetch(fail(Object.assign(new Error("timed out"), { name: "TimeoutError" })));
  await assert.rejects(http.read("https://example.test/", undefined, judge));
  http.useFetch(fail(Object.assign(new Error("aborted"), { name: "AbortError" })));
  await assert.rejects(http.read("https://example.test/", undefined, judge));
  assert.deepEqual(outcomes(), [
    [true, null],
    [false, "응답을 읽지 못함"],
    [false, "응답을 읽지 못함"],
    [false, "시간 초과"],
  ]);
});
