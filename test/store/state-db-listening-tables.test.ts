// src/store/state-db.ts: 청취 기록의 표 두 개(session_listening, session_track_marks)가 없는 기존 state.db(구조 버전 4)도 그대로 열려 표가 더해진다

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import * as stores from "../../src/store/stores.ts";
import { createTables } from "../../src/store/state-db.ts";
import { sessions } from "../../src/store/player-sessions.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "state-db-upgrade-"));
after(() => {
  stores.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

test("표 두 개가 없는 구조 버전 4 파일을 열면 표를 더하고 세션을 쓰고 읽는다", () => {
  const old = new Database(path.join(dir, "state.db"));
  createTables(old);
  old.exec("DROP TABLE session_listening; DROP TABLE session_track_marks;");
  old.pragma("user_version = 4");
  old.prepare("INSERT INTO player_sessions (guild_id) VALUES ('g1')").run();
  old.close();

  stores.open(dir);
  const store = sessions();
  assert.ok(store.load("g1"), "기존 세션이 남아 있다");
  store.saveSession("g1", { playId: "p1" });
  const track = Object.defineProperty({ title: "곡", platform: "youtube", pageUrl: "https://y/1", requestKey: "https://y/1", addedVia: "link" }, "entry", { value: 7, enumerable: false });
  store.setCurrent("g1", track);
  const loaded = store.load("g1");
  assert.equal(loaded?.session.playId, "p1");
  assert.equal(loaded?.current?.addedVia, "link");
});
