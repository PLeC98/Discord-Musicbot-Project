// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 청취 기록 DB(listening.db). 다시 만들 수 없는 기록이라 구조 버전이 맞지 않으면 열지 않고 멈추고, 삭제가 아니라 옮기라고 안내한다.
// 열을 바꾸면 구조 버전을 올려야 하므로 뒤에 쓸 열까지 처음부터 두고, 늘어날 데이터는 JSON 열(extra, raw)에 둔다.

import { DbFile } from "./sqlite.ts";
import type { Db } from "./sqlite.ts";
import { L } from "../infra/log/text.ts";

const VERSION = 1;

const listeningDb = new DbFile({
  label: L.core.listeningDbLabel(),
  fileName: "listening.db",
  version: VERSION,
  synchronous: "NORMAL",
  // 쓰기는 봇 스레드가 하므로 잠금을 기다리면 재생이 멈춘다. 실패한 쓰기는 기록기가 다음 쓰기에 다시 쓴다
  busyTimeoutMs: 0,
  onMismatch: {
    hint: (found, file) => L.core.listeningDbSchemaMismatch({ dbVersion: found, botVersion: VERSION, file }),
  },
  // 기록을 끄면 행을 삭제하므로 파일도 줄어야 한다. 공간은 삭제 뒤 PRAGMA incremental_vacuum을 실행해야 돌아온다
  autoVacuum: "INCREMENTAL",
  createTables,
});

function createPersonalTables(db: Db) {
  db.exec(`
    -- 개인 기록: 청취 기록을 켠 사람이 재생 하나에서 들은 것. 서버 기록에 기대지 않게 재생의 값을 복사해 둔다(서버 기록이 지워져도 남는다).
    -- play_id: 기록기의 재생 id. 같은 재생 도중에 사용 중지나 삭제 뒤 다시 켜면 새 id로 따로 쌓는다(지운 것과 섞이지 않게).
    -- recorded_from: 이 사람의 기록이 이 재생을 쓰기 시작한 때(사람의 마지막 삭제 시각과 비교한다). played_ms: 재생 전체의 실제 재생 시간,
    -- heard_ms: 그중 이 사람의 청취 시간, together_ms: 다른 사람과 함께 들은 시간, mine: 이 사람이 넣은 곡.
    -- extra: JSON. 이 사람이 들은 위치 구간, 건너뛴 구간, 요청 메타데이터, 반복 모드, 자동재생 장르와 소스, /replay로 다시 들었는지
    CREATE TABLE IF NOT EXISTS personal_plays (
      user_id            TEXT    NOT NULL,
      play_id            TEXT    NOT NULL,
      guild_id           TEXT    NOT NULL,
      item_key           TEXT    NOT NULL,
      request_key        TEXT,
      kind               TEXT    NOT NULL,
      started_at         INTEGER NOT NULL,
      ended_at           INTEGER,
      recorded_from      INTEGER NOT NULL,
      played_ms          INTEGER NOT NULL DEFAULT 0,
      heard_ms           INTEGER NOT NULL DEFAULT 0,
      together_ms        INTEGER NOT NULL DEFAULT 0,
      audio_length_ms    INTEGER,
      display_length_ms  INTEGER,
      end_position_ms    INTEGER,
      end_reason         TEXT,
      added_via          TEXT,
      mine               INTEGER NOT NULL DEFAULT 0,
      extra              TEXT,
      PRIMARY KEY (user_id, play_id)
    );
    CREATE INDEX IF NOT EXISTS idx_personal_user_started ON personal_plays(user_id, started_at);
    -- 쓰이지 않는 재생 항목을 찾는 정리가 항목마다 확인할 때 쓴다(listening-guilds의 purgeStep)
    CREATE INDEX IF NOT EXISTS idx_personal_item ON personal_plays(item_key);

    -- 개인 기록의 UTC 한 시간(시간대별 통계, 보관 기간)
    CREATE TABLE IF NOT EXISTS personal_hours (
      user_id      TEXT    NOT NULL,
      play_id      TEXT    NOT NULL,
      hour         INTEGER NOT NULL,
      guild_id     TEXT    NOT NULL,
      heard_ms     INTEGER NOT NULL DEFAULT 0,
      together_ms  INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, play_id, hour),
      FOREIGN KEY (user_id, play_id) REFERENCES personal_plays(user_id, play_id) ON DELETE CASCADE
    );
  `);
}

function createTrackInfoTable(db: Db) {
  db.exec(`
    -- 곡 정보: 대상 하나(재생 항목, 또는 곡 구간의 제목 문자열)를 누구의 무엇으로 셀지. 원본(재생 항목의 음원 메타데이터, 요청 메타데이터)에서 계산해 두는 값이라
    -- 규칙 버전(rule_version)이 바뀌면 다시 계산한다. target: 재생 항목 키, 곡 구간의 제목은 seg:와 정규화한 제목.
    -- kind: song, cover, derivative, soundtrack, broadcast, not-music, unknown. artists, featured, genres, original: JSON 배열이나 객체.
    -- artist_uploader: 가수와 같다고 확인된 올린 사람(플랫폼:id). work, work_kind: 작품이나 밈 주제와 그 종류(work, meme).
    -- evidence: confirmed(근거가 있는 가수), candidate(제목에서 읽은 것뿐), none. evidence_source: 확인한 근거.
    -- song_key, work_key: 같은 곡을 합치는 정규화한 키(가수와 곡, 작품과 곡). lookup: 녹음을 정한 방식(isrc면 ISRC로 정해 AcoustID에 묻지 않는다. 외부 조회 결과는 lookups, track_lookups 표). judged_at: 판정한 때
    CREATE TABLE IF NOT EXISTS track_info (
      target           TEXT    PRIMARY KEY,
      kind             TEXT    NOT NULL,
      artists          TEXT,
      featured         TEXT,
      artist_uploader  TEXT,
      title            TEXT,
      version          TEXT,
      work             TEXT,
      work_kind        TEXT,
      original         TEXT,
      evidence         TEXT    NOT NULL,
      evidence_source  TEXT,
      album            TEXT,
      genres           TEXT,
      release_year     INTEGER,
      song_key         TEXT,
      work_key         TEXT,
      rule_version     INTEGER NOT NULL,
      lookup           TEXT,
      judged_at        INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_track_info_song ON track_info(song_key);

    -- 이름 짝: 같은 가수, 같은 곡의 다른 표기. 곡 정보 판정이 재생 항목(target)마다 남기고, 다시 판정하면 그 항목의 짝을 바꿔 쓴다.
    -- kind: artist(a, b가 가수 이름 키. b가 up:으로 시작하면 올린 사람 채널), song(가수 키와 곡 제목 키). a_name, b_name: 표시 이름.
    -- source: 짝을 만든 근거(title, card, channel, uploader). 통계나 이미 확인된 곡과의 대조에서는 이 짝으로 같은 이름을 묶는다.
    -- 사람이 이은 짝과 끊은 짝은 여기가 아니라 track_edits에 있다(판정이 이 표를 다시 쓴다)
    CREATE TABLE IF NOT EXISTS name_links (
      target  TEXT NOT NULL,
      kind    TEXT NOT NULL,
      a_key   TEXT NOT NULL,
      b_key   TEXT NOT NULL,
      a_name  TEXT,
      b_name  TEXT,
      source  TEXT NOT NULL,
      PRIMARY KEY (target, kind, a_key, b_key)
    );

    -- 곡 정보의 수정: 사람이 고친 것 하나씩. 되돌리면 undone_at, undone_by를 적고 행은 남긴다(수정 내역).
    -- op: set(항목의 칸을 고침, value는 고친 칸의 JSON), confirm(후보 확인, value는 그때 본 가수와 곡 제목), link(같은 이름으로 이음), cut(자동 짝을 끊음).
    -- target: set, confirm의 대상(곡 정보의 target). kind, a_key, b_key, a_name, b_name: link, cut의 짝(이름 짝 표와 같은 모양). by: 고친 사람
    CREATE TABLE IF NOT EXISTS track_edits (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      op         TEXT    NOT NULL,
      target     TEXT,
      kind       TEXT,
      a_key      TEXT,
      b_key      TEXT,
      a_name     TEXT,
      b_name     TEXT,
      value      TEXT,
      by         TEXT    NOT NULL,
      at         INTEGER NOT NULL,
      undone_at  INTEGER,
      undone_by  TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_track_edits_target ON track_edits(target);

    -- 곡 정보의 외부 조회 결과: 물은 것 하나(key)마다 한 행. 여러 재생 항목이 같은 조회를 함께 쓴다(같은 가수, 같은 곡).
    -- key: 무엇을 어떻게 물었는지(서비스와 묻는 글자, rules/track-lookup). status: found(value에 결과 JSON, rules/lookup-data의 모양), none(없다는 답).
    -- asked_at: 마지막으로 물은 때. misses: 이어서 없다는 답을 받은 횟수. retry_at: 다시 물을 때(null이면 다시 묻지 않는다).
    -- 묻지 못한 것(연결 실패, 바쁨)은 남기지 않는다. 어느 곡 정보도 쓰지 않게 된 행은 정리 작업이 지운다
    CREATE TABLE IF NOT EXISTS lookups (
      key       TEXT    PRIMARY KEY,
      status    TEXT    NOT NULL,
      value     TEXT,
      asked_at  INTEGER NOT NULL,
      misses    INTEGER NOT NULL DEFAULT 0,
      retry_at  INTEGER
    );

    -- 곡 정보가 쓰는 조회와 기다리는 조회(target: 곡 정보의 대상, key: lookups의 키). 판정이 그 항목을 다시 쓸 때 바꿔 쓴다(name_links처럼).
    -- 조회 결과가 오면 이 표로 다시 판정할 항목을 찾고, 기동하면 결과가 없거나 다시 물을 때가 된 키를 찾는다
    CREATE TABLE IF NOT EXISTS track_lookups (
      target  TEXT NOT NULL,
      key     TEXT NOT NULL,
      PRIMARY KEY (target, key)
    );
    CREATE INDEX IF NOT EXISTS idx_track_lookups_key ON track_lookups(key);
  `);
}

// 시각은 UTC 밀리초, 길이와 시간은 밀리초 정수다
function createTables(db: Db) {
  db.exec(`
    -- 재생 하나. 소리가 처음 난 때부터 곡이 끝났다고 확정될 때까지. 값은 그때까지의 누적이다(같은 쓰기를 두 번 해도 같다)
    -- recorded_from: 이 서버의 기록이 이 재생을 쓰기 시작한 때. 기록을 끈 시각과 비교한다(재생 도중에 다시 켜면 켠 때)
    -- audio_length_ms: 끝 판정이 쓰는 음원 길이. display_length_ms, display_length_source: 화면의 표시 길이와 그 출처
    -- heard_ms: played_ms 중 한 명 이상 듣고 있던 시간
    -- extra: JSON. 건너뛴 구간과 들은 위치 구간(영상 안의 시작, 끝 밀리초), 플랫폼마다 다른 값
    CREATE TABLE IF NOT EXISTS plays (
      id                     TEXT    PRIMARY KEY,
      guild_id               TEXT    NOT NULL,
      item_key               TEXT    NOT NULL,
      request_key            TEXT,
      kind                   TEXT    NOT NULL,
      started_at             INTEGER NOT NULL,
      ended_at               INTEGER,
      recorded_from          INTEGER NOT NULL,
      played_ms              INTEGER NOT NULL DEFAULT 0,
      heard_ms               INTEGER NOT NULL DEFAULT 0,
      audio_length_ms        INTEGER,
      display_length_ms      INTEGER,
      display_length_source  TEXT,
      end_position_ms        INTEGER,
      end_reason             TEXT,
      added_via              TEXT,
      autoplay_genre         TEXT,
      autoplay_source        TEXT,
      loop_mode              TEXT,
      replayed               INTEGER NOT NULL DEFAULT 0,
      listeners_start        INTEGER NOT NULL DEFAULT 0,
      listeners_end          INTEGER NOT NULL DEFAULT 0,
      listeners_30s          INTEGER NOT NULL DEFAULT 0,
      listeners_max          INTEGER NOT NULL DEFAULT 0,
      joins                  INTEGER NOT NULL DEFAULT 0,
      leaves                 INTEGER NOT NULL DEFAULT 0,
      undetermined           INTEGER NOT NULL DEFAULT 0,
      extra                  TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_plays_guild_started ON plays(guild_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_plays_item ON plays(item_key);
    CREATE INDEX IF NOT EXISTS idx_plays_open ON plays(ended_at) WHERE ended_at IS NULL;

    -- 재생 하나의 UTC 한 시간, 음성 채널 하나에서의 시간. 채널을 옮기면 같은 재생의 행이 채널마다 따로 생긴다
    -- channel_public: 행을 만들 때 그 채널이 @everyone에게 보였는지. listener_ms: 듣던 사람들의 시간 합, together_ms: 두 명 이상이 함께 들은 시간
    CREATE TABLE IF NOT EXISTS play_hours (
      play_id         TEXT    NOT NULL REFERENCES plays(id) ON DELETE CASCADE,
      hour            INTEGER NOT NULL,
      channel_id      TEXT    NOT NULL,
      guild_id        TEXT    NOT NULL,
      channel_public  INTEGER NOT NULL,
      played_ms       INTEGER NOT NULL DEFAULT 0,
      heard_ms        INTEGER NOT NULL DEFAULT 0,
      listener_ms     INTEGER NOT NULL DEFAULT 0,
      together_ms     INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (play_id, hour, channel_id)
    );
    CREATE INDEX IF NOT EXISTS idx_play_hours_guild_hour ON play_hours(guild_id, hour);

    -- 재생한 것 하나(유튜브 영상, 사운드클라우드 곡, 직접 링크, 방송). key는 음원 키다
    -- raw: JSON. 재생할 때만 받을 수 있는 음원 메타데이터. raw_source, raw_at: 그것을 어디서 언제 받았는지
    CREATE TABLE IF NOT EXISTS items (
      key            TEXT    PRIMARY KEY,
      platform       TEXT    NOT NULL,
      title          TEXT,
      uploader       TEXT,
      uploader_id    TEXT,
      thumbnail      TEXT,
      length_ms      INTEGER,
      kind           TEXT    NOT NULL,
      raw            TEXT,
      raw_source     TEXT,
      raw_at         INTEGER,
      first_seen     INTEGER NOT NULL,
      last_seen      INTEGER NOT NULL
    );

    -- 서버마다의 청취 기록 설정과 상태. 관리자가 설정을 바꾸거나 삭제 시각이 생길 때만 행을 만든다(행이 없으면 기본값: 켜짐)
    -- enabled: 1 켜짐, 0 꺼짐. deleted_at: 마지막으로 서버 기록을 삭제한 때. 이보다 앞서 기록을 시작한(recorded_from) 재생은 남지 않는다
    -- retention_months: 보관 기간(NULL이면 무기한), recap_excluded: 쓰지 않는다. left_at: 봇이 서버에서 나간 때(돌아오면 NULL)
    CREATE TABLE IF NOT EXISTS guild_state (
      guild_id          TEXT    PRIMARY KEY,
      enabled           INTEGER NOT NULL DEFAULT 1,
      enabled_at        INTEGER,
      deleted_at        INTEGER,
      timezone          TEXT,
      retention_months  INTEGER,
      recap_excluded    TEXT,
      left_at           INTEGER,
      updated_at        INTEGER NOT NULL
    );
  `);
  createPersonalTables(db);
  createTrackInfoTable(db);
  createSegmentTables(db);
  createRecapTable(db);
  createErasureTable(db);
}

function createRecapTable(db: Db) {
  db.exec(`
    -- 저장된 연간 리캡: 보관 기간 때문에 그 해의 원본을 처음 지우기 전에 계산해 둔 것. scope: guild(서버 리캡, 기록 당시 공개 채널만), user(내 리캡).
    -- recap: JSON(rules/listening-recap의 Recap), version: 그 형식의 버전, created_at: 만든 시각(이보다 뒤에 기록을 삭제했으면 정리 작업이 지운다)
    -- 서버 기록의 보관 기간 정리가 그 앞의 기록을 지운 경계(at부터의 기록은 온전하며, 작년 비교 판정에 쓴다). 경계는 늦어지기만 한다. 마지막 삭제가 경계보다 늦으면 이 경계를 쓰지 않는다
    CREATE TABLE IF NOT EXISTS guild_kept_since (
      guild_id  TEXT    PRIMARY KEY,
      at        INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS saved_recaps (
      scope       TEXT    NOT NULL,
      owner       TEXT    NOT NULL,
      year        INTEGER NOT NULL,
      recap       TEXT    NOT NULL,
      version     INTEGER NOT NULL,
      created_at  INTEGER NOT NULL,
      PRIMARY KEY (scope, owner, year)
    );
  `);
}

function createErasureTable(db: Db) {
  db.exec(`
    -- 스냅샷 삭제 장부: 삭제 시각 같은 표시가 남지 않는 삭제. 스냅샷 사본에도 적용한 뒤 지운다(store/snapshots).
    -- scope: guild(서버 기록), user(개인 기록), owner: 서버나 사용자 id(*는 모든 사람). play_id: 골라 지운 재생, before: 이보다 앞서 시작한 재생을 지웠다(보관 기간, 사용자 데이터 초기화)
    CREATE TABLE IF NOT EXISTS snapshot_erasures (
      id        INTEGER PRIMARY KEY,
      scope     TEXT    NOT NULL,
      owner     TEXT    NOT NULL,
      play_id   TEXT,
      before    INTEGER,
      at        INTEGER NOT NULL
    );
  `);
}

function createSegmentTables(db: Db) {
  db.exec(`
    -- 곡 구간의 제목: 인터넷 라디오가 보낸 제목과 믹스 영상의 챕터 제목. 곡 정보 판정의 대상이다(target은 track_info의 target과 같은 seg:로 시작하는 키).
    -- text: 처음 본 표기. source: radio, chapter(라디오에도 나온 제목은 radio). first_seen, last_seen: 처음, 마지막으로 쓴 때
    CREATE TABLE IF NOT EXISTS segment_titles (
      target      TEXT    PRIMARY KEY,
      text        TEXT    NOT NULL,
      source      TEXT    NOT NULL,
      first_seen  INTEGER NOT NULL,
      last_seen   INTEGER NOT NULL
    );

    -- 곡 구간의 제목이 나온 재생 항목(방송, 믹스). 재생 항목을 정리할 때 그 연결을 지우고, 연결이 남지 않은 제목은 곡 정보와 함께 지운다
    CREATE TABLE IF NOT EXISTS segment_items (
      target    TEXT NOT NULL,
      item_key  TEXT NOT NULL,
      PRIMARY KEY (target, item_key)
    );
    CREATE INDEX IF NOT EXISTS idx_segment_items_item ON segment_items(item_key);
  `);
}

export { listeningDb, createTables, VERSION as LISTENING_VERSION };
