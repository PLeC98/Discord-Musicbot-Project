// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 설정 DB(settings.db). 사람이 정한 값과 운영자가 한 일의 기록(대시보드에서 올린 앱 이모지)만 담는다. 삭제하지 않는다.
// 표는 "키 → JSON 문서" 형식이라 구조를 거의 바꾸지 않고, 문서 모양은 코드가 읽을 때 맞춘다(옮기기 코드를 두지 않는다). 설정 문서는 저장 번호를 함께 둔다(두 탭이 서로 덮지 않게).
// 구조 버전이 맞지 않으면 열지 않고 멈춘다. 기본값으로 조용히 켜지면 정한 값을 잃은 줄 모른다.

import { DbFile } from "./sqlite.ts";
import type { Db } from "./sqlite.ts";
import { L } from "../infra/log/text.ts";

const VERSION = 1;

const settingsDb = new DbFile({
  label: L.core.settingsDbLabel(),
  fileName: "settings.db",
  version: VERSION,
  synchronous: "FULL",
  onMismatch: {
    hint: (found, file) => L.core.settingsDbSchemaMismatch({ dbVersion: found, botVersion: VERSION, file }),
  },
  createTables,
});

function createTables(db: Db) {
  db.exec(`
    -- 서버별 설정. 서버마다 문서 하나(store/guild-settings가 모양을 맞춘다).
    -- 저장 번호가 없다: 필드 하나씩 한 트랜잭션으로 고쳐 쓰므로 다른 필드를 덮지 않고, 같은 필드는 나중 저장이 맞다
    CREATE TABLE IF NOT EXISTS guild_settings (
      guild_id    TEXT    PRIMARY KEY,
      data_json   TEXT    NOT NULL
    );

    -- 설정 문서. 이름 → JSON + 저장 번호(옛 번호에서 저장하면 거절해 두 탭이 서로 덮지 않게). store/settings-docs
    CREATE TABLE IF NOT EXISTS documents (
      name        TEXT    PRIMARY KEY,
      data_json   TEXT    NOT NULL,
      revision    INTEGER NOT NULL
    );

    -- 비밀값. 값마다 SECRETS_KEY로 암호화한다(store/secrets). 평문은 끝 네 글자(last4)뿐이다.
    -- key_id: 어느 키로 잠갔나(키의 지문). provider, endpoint: 키를 묶은 곳. 인증 데이터에도 들어가 열만 바꾸면 풀리지 않는다
    CREATE TABLE IF NOT EXISTS secrets (
      name        TEXT    PRIMARY KEY,
      format      INTEGER NOT NULL,
      key_id      TEXT    NOT NULL,
      provider    TEXT    NOT NULL,
      endpoint    TEXT    NOT NULL,
      iv          BLOB    NOT NULL,
      tag         BLOB    NOT NULL,
      ciphertext  BLOB    NOT NULL,
      last4       TEXT    NOT NULL,
      updated_at  INTEGER NOT NULL
    );

    -- 대시보드에서 올린 앱 이모지 id(store/app-emoji-records). 앱 이모지는 봇의 디스코드 앱(.env)에 딸려 설정과 함께 백업한다.
    -- 동기화는 이 id를 운영자가 올린 것처럼 다룬다(새 아이콘 이름과 겹쳐도 바꾸지 않는다). 봇 설정 초기화(documents)와 따로다
    CREATE TABLE IF NOT EXISTS app_emojis (
      id          TEXT    PRIMARY KEY,
      added_at    INTEGER NOT NULL
    );

    -- 대시보드 입력란이 앱 이모지를 그리는 문자(보조 사용자 정의 영역, U+F0000 ~). 키는 아이콘이면 icon:이름, 그 밖은 id:id.
    -- 한 번 준 문자는 다시 쓰지 않는다(열린 탭의 입력란이 옛 문자를 들고 있어도 다른 이모지가 되지 않게). store/app-emoji-records
    CREATE TABLE IF NOT EXISTS app_emoji_chars (
      key         TEXT    PRIMARY KEY,
      codepoint   INTEGER NOT NULL UNIQUE
    );
  `);
}

export { settingsDb, createTables, VERSION };
