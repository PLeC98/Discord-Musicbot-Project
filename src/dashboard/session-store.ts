// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import fs from "node:fs";
import path from "node:path";
import { Store, type SessionData } from "express-session";
import type Database from "better-sqlite3";
import type { Statement } from "better-sqlite3";
import type { Request } from "express";
import { DbFile } from "../store/sqlite.ts";
import { sessionDb } from "../store/session-db.ts";
import * as secrets from "../store/secrets.ts";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "dashboard" });
import { codeOf, describeError, messageOf } from "../rules/error-kind.ts";
import { repeatingFailure } from "../infra/repeating-failure.ts";
import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";
import { bug } from "../infra/bug.ts";

// express-session의 기본 MemoryStore 대체:
// 다시 시작할 때 세션 소실(로그인 풀림)과 메모리 누수 경고를 SQLite 영속화로 해소.
// 파일은 로그인 세션 DB(database/sessions.db, store/session-db). 다른 DB와 함께 열린다.
//
// 끝낸 세션은 다시 쓰지 않는다. express-session은 요청이 끝날 때 읽은 세션을 저장(upsert)하므로, 로그아웃 뒤에 끝나는 요청이 삭제한 행을 다시 넣는다.
// 그래서 끝낸 로그인 세션을 그 절대 기한까지 묘비로 기억하고, 만료한 행은 정리 전이어도 늘리지 않는다.
// 세션을 끊는 삭제는 디스크까지 쓴다(synchronous=FULL). 커밋한 삭제가 정전으로 사라져 끊은 세션이 되살아나지 않게 한다.
// 한 DB 파일에는 저장소를 하나만 둔다. 묘비를 저장소마다 따로 두어, 둘이면 한쪽이 끊은 세션을 다른 쪽이 저장할 때 다시 넣는다.
// 묘비는 메모리에만 있어 표시 파일(DB 경로 + "-intact")을 둔다. "1"이면 끊은 세션의 행이 DB에 남아 있지 않다.

// maxAge 미설정 쿠키(브라우저 세션 쿠키)의 서버측 보관 기한 폴백
const FALLBACK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** 로그인한 세션의 절대 수명. 로그인 시각에서 이만큼이 지나면 쓰고 있어도 끝난다(NIST SP 800-63B-4 AAL1 30일) */
const SESSION_MAX_MS = 30 * 24 * 60 * 60 * 1000;
/** 삭제하지 못한 행을 다시 삭제하는 간격 */
const RETRY_MS = 60_000;

type Done = (err?: unknown) => void;
type Ended = (sid: string) => void;
// 호출한 쪽이 결과를 기다리지 않을 때. 실패는 여기서 남긴다
const unheard =
  (what: LogText): Done =>
  (err) => {
    if (err) log.error(L.dashboard.sessionOpFailed({ what, error: messageOf(err) }));
  };

/** 로그인한 세션의 절대 기한. 로그인했는데 로그인 시각이 없으면 이미 지난 것(0). 로그인 전 세션은 기한 없음(null) */
function deadlineOf(session: Partial<SessionData> | null | undefined): number | null {
  if (!session?.user) return null;
  return typeof session.loginAt === "number" ? session.loginAt + SESSION_MAX_MS : 0;
}

class SqliteSessionStore extends Store {
  db: Database.Database;
  _getStmt: Statement<[string], { data: string; expires_at: number }>;
  _setStmt: Statement<[string, string, number, number]>;
  _touchStmt: Statement<[number, string, number]>;
  _deleteStmt: Statement<[string], { data: string }>;
  _pruneStmt: Statement<[number], { sid: string; data: string }>;
  _saveDeviceStmt: Statement<[string, Buffer, string, number]>;
  _pruneTimer: NodeJS.Timeout;
  // dbPath로 따로 연 파일(테스트). 닫을 때 같이 닫는다
  _own: DbFile | null = null;
  /** 끝낸 로그인 세션의 sid → 그 절대 기한. 그때까지 쓰지 않는다 */
  _ended = new Map<string, number>();
  _listeners = new Set<Ended>();
  /** 끝냈지만 삭제하지 못한 sid → 그 사용자 id(모르면 null). 다시 삭제한다 */
  _unsaved = new Map<string, string | null>();
  _retryTimer: NodeJS.Timeout | null = null;
  _pruneFailure = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.dashboard.expiredSessionsPrune());
  _retryFailure = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.dashboard.signedOutRowRetry());
  _markerFailure = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.dashboard.sessionMarkerCreate());
  _warnedBroken = new Set<string>();
  // 열린 DB 파일의 실제 경로. 메모리 DB면 null
  _file: string | null = null;
  // 표시 파일 경로. 메모리 DB면 null
  _marker: string | null = null;
  // 표시 파일이 "1"이 아님을 디스크까지 확인했다("0"을 쓰고 fsync했거나 파일이 없다). 아니면 행이 있는 세션을 끊기 전에 다시 "0"으로 바꾼다
  _markerDirty = false;
  // 표시 파일을 "1"로 되돌려야 한다
  _markerPending = false;
  /** 기동 전 세션을 가려내지 못했다(전체 삭제와 행 읽기가 모두 실패). 그동안은 이번 실행에서 처음 저장한 세션만 받는다. 아니면 null */
  _bornHere: Set<string> | null = null;
  /** 새 세션을 요청에 단다. express-session이 세션 미들웨어를 만들 때 이 저장소에 붙인다 */
  declare generate: (req: Request) => void;

  // dbPath는 테스트용(임시 DB, 운영 DB를 건드리지 않는다). 없으면 함께 연 로그인 세션 DB
  constructor({ dbPath, pruneIntervalMs = 60 * 60 * 1000 }: { dbPath?: string; pruneIntervalMs?: number } = {}) {
    super();
    if (dbPath) {
      this._own = new DbFile(sessionDb.spec);
      this._own.open(dbPath);
    }
    this.db = (this._own ?? sessionDb).get();
    this._file = this.db.memory ? null : realFile(this.db.name);
    if (this._file && [...live].some((other) => other._file === this._file)) {
      this._own?.close();
      throw bug(`로그인 세션 DB를 열고 있는 저장소가 이미 있음(${this._file})`);
    }
    this._marker = this._file && `${this._file}-intact`;

    this._getStmt = this.db.prepare("SELECT data, expires_at FROM sessions WHERE sid = ?");
    // 만료한 행(정리 전)은 늘리지 않는다: 있는 행이 만료했으면 바꾸지 않는다(changes 0)
    this._setStmt = this.db.prepare("INSERT INTO sessions (sid, data, expires_at) VALUES (?, ?, ?) ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at WHERE sessions.expires_at > ?");
    this._touchStmt = this.db.prepare("UPDATE sessions SET expires_at = ? WHERE sid = ? AND expires_at > ?");
    this._deleteStmt = this.db.prepare("DELETE FROM sessions WHERE sid = ? RETURNING data");
    this._pruneStmt = this.db.prepare("DELETE FROM sessions WHERE expires_at <= ? RETURNING sid, data");
    // 만료 전 세션 행이 있을 때만 쓴다. SELECT의 WHERE를 빼면 SQLite가 ON을 조인 조건으로 읽는다
    this._saveDeviceStmt = this.db.prepare("INSERT INTO session_devices (sid, device) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM sessions WHERE sid = ? AND expires_at > ?) ON CONFLICT(sid) DO UPDATE SET device = excluded.device");

    if (this._marker && !markerIntact(this._marker)) this._wipe();
    // 정리가 실패해도(디스크가 가득 참 등) 저장소는 연다: 만료와 절대 기한은 읽을 때도 보고, 주기 정리가 다시 한다
    try {
      this._normalize();
      this.prune();
    } catch (error) {
      this._pruneFailure.fail(describeError(error));
    }
    this._pruneTimer = setInterval(() => {
      try {
        this.prune();
        this._pruneFailure.ok();
      } catch (error) {
        // 다음 주기에 다시 한다. 서비스에 영향 없음
        this._pruneFailure.fail(describeError(error));
      }
    }, pruneIntervalMs);
    this._pruneTimer.unref();
    live.add(this);
  }

  /** 세션이 끝나면(삭제, 정리, 절대 수명) 호출한다. 해제 함수를 돌려준다 */
  onEnded(fn: Ended) {
    this._listeners.add(fn);
    return () => void this._listeners.delete(fn);
  }

  // 듣는 쪽마다 따로 호출한다(하나가 예외를 던져도 삭제가 실패로 돌아가지 않고 다른 쪽도 듣는다)
  _announce(sids: string[]) {
    for (const sid of sids) {
      for (const fn of this._listeners) {
        try {
          fn(sid);
        } catch (error) {
          log.warn(L.dashboard.sessionEndNoticeFailed({ error: messageOf(error) }));
        }
      }
    }
  }

  /** 끝낸 sid인가(묘비가 아직 있다. 기동 전 세션을 가려내지 못한 동안에는 이번 실행에서 처음 저장하지 않은 세션도) */
  isEnded(sid: string, now = Date.now()) {
    if (this._bornHere && !this._bornHere.has(sid)) return true;
    const until = this._ended.get(sid);
    return until !== undefined && until > now;
  }

  // 삭제한 행의 내용으로 묘비를 남긴다. 로그인한 세션만, 그 절대 기한까지(그 뒤에는 저장해도 이미 만료라 다시 쓰이지 않는다).
  // 읽을 수 없는 내용이면 넉넉히 지금부터 절대 수명만큼 남긴다
  _bury(sid: string, data: string | null, now = Date.now()) {
    let deadline: number | null;
    try {
      deadline = data === null ? now + SESSION_MAX_MS : deadlineOf(JSON.parse(data) as SessionData);
    } catch (error) {
      this._brokenRow(sid, L.dashboard.sessionRowBrokenOnBury({ error: messageOf(error) }));
      deadline = now + SESSION_MAX_MS;
    }
    this._warnedBroken.delete(sid);
    if (deadline !== null && deadline > now) this._ended.set(sid, deadline);
  }

  _brokenRow(sid: string, line: LogText) {
    if (this._warnedBroken.has(sid)) return;
    this._warnedBroken.add(sid);
    log.warn(line);
  }

  // 행을 삭제하고 묘비를 남긴다. 알림은 호출부가 콜백 뒤에 한다
  _end(sid: string) {
    const row = this._deleteStmt.get(sid);
    if (row) this._bury(sid, row.data);
  }

  // 쿼리를 실행하는 동안만 synchronous를 FULL로 둔다(WAL에서 커밋마다 -wal을 fsync). 트랜잭션 안에서는 바꿀 수 없어 밖에서만 호출한다
  _durably<T>(fn: () => T): T {
    const before = this.db.pragma("synchronous", { simple: true }) as number;
    this.db.pragma("synchronous = FULL");
    try {
      return fn();
    } finally {
      this.db.pragma(`synchronous = ${before}`);
    }
  }

  // 끝낸다. 삭제가 실패해도 묘비를 남기고(지금부터 절대 수명만큼) 삭제하지 못한 것으로 둔다. 알림은 호출부가 콜백 뒤에 한다.
  // restore: 끝나면 표시 파일을 되돌린다(여러 세션을 함께 끊을 때는 호출부가 마지막에 한 번)
  _endOrBury(sid: string, userId: string | null, restore = true) {
    try {
      if (this._hasRow(sid)) this._dropMarker();
      this._durably(() => this._end(sid));
      this._unsaved.delete(sid);
    } catch (error) {
      this._bury(sid, null);
      this._unsaved.set(sid, userId);
      this._armRetry();
      log.error(L.dashboard.signedOutRowDeleteFailed({ wipesAll: this._wipesNext(), error: messageOf(error) }));
      throw error;
    }
    if (restore) this._restoreMarker();
  }

  // 세션 행이 있는지 확인한다. 읽지 못하면 표시 파일을 지우도록 행이 있다고 본다
  _hasRow(sid: string) {
    try {
      return this._getStmt.get(sid) !== undefined;
    } catch {
      return true;
    }
  }

  // 표시 파일을 "0"으로 바꾸고 디스크까지 쓴다(없으면 그대로). 다른 프로그램이 열어 두었거나 권한 문제로 못 하면 그대로 두고 다시 하기에서 다시 한다.
  // 지우는 것으로 대신하지 않는다: 디렉터리 기록은 정전에 되돌아와 "1"이 살아날 수 있고 Windows에는 디렉터리 fsync가 없다
  _dropMarker() {
    if (!this._marker || this._markerDirty) return;
    this._markerPending = true;
    try {
      writeMarker(this._marker, false);
      this._markerDirty = true;
    } catch (error) {
      // 파일이 없으면 기동이 모두 지운다. 그 밖은 "1"이 남았을 수 있다
      if (codeOf(error) === "ENOENT") this._markerDirty = true;
    }
  }

  // 지금 다시 시작하면 로그인 세션을 모두 지우는가(메모리 DB는 늘 참)
  _wipesNext() {
    return !this._marker || this._markerDirty;
  }

  // 삭제할 것이 비었고 기동 전 세션을 모두 가려냈으면 표시 파일을 "1"로 되돌린다. 하지 못하면 다시 하기에서 다시 한다
  _restoreMarker() {
    if (!this._marker || !this._markerPending || this._unsaved.size || this._bornHere) return;
    // 쓰다 실패해도 "1"이 디스크에 닿았을 수 있다. 다음 끊기는 다시 "0"으로 바꾸고 시작한다
    this._markerDirty = false;
    try {
      writeMarker(this._marker, true);
      this._markerPending = false;
      this._markerFailure.ok();
    } catch (error) {
      this._markerFailure.fail(L.dashboard.sessionMarkerWriteFailure({ reason: codeOf(error) ?? messageOf(error) }));
      this._armRetry();
    }
  }

  // 기동 시 표시 파일이 "1"이 아니면 로그인 세션을 모두 지운다. 지우지 못하면 묘비로 막아 현재 실행에서도 그 세션들을 허용하지 않고 다시 삭제한다.
  // 행을 읽지도 못하면 이번 실행에서 처음 저장한 세션만 받다가 다시 하기에서 읽어 묘비로 바꾼다
  _wipe() {
    // 읽지 못했을 뿐 "1"일 수 있다. 다시 하기가 끝나기 전에 다시 시작해도 모두 지우게 먼저 "0"으로 바꾼다
    this._markerPending = true;
    this._dropMarker();
    let gone: number;
    try {
      gone = this._durably(() => this.db.prepare("DELETE FROM sessions").run().changes);
    } catch (error) {
      this._armRetry();
      this._bornHere = new Set();
      const booted = this._buryBooted();
      if (booted === null) log.error(L.dashboard.bootSessionWipeReadFailed({ error: messageOf(error) }));
      else log.error(L.dashboard.bootSessionWipeFailed({ booted, error: messageOf(error) }));
      return;
    }
    if (gone) log.warn(L.dashboard.sessionMarkerMissing({ marker: path.basename(this._marker ?? ""), gone }));
    this._restoreMarker();
  }

  // 기동 전 세션(이번 실행에서 처음 저장하지 않은 행)을 묘비로 막고 삭제할 것에 넣는다. 그 수를 돌려주고, 행을 읽지 못하면 null
  _buryBooted(): number | null {
    let rows: Array<{ sid: string; data: string }>;
    try {
      rows = this.db.prepare("SELECT sid, data FROM sessions").all() as Array<{ sid: string; data: string }>;
    } catch {
      return null;
    }
    const born = this._bornHere;
    this._bornHere = null;
    const booted = rows.filter(({ sid }) => !born?.has(sid));
    for (const { sid, data } of booted) {
      this._bury(sid, null);
      this._unsaved.set(sid, userOf(data));
    }
    return booted.length;
  }

  // 기동 전 세션을 가려내지 못한 동안 처음 저장하는 세션(행이 없다)은 이번 실행에서 만든 것이다. 행을 읽지 못하면 받지 않는다
  _adopt(sid: string) {
    if (this._bornHere && !this._bornHere.has(sid) && !this._hasRow(sid)) this._bornHere.add(sid);
  }

  _armRetry() {
    if (this._retryTimer) return;
    this._retryTimer = setInterval(() => this.retryUnsaved(), RETRY_MS);
    this._retryTimer.unref();
  }

  /** 삭제하지 못한 행을 다시 삭제하고 남은 수를 돌려준다 */
  retryUnsaved() {
    if (this._bornHere) this._buryBooted();
    if ((this._unsaved.size || this._bornHere) && !this._wipesNext()) this._dropMarker();
    for (const sid of [...this._unsaved.keys()]) {
      try {
        this._durably(() => this._deleteStmt.get(sid));
        this._unsaved.delete(sid);
      } catch (error) {
        this._retryFailure.fail(L.dashboard.signedOutRowRetryFailure({ reason: codeOf(error) ?? messageOf(error), wipesAll: this._wipesNext() }));
      }
    }
    if (!this._unsaved.size) this._retryFailure.ok();
    this._restoreMarker();
    if (!this._unsaved.size && !this._markerPending && this._retryTimer) {
      clearInterval(this._retryTimer);
      this._retryTimer = null;
    }
    return this._unsaved.size;
  }

  /** 끊었지만 아직 삭제하지 못한 sid인가 */
  isUnsaved(sid: string) {
    return this._unsaved.has(sid);
  }

  /** 그 사용자의, 끊었지만 아직 삭제하지 못한 sid들 */
  unsavedOf(userId: string) {
    return [...this._unsaved].filter(([, user]) => user === userId).map(([sid]) => sid);
  }

  /** 세션 하나를 끝낸다(다른 기기 로그아웃). 삭제했으면 true. 삭제하지 못했어도 이 실행에서는 끝난 것이고 다시 삭제한다 */
  end(sid: string, userId: string): boolean {
    return this.endAll([sid], userId)[0] ?? true;
  }

  /**
   * 그 사용자의 세션들을 함께 끝낸다(다른 기기 모두 로그아웃). 세션마다 삭제했으면 true.
   * 표시 파일은 처음에 한 번 바꾸고 마지막에 한 번 되돌린다(바꿀 때마다 디스크까지 쓰므로 세션마다 하지 않는다)
   */
  endAll(sids: string[], userId: string): boolean[] {
    const results = sids.map((sid) => {
      try {
        this._endOrBury(sid, userId, false);
        return true;
      } catch {
        return false;
      }
    });
    this._restoreMarker();
    this._announce(sids);
    return results;
  }

  /** 종료할 때 삭제하지 못한 행을 마지막으로 다시 삭제하고 남은 수를 반환한다 */
  finish() {
    const left = this.retryUnsaved();
    if (left && this._wipesNext()) log.error(L.dashboard.sessionsLeftWipeAll({ left }));
    else if (left) log.error(L.dashboard.sessionsLeftRevive({ left }));
    return left;
  }

  /** 저장소의 만료 시각: 쿠키 만료(없으면 폴백), 로그인한 세션이면 그 절대 기한까지 */
  _expiresAt(session: SessionData, now = Date.now()) {
    const expires = session?.cookie?.expires;
    const ts = expires ? new Date(expires).getTime() : NaN;
    const cookie = Number.isFinite(ts) ? ts : now + FALLBACK_TTL_MS;
    const deadline = deadlineOf(session);
    return deadline === null ? cookie : Math.min(cookie, deadline);
  }

  // 기동 시 한 번: 만료가 절대 기한보다 늦은 행은 절대 기한으로 줄인다
  _normalize(now = Date.now()) {
    const rows = this.db.prepare("SELECT sid, data, expires_at FROM sessions WHERE expires_at > ?").all(now) as Array<{ sid: string; data: string; expires_at: number }>;
    const shorten = this.db.prepare("UPDATE sessions SET expires_at = ? WHERE sid = ?");
    this.db.transaction(() => {
      for (const { sid, data, expires_at } of rows) {
        let deadline: number | null;
        try {
          deadline = deadlineOf(JSON.parse(data) as SessionData);
        } catch (error) {
          this._brokenRow(sid, L.dashboard.sessionRowBrokenOnBoot({ error: messageOf(error) }));
          continue; // 읽을 수 없는 행은 읽을 때 삭제한다(_parse)
        }
        if (deadline !== null && deadline < expires_at) shorten.run(deadline, sid);
      }
    })();
  }

  /** 살아 있는 세션(끝내지 않음, 만료 전, 절대 기한 안). 없으면 null. 넘은 것은 삭제하고 알린다. DB 오류는 던진다(스트림의 확인이 콜백 없이 호출한다) */
  liveSession(sid: string): SessionData | null {
    if (this.isEnded(sid)) return null;
    const ended: string[] = [];
    const row = this._getStmt.get(sid);
    const found = row && row.expires_at > Date.now() ? this._load(sid, row, ended) : null;
    this._announce(ended);
    return found;
  }

  // express-session Store 계약: 콜백 (err, session|null)을 try 밖에서 한 번 호출한다
  get(sid: string, cb: (err: unknown, session?: SessionData | null) => void) {
    let found: SessionData | null = null;
    const ended: string[] = [];
    if (this.isEnded(sid)) return cb(null, null);
    try {
      const row = this._getStmt.get(sid);
      if (row && row.expires_at > Date.now()) found = this._load(sid, row, ended);
    } catch (e) {
      return cb(e);
    }
    cb(null, found);
    this._announce(ended);
  }

  // 행에서 세션을 읽는다. 쿠키 만료 시각은 행의 만료 시각(touch가 늘린 값)으로 맞춘다. 세션 내용의 값은 마지막 저장(set) 때의 것이라,
  // 바꾸지 않고 쓰기만 한 세션이면 진행 중인 요청의 기한(session-requests의 bind)이 예전 만료 시각에 만료되어 버린다
  _load(sid: string, row: { data: string; expires_at: number }, ended: string[]): SessionData | null {
    const session = this._parse(sid, row.data, ended);
    if (session?.cookie?.expires) session.cookie.expires = new Date(row.expires_at).toISOString() as unknown as Date;
    return session;
  }

  // 읽을 수 없는 행은 없는 세션으로 보고 삭제한다. 오류로 넘기면 그 쿠키의 요청이 쿠키가 끝날 때까지 모두 500이 된다.
  // 절대 기한을 넘은 로그인 세션도 삭제하고 세션 없음을 반환한다. express-session이 빈 새 세션을 만든다
  _parse(sid: string, data: string, ended: string[] = []): SessionData | null {
    let session: SessionData;
    try {
      session = JSON.parse(data);
    } catch (error) {
      this._warnedBroken.add(sid);
      this._end(sid);
      ended.push(sid);
      log.warn(L.dashboard.brokenSessionRemoved({ error: messageOf(error) }));
      return null;
    }
    const deadline = deadlineOf(session);
    if (deadline !== null && deadline <= Date.now()) {
      this._end(sid);
      ended.push(sid);
      return null;
    }
    return session;
  }

  set(sid: string, session: SessionData, cb: Done = unheard(L.dashboard.sessionOpSave())) {
    const ended: string[] = [];
    try {
      const now = Date.now();
      const expiresAt = this._expiresAt(session, now);
      this._adopt(sid);
      if (this.isEnded(sid, now)) {
        // 끝낸 세션으로 걸려 있던 요청의 저장. 쓰지 않는다
      } else if (expiresAt <= now) {
        // 절대 기한, 쿠키가 지났다. 있는 행도 끝낸다
        this._end(sid);
        ended.push(sid);
      } else if (this._setStmt.run(sid, JSON.stringify(session), expiresAt, now).changes === 0) {
        // 있는 행이 이미 만료했다(정리 전). 늘리지 않고 끝낸다
        this._end(sid);
        ended.push(sid);
      }
    } catch (e) {
      return cb(e);
    }
    cb(null);
    this._announce(ended);
  }

  // 내용은 다시 쓰지 않고 만료 시각만 늘린다. 만료한 행, 끝낸 세션은 늘리지 않는다
  override touch(sid: string, session: SessionData, cb: Done = unheard(L.dashboard.sessionOpTouch())) {
    const ended: string[] = [];
    try {
      const now = Date.now();
      const expiresAt = this._expiresAt(session, now);
      if (expiresAt <= now) {
        this._end(sid);
        ended.push(sid);
      } else if (!this.isEnded(sid, now)) {
        this._touchStmt.run(expiresAt, sid, now);
      }
    } catch (e) {
      return cb(e);
    }
    cb(null);
    this._announce(ended);
  }

  // 실패해도 이 실행에서는 끝난 것이라 알린다(성공과 같은 순서로 콜백 다음에)
  destroy(sid: string, cb: Done = unheard(L.dashboard.sessionOpDestroy()), userId: string | null = null) {
    let failed: unknown = null;
    try {
      this._endOrBury(sid, userId);
    } catch (e) {
      failed = e;
    }
    cb(failed);
    this._announce([sid]);
  }

  // express-session의 다시 로그인(옛 sid를 삭제하고 새 세션 생성). 삭제하지 못한 세션에 사용자 ID를 남기려고 오버라이드한다
  override regenerate(req: Request, fn: Done) {
    this.destroy(
      req.sessionID,
      (err) => {
        this.generate(req);
        fn(err);
      },
      req.session?.user?.id ?? null,
    );
  }

  /** 해당 사용자의 살아 있는 세션 목록(절대 기한이 지난 것은 뺀다). 사용자 열이 없어 내용을 행마다 읽는다(세션은 많아야 수십 개) */
  sessionsOf(userId: string, now = Date.now()): Array<{ sid: string; session: SessionData; device: Buffer | null }> {
    const rows = this.db.prepare("SELECT s.sid, s.data, d.device FROM sessions s LEFT JOIN session_devices d ON d.sid = s.sid WHERE s.expires_at > ?").all(now) as Array<{ sid: string; data: string; device: Buffer | null }>;
    return rows.flatMap(({ sid, data, device }) => {
      try {
        if (this.isEnded(sid, now)) return [];
        const session = JSON.parse(data) as SessionData;
        const deadline = deadlineOf(session);
        return session.user?.id === userId && (deadline === null || deadline > now) ? [{ sid, session, device }] : [];
      } catch (error) {
        this._brokenRow(sid, L.dashboard.sessionRowBrokenOnList({ error: messageOf(error) }));
        return [];
      }
    });
  }

  /** 만료한 행을 삭제하고 그 수를 돌려준다. 로그인한 세션은 묘비를 남기고 끝났음을 알린다. 지난 묘비도 버린다 */
  prune(now = Date.now()) {
    if (this._unsaved.size) this.retryUnsaved();
    const gone = this._pruneStmt.all(now);
    for (const { sid, data } of gone) this._bury(sid, data, now);
    for (const [sid, until] of this._ended) if (until <= now) this._ended.delete(sid);
    this._announce(gone.map(({ sid }) => sid));
    return gone.length;
  }

  close() {
    clearInterval(this._pruneTimer);
    if (this._retryTimer) clearInterval(this._retryTimer);
    live.delete(this);
    this._own?.close();
  }

  // ── 디스코드 토큰 ──
  // 로그인 때 받은 접근, 갱신 토큰을 세션 행에 암호문으로 둔다(세션 JSON 밖, 세션 ID에 묶음). 세션 행과 함께 삭제된다.
  // 세션을 저장(set)해도 이 열은 그대로다

  /** 그 세션 행에 토큰을 적는다. 행이 없으면(아직 저장 전) false */
  saveDiscordToken(sid: string, tokens: DiscordTokens) {
    return this.db.prepare("UPDATE sessions SET discord_token = ? WHERE sid = ?").run(secrets.sealBlob(TOKEN_PURPOSE, JSON.stringify(tokens), sid), sid).changes > 0;
  }

  /** 해당 세션 행에 토큰 칸이 있는지(복호화와 상관없이). readDiscordTokens 가 null 일 때 토큰이 없는 경우와 풀지 못한 경우를 가른다 */
  hasDiscordToken(sid: string) {
    return this.db.prepare("SELECT discord_token IS NOT NULL FROM sessions WHERE sid = ? AND expires_at > ?").pluck().get(sid, Date.now()) === 1;
  }

  /** 토큰. 없거나 복호화되지 않거나(다른 SECRETS_KEY, 다른 행에서 옮김) 형식이 다르면 null */
  readDiscordTokens(sid: string): DiscordTokens | null {
    const blob = this.db.prepare("SELECT discord_token FROM sessions WHERE sid = ? AND expires_at > ?").pluck().get(sid, Date.now()) as Buffer | null | undefined;
    const json = blob ? secrets.openBlob(TOKEN_PURPOSE, blob, sid) : null;
    return json ? tokensFrom(json) : null;
  }

  // ── 기기 기록 ──
  // 암호화한 기기 기록(dashboard/login-devices)을 세션 내용 밖의 표에 둔다. 세션 행과 함께 지워진다

  /** 기기 기록을 적는다. 끝낸 세션, 만료된 행, 없는 행이면 적지 않고 false */
  saveDevice(sid: string, sealed: Buffer, now = Date.now()) {
    if (this.isEnded(sid, now)) return false;
    return this._saveDeviceStmt.run(sid, sealed, sid, now).changes > 0;
  }

  /** 암호화한 기기 기록. 없으면 null */
  readDevice(sid: string) {
    return (this.db.prepare("SELECT device FROM session_devices WHERE sid = ?").pluck().get(sid) as Buffer | undefined) ?? null;
  }
}

/** 세션 행에 둔 디스코드 토큰. expiresAt: 접근 토큰이 만료되는 때(ms, 모르면 null), rejected: 디스코드가 접근 토큰을 거절했다(갱신하거나 다시 로그인할 때까지 그 토큰으로 묻지 않는다) */
type DiscordTokens = { access: string; refresh: string | null; expiresAt: number | null; rejected?: boolean };

function tokensFrom(json: string): DiscordTokens | null {
  let raw: Partial<DiscordTokens> | null;
  try {
    raw = JSON.parse(json) as Partial<DiscordTokens> | null;
  } catch {
    // 형식이 다르다. 호출한 쪽이 읽지 못한 것으로 알린다
    return null;
  }
  if (typeof raw?.access !== "string" || !raw.access) return null;
  return { access: raw.access, refresh: typeof raw.refresh === "string" ? raw.refresh : null, expiresAt: typeof raw.expiresAt === "number" ? raw.expiresAt : null, ...(raw.rejected === true ? { rejected: true } : {}) };
}

// 비밀값과 다른 키로 암호화한다(store/secrets의 용도)
const TOKEN_PURPOSE = "discord-token";

/** 표시 파일이 "끊은 세션 없음"("1")인가. 없거나 읽지 못하면 false */
function markerIntact(file: string) {
  try {
    return fs.readFileSync(file, "utf8") === "1";
  } catch {
    return false;
  }
}

// 표시 파일에 적고 디스크까지 쓴다(fsync). "0"은 있는 파일만 고친다(없으면 ENOENT. 새 블록이 들지 않는다)
function writeMarker(file: string, intact: boolean) {
  const fd = fs.openSync(file, intact ? "w" : "r+", 0o600);
  try {
    fs.writeSync(fd, intact ? "1" : "0", 0);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

// 세션 내용의 사용자 id. 읽지 못하면 null
function userOf(data: string) {
  try {
    return (JSON.parse(data) as SessionData).user?.id ?? null;
  } catch {
    return null;
  }
}

// 같은 파일을 다른 표기(대소문자, ..)로 열어도 같은 파일로 인식하도록 실제 경로를 구한다. 구하지 못하면 절대 경로를 반환한다
function realFile(file: string) {
  try {
    return fs.realpathSync.native(file);
  } catch {
    return path.resolve(file);
  }
}

/** 열린 저장소들(종료 순서의 finishSessions) */
const live = new Set<SqliteSessionStore>();

/** 종료 순서에서: 열린 저장소마다 삭제하지 못한 행을 마지막으로 다시 삭제한다 */
function finishSessions() {
  for (const store of live) {
    try {
      store.finish();
    } catch (error) {
      log.error(L.dashboard.sessionStoreCloseFailed({ error: messageOf(error) }));
    }
  }
}

export { SqliteSessionStore, SESSION_MAX_MS, finishSessions };

/** 요청의 세션 저장소가 디스코드 토큰을 다루면 그것. 아니면 null(테스트의 메모리 저장소) */
function tokenStoreOf(req: { sessionStore?: unknown }): SqliteSessionStore | null {
  return req.sessionStore instanceof SqliteSessionStore ? req.sessionStore : null;
}

export { tokenStoreOf };
export type { DiscordTokens };
