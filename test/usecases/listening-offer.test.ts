// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/listening-offer.ts: 청취 기록을 켜라는 안내는 켠 적이 있거나 거절한 사람에게 띄우지 않고, 답하지 않은 사람에게는 90일 뒤에 다시 띄운다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";
import * as userSettings from "../../src/store/user-settings.ts";
import { usersDb } from "../../src/store/users-db.ts";
import { OFFER_QUIET_MS } from "../../src/rules/listening.ts";
import { offerDue, offerShown, declineOffer, expireOffers } from "../../src/usecases/listening-offer.ts";
import { setPersonalListening } from "../../src/usecases/listening-settings.ts";

const store = openTempStore("listening-offer-");
after(() => store.close());

const T = Date.UTC(2026, 11, 1);

test("안내한 적 없으면 띄우고, 보고 답하지 않으면 90일 동안 띄우지 않으며, 지나면 기록을 지운다", () => {
  assert.equal(offerDue("quiet", T), true);
  offerShown("quiet", T);
  assert.equal(offerDue("quiet", T + OFFER_QUIET_MS - 1), false);
  offerShown("quiet", T + 1000);
  assert.deepEqual(userSettings.offerOf("quiet"), { at: T, declined: false }, "띄울 사람이 아니면 다시 적지 않는다");
  expireOffers(T + OFFER_QUIET_MS);
  assert.notEqual(userSettings.offerOf("quiet"), null);
  assert.equal(offerDue("quiet", T + OFFER_QUIET_MS), true);
  expireOffers(T + OFFER_QUIET_MS + 1);
  assert.equal(userSettings.hasSettings("quiet"), false, "다른 설정이 없으면 행도 남지 않는다");
});

test("거절은 기간이 지나도 남고, 띄웠다는 기록이 덮어쓰지 않는다", () => {
  offerShown("no", T);
  assert.deepEqual(declineOffer("no", T + 5), { ok: true });
  assert.deepEqual(declineOffer("no", T + 9), { ok: true });
  offerShown("no", T + 2 * OFFER_QUIET_MS);
  expireOffers(T + 2 * OFFER_QUIET_MS);
  assert.deepEqual(userSettings.offerOf("no"), { at: T + 5, declined: true });
  assert.equal(offerDue("no", T + 2 * OFFER_QUIET_MS), false);
});

test("거절한 사람도 직접 켤 수 있고, 켜면 안내 기록이 지워지며, 사용 중지하거나 기록을 삭제해도 다시 띄우지 않는다", () => {
  declineOffer("on", T);
  assert.deepEqual(setPersonalListening("on", "on", T), { ok: false, code: "age-confirm-required" });
  assert.equal(userSettings.offerOf("on")?.declined, true, "켜지지 않았으면 거절도 그대로");
  assert.equal(setPersonalListening("on", "on", T, { agreed: true }).ok, true);
  assert.equal(userSettings.offerOf("on"), null);
  assert.equal(userSettings.agreedAtOf("on"), T);
  for (const action of ["pause", "delete"] as const) {
    setPersonalListening("on", action, T + 1);
    offerShown("on", T + 2 * OFFER_QUIET_MS);
    declineOffer("on", T + 2 * OFFER_QUIET_MS);
    assert.equal(offerDue("on", T + 2 * OFFER_QUIET_MS), false, action);
    assert.equal(userSettings.offerOf("on"), null, action);
  }
});

test("저장하지 못하면 거절은 실패로 답하고, 띄웠다는 기록은 예외를 내지 않는다", () => {
  usersDb.get().exec("CREATE TRIGGER no_write BEFORE INSERT ON user_settings BEGIN SELECT RAISE(ABORT, 'no'); END");
  try {
    assert.deepEqual(declineOffer("broken", T), { ok: false, code: "settings-save-failed" });
    offerShown("broken", T);
  } finally {
    usersDb.get().exec("DROP TRIGGER no_write");
  }
  assert.equal(offerDue("broken", T), true);
});
