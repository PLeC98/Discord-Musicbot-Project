// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/usecases/account-erase.ts, src/store/snapshots.ts, src/store/users-db.ts, src/store/listening-restore.ts: 계정 삭제 뒤 대시보드에서 삭제 전 스냅샷의 복원을 예약하고
// 다시 시작했을 때(기동과 같은 차례로 교체한 뒤 다시 연다) 지운 사람은 돌아오지 않고, 다른 사람은 스냅샷 시점으로 돌아가며, 지운 사람이 다시 켜면 새 기록만 쌓인다

import fs from "node:fs";
import path from "node:path";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { openTempStore } from "../helpers/temp-store.ts";
import * as stores from "../../src/store/stores.ts";
import * as snapshots from "../../src/store/snapshots.ts";
import * as userSettings from "../../src/store/user-settings.ts";
import * as accountErasures from "../../src/store/account-erasures.ts";
import { listeningDb } from "../../src/store/listening-db.ts";
import { _useKey } from "../../src/store/secrets.ts";
import * as audit from "../../src/infra/log/audit.ts";
import { applyStagedUsers } from "../../src/store/users-db.ts";
import { applyStagedListening } from "../../src/store/listening-restore.ts";
import { setPersonalListening } from "../../src/usecases/listening-settings.ts";
import { eraseAccount, finishCopied } from "../../src/usecases/account-erase.ts";

const store = openTempStore("account-erase-restore-");
_useKey(Buffer.alloc(32, 5).toString("base64"));
audit.startAudit({ dir: path.join(store.dir, "audit"), days: 365 });
after(() => {
  audit.stopAudit();
  _useKey();
  store.close();
});

const HOUR = 3_600_000;
const GONE = "u-gone";
const STAY = "u-stay";
const live = () => listeningDb.get();
const putPersonal = (userId: string, id: string, at: number) =>
  live()
    .prepare("INSERT INTO personal_plays (user_id, play_id, guild_id, item_key, kind, started_at, ended_at, recorded_from) VALUES (?, ?, 'g1', ?, 'track', ?, ?, ?)")
    .run(userId, id, `yt:${id}`, at, at + 1000, at);
const playsOf = (userId: string) => live().prepare("SELECT play_id FROM personal_plays WHERE user_id = ? ORDER BY play_id").pluck().all(userId) as string[];

// 기동의 차례(app/main 의 applyStagedRestores 뒤 openSettings): 연결을 닫고 예약한 사본으로 바꾼 뒤 다시 연다
function restart() {
  stores.close();
  userSettings.forgetCache();
  assert.equal(snapshots.applyStaged(store.dir), null, "설정 DB 는 예약하지 않았다");
  const users = applyStagedUsers(store.dir);
  const listening = applyStagedListening(store.dir);
  stores.open(store.dir);
  return { users, listening };
}

test("삭제 전 스냅샷을 대시보드에서 복원해도 지운 사람은 돌아오지 않고, 다시 켜면 새 기록만 쌓인다", async () => {
  const base = Date.now() - 48 * HOUR;
  for (const id of [GONE, STAY]) {
    userSettings.setListening(id, { on: true, deletedAt: null });
    userSettings.setLanguage(id, "ko");
  }
  putPersonal(GONE, "g-old", base);
  putPersonal(STAY, "s-old", base);
  live().prepare("INSERT INTO saved_recaps (scope, owner, year, recap, version, created_at) VALUES ('user', ?, 2025, '{}', 1, ?)").run(GONE, base);
  await snapshots.take("daily", new Date(base + HOUR));
  const key = snapshots.sets()[0].key;

  // 계정 삭제, 사본에서도 지우고 마무리한다(기동 중인 봇이 하는 것)
  const erased = await eraseAccount(GONE, "dashboard", { players: () => [], endSessions: () => () => 0 });
  assert.ok(erased.ok);
  await snapshots.eraseNow();
  finishCopied([GONE]);
  // 스냅샷 뒤에 남은 사람이 더 들었다(복원하면 스냅샷 시점으로 돌아간다)
  putPersonal(STAY, "s-new", Date.now() - HOUR);

  // 운영자가 대시보드에서 사용자 데이터와 청취 기록 복원을 예약하고 다시 시작한다
  await snapshots.stage(key, ["users", "listening"]);
  const { users, listening } = restart();
  assert.ok(users && listening, "두 DB 를 예약한 사본으로 바꿨다");

  assert.equal(userSettings.languageOf(GONE), null, "지운 사람의 설정은 돌아오지 않는다");
  assert.deepEqual(playsOf(GONE), [], "지운 사람의 개인 기록도");
  assert.equal(live().prepare("SELECT COUNT(*) FROM saved_recaps WHERE owner = ?").pluck().get(GONE), 0, "지운 사람의 리캡도");
  assert.equal(userSettings.languageOf(STAY), "ko");
  assert.equal(userSettings.listeningOf(STAY)?.on, true, "남은 사람의 동의(켜짐)는 그대로");
  assert.deepEqual(playsOf(STAY), ["s-old"], "남은 사람은 스냅샷 시점의 기록으로");
  assert.equal(accountErasures.read(store.dir).tombstones.length, 1, "묘비는 복원 뒤에도 남는다");
  assert.ok(fs.existsSync(path.join(store.dir, accountErasures.ERASURES_FILE)));

  // 지운 사람이 다시 켠다: 만 14세 확인을 다시 거치고, 삭제 시각이 기준선이라 삭제 전에 시작한 늦은 행은 남지 않는다
  assert.deepEqual(setPersonalListening(GONE, "on", Date.now()), { ok: false, code: "age-confirm-required" });
  assert.ok(setPersonalListening(GONE, "on", Date.now(), { agreed: true }).ok);
  assert.equal(userSettings.listeningOf(GONE)?.deletedAt, erased.ok ? erased.at : null);
});
