// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 개인 데이터 받기에 넣을 개인 청취 기록: 읽기와 CSV, data.json의 personalPlays 문자열. 조회 워커가 자기 읽기 전용 연결로 호출한다
// (수만 줄을 읽고 문자열로 만드는 일을 음성 프레임 타이머가 도는 메인 스레드에서 하지 않는다)

import type Database from "better-sqlite3";

/** 개인 기록 한 행. 시각은 밀리초, 곡 정보는 재생 항목 표에서(없으면 null) */
type ExportPlay = {
  playId: string;
  guildId: string;
  startedAt: number;
  endedAt: number | null;
  playedMs: number;
  heardMs: number;
  togetherMs: number;
  endReason: string | null;
  addedVia: string | null;
  itemKey: string;
  requestKey: string | null;
  title: string | null;
  uploader: string | null;
  platform: string | null;
};
/** 워커 응답. count: 행 수, json: data.json의 personalPlays 배열 문자열, csv: personal-plays.csv 전체 */
type ExportPlaysReply = { count: number; json: string; csv: string };

const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

// 해당 사용자의 개인 기록 전부(설정과 상관없이 남아 있는 것, 오래된 것부터)
function playsOf(conn: Database.Database, userId: string): ExportPlay[] {
  const rows = conn
    .prepare(
      `SELECT p.play_id, p.guild_id, p.started_at, p.ended_at, p.played_ms, p.heard_ms, p.together_ms, p.end_reason, p.added_via, p.item_key, p.request_key,
              i.title, i.uploader, i.platform
       FROM personal_plays p LEFT JOIN items i ON i.key = p.item_key
       WHERE p.user_id = ? ORDER BY p.started_at, p.play_id`,
    )
    .all(userId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    playId: String(r.play_id),
    guildId: String(r.guild_id),
    startedAt: Number(r.started_at),
    endedAt: r.ended_at === null ? null : Number(r.ended_at),
    playedMs: Number(r.played_ms),
    heardMs: Number(r.heard_ms),
    togetherMs: Number(r.together_ms),
    endReason: str(r.end_reason),
    addedVia: str(r.added_via),
    itemKey: String(r.item_key),
    requestKey: str(r.request_key),
    title: str(r.title),
    uploader: str(r.uploader),
    platform: str(r.platform),
  }));
}

// CSV 셀 하나. 쉼표, 따옴표, 줄바꿈이 있으면 따옴표로 감싼다(RFC 4180)
const cell = (value: unknown) => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const CSV_COLUMNS: ReadonlyArray<keyof ExportPlay> = ["playId", "guildId", "startedAt", "endedAt", "playedMs", "heardMs", "togetherMs", "endReason", "addedVia", "itemKey", "requestKey", "title", "uploader", "platform"];

function csvOf(plays: ExportPlay[]): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const play of plays) lines.push(CSV_COLUMNS.map((key) => cell(key === "startedAt" || key === "endedAt" ? iso(play[key] as number | null) : play[key])).join(","));
  // 스프레드시트 프로그램이 UTF-8로 열 수 있게 BOM을 붙인다
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** 해당 사용자의 개인 기록을 묶음에 넣을 문자열로 만든다. json은 시각을 ISO로 바꾸고 data.json의 한 단계 안쪽으로 들여쓴 배열이다 */
function exportPlaysText(conn: Database.Database, userId: string): ExportPlaysReply {
  const plays = playsOf(conn, userId);
  const json = JSON.stringify(
    plays.map((play) => ({ ...play, startedAt: iso(play.startedAt), endedAt: iso(play.endedAt) })),
    null,
    2,
  ).replace(/\n/g, "\n  ");
  return { count: plays.length, json, csv: csvOf(plays) };
}

export { exportPlaysText };
export type { ExportPlay, ExportPlaysReply };
