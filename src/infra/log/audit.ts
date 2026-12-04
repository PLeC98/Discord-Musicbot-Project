// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 감사 기록: 운영자가 운영자 전용 기능에 들어온 것, 남의 데이터를 본 것과 바꾼 것. 진단 로그(sink, file.ts)와 따로 둔다.
// 보관 기간이 다르고(1년 이상, 크기로 지우지 않는다) 계정 삭제 요청에도 지우지 않는 기록이라서다(안전성 확보조치 기준 8조).
// 날짜별 NDJSON(audit-YYYY-MM-DD.ndjson, 로컬 날짜)에 덧붙이기로만 쓰고 파일은 소유자만 읽는다. 쓰기는 동기다(남기지 못한 채 꺼지지 않게).
// 계정 삭제의 파기 기록(erasures-YYYY-MM.ndjson)도 같은 폴더에 두고 따로 보관한다. 시작하지 않았으면(시험) 쓰지 않는다

import fs from "node:fs";
import path from "node:path";
import { ownerOnly } from "../owner-only.ts";
import { codeOf, messageOf } from "../error-text.ts";
import { repeatingFailure } from "../repeating-failure.ts";
import logger from "./logger.ts";
import { L } from "./text.ts";
const log = logger.child({ category: "core" });

/** 감사 줄 하나. actor: 운영자, ip: 들어온 주소(디스코드면 null), via: 입구, action: 한 일(대시보드는 메서드와 경로), subjects: 다룬 대상, result: 결과 */
type AuditEntry = { actor: { id: string; name: string | null }; ip: string | null; via: "dashboard" | "discord"; action: string; subjects?: string[]; result: string };

/** 감사 기록의 가장 짧은 보관 일수. 운영자 접속기록은 1년 이상 남긴다 */
const AUDIT_MIN_DAYS = 365;
/** 파기 기록의 보관 개월 수(개인을 식별할 수 없는 기록. CCPA 대상 사업자의 요청 기록 24개월) */
const ERASURE_MONTHS = 24;
// 오래된 파일을 살피는 간격
const PRUNE_MS = 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

const AUDIT_FILE = /^audit-(\d{4})-(\d{2})-(\d{2})\.ndjson$/;
const ERASURE_FILE = /^erasures-(\d{4})-(\d{2})\.ndjson$/;

let state: { dir: string; days: number; now: () => number; timer: NodeJS.Timeout } | null = null;

// 보관 기간이 지난 기록을 지우지 못하면 보관 기간을 지키지 못하게 된다. 같은 원인은 처음 한 번만 남긴다
const pruneFailure = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.core.auditPrune());

// 같은 장애를 한 사건으로 묶도록 파일 이름이 든 메시지 대신 코드를 쓴다
const causeOf = (error: unknown) => String(codeOf(error) ?? messageOf(error));

const pad = (n: number, width = 2) => String(n).padStart(width, "0");
const localDay = (at: Date) => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;

/** 시간대 오프셋을 포함한 로컬 ISO 시각(2026-12-03T04:29:01.123+09:00) */
function isoWithOffset(ms: number): string {
  const at = new Date(ms);
  const offset = -at.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return `${localDay(at)}T${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}.${pad(at.getMilliseconds(), 3)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

function append(name: string, fields: Record<string, unknown>) {
  if (!state) return;
  fs.mkdirSync(state.dir, { recursive: true });
  const file = path.join(state.dir, name);
  const fresh = !fs.existsSync(file);
  fs.appendFileSync(file, `${JSON.stringify({ at: isoWithOffset(state.now()), ...fields })}\n`, { mode: 0o600 });
  if (fresh) ownerOnly(file);
}

/** 감사 줄 하나를 덧붙인다 */
function record(entry: AuditEntry) {
  if (!state) return;
  append(`audit-${localDay(new Date(state.now()))}.ndjson`, entry);
}

/**
 * 파기 기록 한 줄을 덧붙인다. fields 에 사용자 id 나 사용자를 식별할 수 있는 값을 넣지 않는다.
 * 적은 날(at)과 삭제 요청 시각(requestedAt 을 requestedOn 으로)은 날짜만 남긴다. 정확한 시각을 남기면 대상 id 가 든 감사 기록과 대조해 누구의 기록인지 특정할 수 있다
 */
function recordErasure({ requestedAt, ...fields }: { requestedAt: number } & Record<string, unknown>) {
  if (!state) return;
  const at = new Date(state.now());
  append(`erasures-${at.getFullYear()}-${pad(at.getMonth() + 1)}.ndjson`, { ...fields, at: localDay(at), requestedOn: localDay(new Date(requestedAt)) });
}

/** 보관 기간이 지난 파일을 지운다(감사는 일별 파일의 날짜, 파기 기록은 월별 파일의 월 기준). 지우지 못한 것은 남기고(로그에 한 번) 다음에 다시 시도한다 */
function prune() {
  if (!state) return;
  let names: string[];
  try {
    names = fs.readdirSync(state.dir);
  } catch (error) {
    // 아직 쓴 적이 없으면 폴더가 없다
    if (codeOf(error) !== "ENOENT") pruneFailure.fail(causeOf(error));
    return;
  }
  let failed: unknown = null;
  const now = new Date(state.now());
  const auditCutoff = state.now() - state.days * DAY_MS;
  const erasureCutoff = new Date(now.getFullYear(), now.getMonth() - ERASURE_MONTHS, 1).getTime();
  for (const name of names) {
    const day = AUDIT_FILE.exec(name);
    const month = ERASURE_FILE.exec(name);
    // 날짜 파일은 그날이 끝난 뒤부터 센다
    const until = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]) + 1).getTime() : month ? new Date(Number(month[1]), Number(month[2]), 1).getTime() : null;
    if (until === null || until > (day ? auditCutoff : erasureCutoff)) continue;
    try {
      fs.unlinkSync(path.join(state.dir, name));
    } catch (error) {
      // 다음 정리에서 다시 한다(쓰기와 상관없다)
      failed = error;
    }
  }
  if (failed) pruneFailure.fail(causeOf(failed));
  else pruneFailure.ok();
}

/** 감사 기록 파일 목록(새것부터). 이름과 크기 */
function files(): Array<{ name: string; bytes: number }> {
  if (!state) return [];
  try {
    return fs
      .readdirSync(state.dir)
      .filter((name) => AUDIT_FILE.test(name) || ERASURE_FILE.test(name))
      .sort()
      .reverse()
      .map((name) => ({ name, bytes: fs.statSync(path.join(state!.dir, name)).size }));
  } catch {
    return [];
  }
}

/** 이름이 감사 기록 파일이면 그 경로, 아니면 null(폴더 밖으로 벗어나는 이름은 거부한다) */
function fileOf(name: string): string | null {
  if (!state || !(AUDIT_FILE.test(name) || ERASURE_FILE.test(name))) return null;
  const file = path.join(state.dir, name);
  return fs.existsSync(file) ? file : null;
}

/** 감사 기록을 시작한다(조립이 한 번). dir: 폴더, days: 감사 보관 일수(365 아래면 365), now: 시계(시험이 넘긴다) */
function startAudit({ dir, days, now = Date.now }: { dir: string; days: number; now?: () => number }) {
  stopAudit();
  const timer = setInterval(prune, PRUNE_MS);
  timer.unref();
  state = { dir, days: Math.max(AUDIT_MIN_DAYS, days), now, timer };
  prune();
}

function stopAudit() {
  if (state) clearInterval(state.timer);
  state = null;
}

export { record, recordErasure, prune, files, fileOf, startAudit, stopAudit, isoWithOffset, AUDIT_MIN_DAYS, ERASURE_MONTHS };
export type { AuditEntry };
