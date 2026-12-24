// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/after-response.ts: 응답을 보낸 뒤 할 일(다시 시작)은 한 번 실행되고, 받는 쪽이 먼저 끊었어도 빠지지 않는다

import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { afterResponse } from "../../src/dashboard/after-response.ts";
import { baseUrl, listenForFetch } from "../helpers/listen.ts";

test("응답을 다 보낸 뒤 한 번, 기다리는 사이 끊겼으면 바로 한 번 실행한다", async (t) => {
  const app = express();
  let runs = 0;
  let sentFirst: boolean | null = null;
  let gone: () => void = () => undefined;
  const closed = new Promise<void>((done) => (gone = done));
  const ran = Promise.withResolvers<void>();
  app.get("/ok", (_req, res) => {
    afterResponse(res, () => {
      runs++;
      sentFirst = res.writableFinished;
    });
    res.json({});
  });
  app.get("/cut", async (_req, res) => {
    res.once("close", gone);
    await closed;
    afterResponse(res, () => (runs++, ran.resolve()));
    res.json({});
  });
  const server = await listenForFetch(app);
  t.after(() => server.close());

  await (await fetch(`${baseUrl(server)}/ok`)).json();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([runs, sentFirst], [1, true]);

  const abort = new AbortController();
  const cut = fetch(`${baseUrl(server)}/cut`, { signal: abort.signal }).catch(() => null);
  setTimeout(() => abort.abort(), 50);
  await cut;
  await ran.promise;
  assert.equal(runs, 2);
});
