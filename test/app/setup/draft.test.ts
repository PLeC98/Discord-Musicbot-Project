// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/app/setup/draft.ts: 첫 설정에서 정하고 있는 값. 확인한 값만 한 번 넘기고, 섞인 요청에도 한 앱의 값만 남긴다

import { test } from "node:test";
import assert from "node:assert/strict";
import { createDraft, type Checks, type Known } from "../../../src/app/setup/draft.ts";
import { BASICS, NONE, checksOf, foundOf } from "../../helpers/setup.ts";

const draftOf = (known: Partial<Known> = {}, checks: Partial<Checks> = {}) => createDraft({ known: { ...NONE, ...known }, checks: { ...checksOf(), ...checks }, defaults: BASICS });

test("차례대로 정하고 시작하면 확인한 값을 한 번 넘긴다", async () => {
  const draft = draftOf();
  assert.equal(await draft.token(" a.token "), null);
  assert.equal(await draft.address("https://a.example", 33333), null);
  assert.equal(await draft.secret(" a-secret "), null);
  assert.equal(draft.view().redirect, "missing");
  assert.equal(await draft.start("ko"), null);
  const settled = await draft.finished;
  assert.equal(settled.token, "a.token");
  assert.equal(settled.secret, "a-secret");
  assert.equal(settled.found.app.id, "a");
  assert.deepEqual(settled.basics, BASICS);
  assert.equal(settled.language, "ko");
});

test("정하지 않은 것이 있으면 시작하지 않는다", async () => {
  const draft = draftOf();
  assert.deepEqual(await draft.start(null), { reason: "incomplete" });
  assert.deepEqual(await draft.permissions({ userInstall: false }), { reason: "incomplete" });
  assert.deepEqual(await draft.secret("a-secret"), { reason: "incomplete" });
  await draft.token("a.token");
  await draft.address("", 33333);
  assert.deepEqual(await draft.secret(null), { reason: "empty" });
  assert.deepEqual(await draft.start(null), { reason: "incomplete" });
  assert.equal(draft.view().progress, null);
});

test("거절된 값은 앞의 값을 지우지 않는다", async () => {
  const draft = draftOf();
  await draft.token("a.token");
  await draft.address("", 33333);
  await draft.secret("a-secret");
  assert.deepEqual(await draft.token("bad"), { reason: "token-wrong", status: 401 });
  assert.deepEqual(await draft.secret("b-secret"), { reason: "secret-wrong", status: 401 });
  assert.deepEqual(await draft.address("bad", 33333), { reason: "address-bad" });
  assert.equal(await draft.start(null), null);
  assert.equal((await draft.finished).secret, "a-secret");
});

test("앱이 바뀌면 시크릿을 버리고, 같은 앱의 새 토큰이면 남긴다", async () => {
  const draft = draftOf();
  await draft.token("a.token");
  await draft.address("", 33333);
  await draft.secret("a-secret");
  await draft.token("a.token2");
  assert.equal(draft.view().secret, true);
  await draft.token("b.token");
  assert.equal(draft.view().secret, false);
  assert.equal(draft.view().redirect, null);
  assert.deepEqual(await draft.start(null), { reason: "incomplete" });
});

test("주소를 바꾸면 돌아올 주소의 확인을 버리고, 시크릿 없이 다시 확인한다", async () => {
  const draft = draftOf();
  await draft.token("a.token");
  await draft.address("http://localhost:33333", 33333);
  await draft.secret("a-secret");
  assert.equal(draft.view().redirect, "ok");
  await draft.address("https://a.example", 33333);
  assert.equal(draft.view().redirect, null);
  assert.equal(await draft.secret(null), null);
  assert.equal(draft.view().redirect, "missing");
  assert.equal(draft.view().secret, true);
});

test("두 탭이 다른 앱을 동시에 넣어도 한 앱의 값만 남는다", async () => {
  const draft = draftOf();
  await draft.address("", 33333);
  const answers = await Promise.all([draft.token("a.token"), draft.secret("a-secret"), draft.token("b.token"), draft.secret("a-secret"), draft.start(null)]);
  assert.deepEqual(answers, [null, null, null, { reason: "secret-wrong", status: 401 }, { reason: "incomplete" }]);
  assert.equal(draft.view().app?.id, "b");
});

test("동시에 두 번 시작해도 한 번만 넘기고, 그 뒤에는 아무것도 바꾸지 않는다", async () => {
  const draft = draftOf();
  await draft.token("a.token");
  await draft.address("", 33333);
  await draft.secret("a-secret");
  assert.deepEqual(await Promise.all([draft.start("ko"), draft.start(null), draft.token("b.token")]), [null, null, null]);
  assert.equal((await draft.finished).language, "ko");
  assert.equal(await draft.address("https://b.example", 1), null);
  assert.equal(draft.view().app?.id, "a");
  assert.equal(draft.view().address?.url, "http://localhost:33333");
});

test("이미 정해진 값은 바꾸지 않는다", async () => {
  const known: Partial<Known> = { token: { value: "a.token", found: foundOf("a") }, address: { url: "https://set.example", port: 1, kind: "https" }, secret: { value: "a-secret", fixed: true }, basics: true };
  const draft = draftOf(known);
  assert.deepEqual(draft.view().settled, { token: true, address: true, secret: true, basics: true });
  assert.equal(draft.view().redirect, "missing");
  await draft.token("b.token");
  await draft.address("https://other.example", 2);
  await draft.secret("b-secret");
  await draft.basics(BASICS);
  await draft.start(null);
  const settled = await draft.finished;
  assert.deepEqual([settled.token, settled.secret, settled.address.url, settled.basics], ["a.token", "a-secret", "https://set.example", null]);
});

test("환경 변수의 시크릿과 다른 앱의 토큰은 거절하고, 저장해 둔 시크릿이 맞지 않으면 시크릿을 다시 받는다", async () => {
  const fixed = draftOf({ secret: { value: "a-secret", fixed: true } });
  assert.deepEqual(await fixed.token("b.token"), { reason: "other-app" });
  assert.equal(fixed.view().app, null);
  const saved = draftOf({ secret: { value: "old-secret", fixed: false } });
  assert.equal(await saved.token("a.token"), null);
  assert.equal(saved.view().settled.secret, false);
  assert.equal(saved.view().secret, false);
});

test("저장한 앱이 있으면 그 앱의 토큰만 받는다", async () => {
  const draft = draftOf({ appId: "a" });
  assert.deepEqual(await draft.token("b.token"), { reason: "other-app" });
  assert.equal(await draft.token("a.token"), null);
});

test("환경 변수로 정한 포트가 넣은 포트를 이긴다", async () => {
  const draft = draftOf({ port: 40000 });
  await draft.address("", 33333);
  assert.equal(draft.view().address?.port, 40000);
});

test("화면에 보내는 상태에 토큰과 시크릿이 없다", async () => {
  const draft = draftOf();
  await draft.token("a.token");
  await draft.address("", 33333);
  await draft.secret("a-secret");
  await draft.start(null);
  const sent = JSON.stringify(draft.view());
  assert.ok(!sent.includes("a.token") && !sent.includes("a-secret"), sent);
});

test("켜는 과정은 저장한 뒤에만 바뀌고, 끝난 상태를 받아 가면 seen이 이행된다", async () => {
  const draft = draftOf();
  draft.report.phase("tools");
  assert.equal(draft.view().progress, null);
  await draft.token("a.token");
  await draft.address("", 33333);
  await draft.secret("a-secret");
  await draft.start(null);
  draft.report.phase("dashboard");
  assert.deepEqual(draft.view().progress, { phase: "dashboard", done: false, failed: null });
  draft.report.failed("첫 까닭");
  draft.report.failed("뒤의 까닭");
  draft.report.phase("discord");
  draft.report.done();
  assert.deepEqual(draft.view().progress, { phase: "dashboard", done: false, failed: "첫 까닭" });
  await draft.seen;
});
