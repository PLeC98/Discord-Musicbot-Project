// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/infra/net-defaults.ts: 불러오면 한 주소의 연결을 기다리는 시간이 Node 기본값(250ms)보다 길어진다
import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { CONNECT_ATTEMPT_MS } from "../../src/infra/net-defaults.ts";

test("연결 대기 시간을 기본값보다 늘린다", () => {
  assert.ok(CONNECT_ATTEMPT_MS > 250);
  assert.equal(net.getDefaultAutoSelectFamilyAttemptTimeout(), CONNECT_ATTEMPT_MS);
});
