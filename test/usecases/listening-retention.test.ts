// src/usecases/listening-retention.ts: 기록 보관 기간은 고를 수 있는 값(13, 25개월, 무기한)만 저장하고, 서버 기록은 서버 관리자만 바꾼다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";

const store = openTempStore("listening-retention-");
after(() => store.close());
const { setGuildRetention, setMyRetention, guildRetention } = await import("../../src/usecases/listening-retention.ts");
const userSettings = await import("../../src/store/user-settings.ts");

const member = (manager: boolean) => ({ permissions: { has: () => manager }, user: { tag: "u" } });
const guild = { id: "g1", name: "서버" };

test("서버 기록의 보관 기간: 서버 관리자만, 고를 수 있는 값만. 다시 같은 값이면 already", () => {
  assert.deepEqual(setGuildRetention({ guild, member: member(false) as never }, 13), { ok: false, code: "must-server-manager" });
  assert.deepEqual(setGuildRetention({ guild, member: member(true) as never }, 12), { ok: false, code: "bad-request" });
  assert.deepEqual(setGuildRetention({ guild, member: member(true) as never }, 25), { ok: true, months: 25, already: false });
  assert.deepEqual(setGuildRetention({ guild, member: member(true) as never }, 25), { ok: true, months: 25, already: true });
  assert.equal(guildRetention("g1"), 25);
  assert.deepEqual(setGuildRetention({ guild, member: member(true) as never }, null), { ok: true, months: null, already: false });
  assert.equal(guildRetention("g1"), null);
});

test("내 기록의 보관 기간: 고를 수 있는 값만 저장하고 무기한이면 필드를 지운다", () => {
  assert.deepEqual(setMyRetention("u1", 7), { ok: false, code: "bad-request" });
  assert.deepEqual(setMyRetention("u1", 13), { ok: true, months: 13, already: false });
  assert.equal(userSettings.retentionOf("u1"), 13);
  assert.deepEqual(setMyRetention("u1", null), { ok: true, months: null, already: false });
  assert.equal(userSettings.retentionOf("u1"), null);
});
