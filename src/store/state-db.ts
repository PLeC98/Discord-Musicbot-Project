// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 실행 상태 DB(state.db). 봇을 다시 시작했을 때 이어 가려고 남기는 것: 저장된 대기열(재생 세션), 음성 채널 상태, 재생 패널 위치, 24/7 상주 채널, 리캡 공지를 맡은 기간.
// 캐시 초기화와 무관하다. 구조 버전이 맞지 않으면 열지 않고 멈춘다(삭제하고 다시 시작하라고 안내한다).

import { DbFile } from "./sqlite.ts";
import type { Db } from "./sqlite.ts";
import { L } from "../infra/log/text.ts";

const stateDb = new DbFile({
  label: L.core.stateDbLabel(),
  fileName: "state.db",
  version: 5,
  synchronous: "NORMAL",
  // 잠금을 기다리지 않는다. 기다리면 그동안 재생이 멎고, 재시작용 사본이라 실패해도 다음 쓰기가 메운다
  busyTimeoutMs: 0,
  onMismatch: { lost: L.core.stateDbLost() },
  createTables,
});

function createTables(db: Db) {
  db.exec(`
    -- 플레이어 세션(재시작 복원용). 행 구조와 쓰기는 player-sessions
    CREATE TABLE IF NOT EXISTS player_sessions (
      guild_id               TEXT    PRIMARY KEY,
      voice_channel_id       TEXT,
      text_channel_id        TEXT,
      volume                 INTEGER NOT NULL DEFAULT 100,
      loop_mode              TEXT    NOT NULL DEFAULT 'off' CHECK (loop_mode IN ('off', 'track', 'queue')),
      autoplay               TEXT,
      user_paused            INTEGER NOT NULL DEFAULT 0,
      position_ms            INTEGER NOT NULL DEFAULT 0,
      -- 기동 복원, 24/7 자리 지킴이처럼 명령 없이 붙는 길도 이어 틀어도 되는가. /leave, 혼자 남아 나감은 0이다(/join으로만 이어 듣는다)
      auto_resume            INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS session_tracks (
      guild_id         TEXT    NOT NULL REFERENCES player_sessions(guild_id) ON DELETE CASCADE,
      slot             TEXT    NOT NULL CHECK (slot IN ('current', 'queue', 'history')),
      seq              INTEGER NOT NULL,
      track_id         TEXT,
      page_url         TEXT,
      request_key      TEXT,
      audio_url        TEXT,
      title            TEXT,
      artist           TEXT,
      album            TEXT,
      uploader         TEXT,
      duration_sec     REAL,
      thumbnail        TEXT,
      platform         TEXT,
      is_live          INTEGER NOT NULL DEFAULT 0,
      requester_id     TEXT,
      -- 대기열 항목 번호(player/track-state의 entry). 곡을 가리키는 라벨이라 옮겨도 그대로다(seq는 슬롯 안의 순서라 옮기면 바뀐다).
      -- 봇을 다시 시작해도 같은 곡이 같은 번호를 지니게 저장한다. 비었으면 복원할 때 새로 받는다
      entry            INTEGER,
      -- 음원 주소를 어떻게 알았나(rules/audio-found-by). 링크 데이터를 쓰는 법과 음원이 죽었을 때 다시 찾을지를 판별한다
      audio_found_by   TEXT,
      PRIMARY KEY (guild_id, slot, seq)
    );

    -- 청취 기록이 세션과 함께 남기는 것. 세션 행과 곡 행에 열을 더하면 구조 버전이 바뀌어(기동이 멈추고 세션을 잃는다) 표를 따로 둔다
    -- 지금 곡의 청취 기록 재생 id. 다음 기동, /join으로 이어 틀 때 같은 재생을 다시 연다
    CREATE TABLE IF NOT EXISTS session_listening (
      guild_id  TEXT PRIMARY KEY REFERENCES player_sessions(guild_id) ON DELETE CASCADE,
      play_id   TEXT NOT NULL
    );

    -- 곡마다 넣은 경로와 자동재생 표시. 곡 행의 항목 번호(entry)로 찾는다(순서는 옮길 때마다 바뀐다). 항목 번호가 없는 곡은 남기지 않는다
    CREATE TABLE IF NOT EXISTS session_track_marks (
      guild_id        TEXT    NOT NULL REFERENCES player_sessions(guild_id) ON DELETE CASCADE,
      entry           INTEGER NOT NULL,
      added_via       TEXT,
      autoplay        INTEGER NOT NULL DEFAULT 0,
      autoplay_genre  TEXT,
      picked_from     TEXT,
      PRIMARY KEY (guild_id, entry)
    );

    -- 곡마다의 요청 메타데이터(player/track의 requestMeta, JSON). 찾는 법과 남기는 곡은 session_track_marks와 같다
    CREATE TABLE IF NOT EXISTS session_track_facts (
      guild_id  TEXT    NOT NULL REFERENCES player_sessions(guild_id) ON DELETE CASCADE,
      entry     INTEGER NOT NULL,
      facts     TEXT    NOT NULL,
      PRIMARY KEY (guild_id, entry)
    );

    -- 봇이 음성 채널 상태에 마지막으로 쓴 값. 재시작 뒤에도 올라와 있는 상태가 우리 것인지 알아본다
    CREATE TABLE IF NOT EXISTS voice_status (
      channel_id  TEXT PRIMARY KEY,
      status      TEXT NOT NULL
    );

    -- 24/7: 서버마다 봇이 머무는 음성 채널(자리). 대기열 세션과 수명이 달라 따로 둔다(store/stay-seats)
    CREATE TABLE IF NOT EXISTS stay_seats (
      guild_id    TEXT    PRIMARY KEY,
      channel_id  TEXT    NOT NULL,
      set_at      INTEGER NOT NULL
    );

    -- 서버당 하나뿐인 현재 재생 패널의 위치. 옛 패널을 치우는 기준(ui/panel-location)
    CREATE TABLE IF NOT EXISTS now_playing_panel (
      guild_id    TEXT PRIMARY KEY,
      channel_id  TEXT,
      message_id  TEXT NOT NULL
    );

    -- 리캡 공지를 맡은 서버와 기간(store/recap-notices, period는 기간 키). 한 기간에 한 번만 올리려고 보내기 전에 먼저 적는다
    CREATE TABLE IF NOT EXISTS recap_notice_periods (
      guild_id  TEXT NOT NULL,
      period    TEXT NOT NULL,
      PRIMARY KEY (guild_id, period)
    );
  `);
}

/** 봇이 서버에서 나갔다. 그 서버의 실행 상태를 모두 삭제한다. channelIds: 그 서버의 채널(음성 채널 상태는 채널로 적는다) */
function forgetGuild(guildId: string, channelIds: Iterable<string>) {
  const db = stateDb.get();
  const dropStatus = db.prepare("DELETE FROM voice_status WHERE channel_id = ?");
  db.transaction(() => {
    db.prepare("DELETE FROM player_sessions WHERE guild_id = ?").run(guildId);
    db.prepare("DELETE FROM now_playing_panel WHERE guild_id = ?").run(guildId);
    db.prepare("DELETE FROM recap_notice_periods WHERE guild_id = ?").run(guildId);
    for (const channelId of channelIds) dropStatus.run(channelId);
  })();
}

export { stateDb, createTables, forgetGuild };
