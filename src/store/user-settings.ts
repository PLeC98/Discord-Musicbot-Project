// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 사람별 설정(users.db의 user_settings). 사람마다 JSON 문서 하나, 디스코드의 모든 서버, DM, 대시보드가 같이 쓴다.
// 필드마다 따로 검증하고 틀린 필드만 버린다. 쓰기는 update(서버 배치만 setGuildLayout)에서 한 트랜잭션으로 하고, 읽은 값은 메모리에 담아 두고, 바뀌면 리스너에 알린다

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "user" });
import { z } from "zod";
import { usersDb } from "./users-db.ts";
import { codeOf } from "../rules/error-kind.ts";
import { KNOWN_TAGS, type Language } from "../rules/languages.ts";
import { timeZoneOf } from "../rules/time-zone.ts";
import { RETENTIONS, type Retention } from "../rules/listening.ts";
import { DEFAULT_CADENCE, RECAP_CADENCES, type RecapCadence } from "../rules/recap-announce.ts";
import { checkLayout, type GuildLayout, type LayoutItem } from "../rules/guild-layout.ts";
import { L } from "../infra/log/text.ts";

const conn = () => usersDb.get();

/** 개인 언어: 언어 태그, 직접 고른 자동("auto"). 정한 적 없으면 필드가 없다 */
type UserLanguage = Language | "auto";

/**
 * 개인 청취 기록 설정. 켜거나 끈 적이 없으면 필드가 없다(기록하지 않는다).
 * on: false면 사용 중지(지난 기록은 두고 새로 쌓지 않는다), deletedAt: 마지막으로 개인 기록을 삭제한 때(이보다 앞서 기록을 시작한 개인 기록은 남지 않는다),
 * incognitoUntil: 켜져 있는 동안 이때(밀리초)까지 비공개 세션이라 쌓지 않는다. 없으면 비공개 세션이 아니다
 */
type UserListening = { on: boolean; deletedAt: number | null; incognitoUntil?: number };

/** 개인 청취 기록을 켜라는 안내 기록. declined: 다시 보지 않겠다고 했다(false면 거절하지 않고 닫았다), at: 닫거나 거절한 시각(밀리초) */
type ListeningOffer = { at: number; declined: boolean };

// timeZone: 내 통계의 시간대(IANA 이름), listeningRetention: 내 기록의 보관 기간(개월, 없으면 무기한),
// listeningAgreedAt: 개인 기록을 켜며 만 14세 이상임을 확인한 시각(밀리초, 동의 입증),
// listeningOffer: 켜라는 안내를 닫거나 거절한 기록(켠 적이 있거나 안내에 답한 적이 없으면 없다),
// listeningKeptSince: 보관 기간 정리가 그 앞의 기록을 지운 경계(이때부터의 기록은 온전하며, 작년 비교 판정에 쓴다),
// recapAnnounce: 대시보드에서 새 리캡을 알리는 주기(배너와 점. 기본 주기면 필드를 뺀다), guildLayout: 대시보드의 서버 순서와 폴더.
// 모두 청취 기록 설정 밖에 둔다(사용 중지, 삭제, 복원 때 청취 기록 설정을 새로 만들어 덮어쓴다)
const FIELDS = {
  language: z.enum(["auto", ...KNOWN_TAGS]),
  listening: z.object({ on: z.boolean(), deletedAt: z.number().nullable(), incognitoUntil: z.number().optional() }),
  timeZone: z.string().refine((v) => timeZoneOf(v) !== null),
  listeningRetention: z.union([z.literal(RETENTIONS[0]), z.literal(RETENTIONS[1])]),
  listeningAgreedAt: z.number(),
  listeningOffer: z.object({ at: z.number(), declined: z.boolean() }),
  listeningKeptSince: z.number(),
  recapAnnounce: z.enum(RECAP_CADENCES),
  guildLayout: z.custom<GuildLayout>((value) => checkLayout(value) !== null).transform((value) => checkLayout(value)!),
};
type UserDoc = { language?: UserLanguage; listening?: UserListening; timeZone?: string; listeningRetention?: Retention; listeningAgreedAt?: number; listeningOffer?: ListeningOffer; listeningKeptSince?: number; recapAnnounce?: RecapCadence; guildLayout?: GuildLayout };
type UserField = keyof UserDoc;
const USER_FIELDS = Object.keys(FIELDS) as UserField[];
// update 로 고칠 수 있는 필드. 서버 배치는 rev 를 비교하는 setGuildLayout 으로만 쓴다(update 로 쓰면 그 비교를 돌아간다)
const PATCH_FIELDS = USER_FIELDS.filter((field): field is Exclude<UserField, "guildLayout"> => field !== "guildLayout");

// 이미 알린 틀린 문서(사람, 내용)
const warned = new Set<string>();

// 문서를 읽어 필드마다 맞춘다. 틀린 필드는 버리고 한 줄 남긴다
function shapeOf(userId: string, raw: string): UserDoc {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    if (!warned.has(`${userId}|${raw}`)) log.warn(L.user.userSettingsJsonInvalid({ userId }));
    warned.add(`${userId}|${raw}`);
    return {};
  }
  const source = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  const doc: Record<string, unknown> = {};
  const wrong: string[] = [];
  for (const [key, schema] of Object.entries(FIELDS)) {
    if (source[key] === undefined) continue;
    const checked = schema.safeParse(source[key]);
    if (checked.success) doc[key] = checked.data;
    else wrong.push(key);
  }
  const key = `${userId}|${raw}`;
  if (wrong.length && !warned.has(key)) {
    warned.add(key);
    log.warn(L.user.userSettingsValueInvalid({ userId, fields: wrong.join(", ") }));
  }
  return doc as UserDoc;
}

function readDoc(userId: string): UserDoc {
  const row = conn().prepare("SELECT data_json FROM user_settings WHERE user_id = ?").get(userId) as { data_json: string } | undefined;
  return row ? shapeOf(userId, row.data_json) : {};
}

// 필드가 모두 비면 행을 지운다(빈 문서를 남기지 않는다)
function writeDoc(userId: string, doc: UserDoc) {
  if (!Object.keys(doc).length) {
    conn().prepare("DELETE FROM user_settings WHERE user_id = ?").run(userId);
    return;
  }
  conn()
    .prepare(
      `INSERT INTO user_settings (user_id, data_json) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET data_json = excluded.data_json`,
    )
    .run(userId, JSON.stringify(doc));
}

/** update에 넘기는 패치. 빠진 필드는 그대로, null이면 그 필드를 지운다(정한 적 없음으로) */
type UserPatch = { language?: UserLanguage | null; listening?: UserListening | null; timeZone?: string | null; listeningRetention?: Retention | null; listeningAgreedAt?: number | null; listeningOffer?: ListeningOffer | null; listeningKeptSince?: number | null; recapAnnounce?: RecapCadence | null };

// 사람마다 읽어 둔 문서
const cache = new Map<string, UserDoc>();

/** 읽어 둔 것을 버린다. 표를 통째로 바꾼 뒤에 호출한다 */
function forgetCache() {
  cache.clear();
}

type ChangeListener = (userId: string, fields: UserField[]) => void;
const listeners = new Set<ChangeListener>();

/** 사람별 설정이 바뀌어 커밋된 뒤 호출할 리스너를 붙인다. 리스너의 오류는 저장에 번지지 않는다. 떼는 함수를 반환한다 */
function onChanged(fn: ChangeListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function announce(userId: string, fields: UserField[]) {
  if (!fields.length) return;
  for (const fn of listeners) {
    try {
      fn(userId, fields);
    } catch (error) {
      log.error(L.user.userSettingsNotifyFailed(), error);
    }
  }
}

/** 받은 필드를 한 트랜잭션으로 쓴다. 바뀐 필드를 반환한다. 실패하면 예외를 던지고 캐시는 건드리지 않는다 */
function update(userId: string, patch: UserPatch): UserField[] {
  const { changed, doc } = conn().transaction(() => {
    const before = readDoc(userId);
    const next: Record<string, unknown> = { ...before };
    for (const field of PATCH_FIELDS) {
      if (patch[field] === undefined) continue;
      if (patch[field] === null) delete next[field];
      else next[field] = patch[field];
    }
    const changedFields = USER_FIELDS.filter((field) => JSON.stringify(before[field]) !== JSON.stringify(next[field]));
    if (changedFields.length) writeDoc(userId, next as UserDoc);
    return { changed: changedFields, doc: next as UserDoc };
  })();
  cache.set(userId, doc);
  announce(userId, changed);
  return changed;
}

/**
 * 사용자의 문서. 재생 패널과 응답을 그릴 때마다 호출하므로 메모리에 담는다. DB가 열리지 않았으면 빈 문서(테스트, 스크립트).
 * 못 읽으면 빈 문서로 기억하고 오류 로그를 남긴다(바꾸면 다시 읽는다). DB_NOT_OPEN은 조립 순서가 틀린 것이라 예외를 그대로 던진다
 */
function docOf(userId: string): UserDoc {
  const hit = cache.get(userId);
  if (hit) return hit;
  if (!usersDb.isOpen()) return {};
  let doc: UserDoc = {};
  try {
    doc = readDoc(userId);
  } catch (error) {
    if (codeOf(error) === "DB_NOT_OPEN") throw error;
    log.error(L.user.userSettingsReadFailed(), error);
  }
  cache.set(userId, doc);
  return doc;
}

/** 개인 언어. 정한 적 없으면 null, 직접 고른 자동이면 "auto" */
function languageOf(userId: string): UserLanguage | null {
  return docOf(userId).language ?? null;
}

/** 개인 언어를 정한다. null이면 정한 적 없음으로 되돌린다. 바뀐 필드를 반환한다 */
function setLanguage(userId: string, language: UserLanguage | null): UserField[] {
  return update(userId, { language });
}

/** 개인 청취 기록 설정. 켜거나 끈 적이 없으면 null */
function listeningOf(userId: string): UserListening | null {
  return docOf(userId).listening ?? null;
}

/** 개인 청취 기록 설정을 바꾼다. 바뀐 필드를 반환한다 */
function setListening(userId: string, listening: UserListening): UserField[] {
  return update(userId, { listening });
}

/** 내 통계의 시간대. 정한 적 없으면 null */
function timeZoneSetOf(userId: string): string | null {
  return docOf(userId).timeZone ?? null;
}

/** 내 통계의 시간대를 정한다(IANA 이름). null이면 정한 적 없음으로 되돌린다. 바뀐 필드를 반환한다 */
function setTimeZone(userId: string, timeZone: string | null): UserField[] {
  return update(userId, { timeZone });
}

/** 내 기록의 보관 기간(개월). 정하지 않았으면 null(무기한) */
function retentionOf(userId: string): Retention | null {
  return docOf(userId).listeningRetention ?? null;
}

/** 보관 기간 정리가 그 앞을 지운 경계(이때부터의 개인 기록은 온전하다). 지운 적 없으면 null */
function keptSinceOf(userId: string): number | null {
  return docOf(userId).listeningKeptSince ?? null;
}

/** 보관 기간 정리가 at 앞을 지운다. 경계는 늦어지기만 한다 */
function raiseKeptSince(userId: string, at: number) {
  if ((keptSinceOf(userId) ?? -Infinity) < at) update(userId, { listeningKeptSince: at });
}

/** 대시보드에서 새 리캡을 알리는 주기 */
function recapAnnounceOf(userId: string): RecapCadence {
  return docOf(userId).recapAnnounce ?? DEFAULT_CADENCE;
}

/** 대시보드에서 새 리캡을 알리는 주기를 정한다. 기본 주기면 필드를 지운다. 바뀐 필드를 반환한다 */
function setRecapAnnounce(userId: string, cadence: RecapCadence): UserField[] {
  return update(userId, { recapAnnounce: cadence === DEFAULT_CADENCE ? null : cadence });
}

/** 대시보드의 서버 배치. 정한 적 없으면 null */
function guildLayoutOf(userId: string): GuildLayout | null {
  return docOf(userId).guildLayout ?? null;
}

/**
 * 서버 배치를 쓴다. 한 트랜잭션 안에서 저장된 rev(없으면 0)가 rev 와 같을 때만 rev + 1 로 쓰고 { ok: true, layout }, 다르면 쓰지 않고 { ok: false, layout: 지금 것 }.
 * items 는 고른 것을 받는다. 빈 배치도 rev 를 지키려고 필드로 남긴다. 실패하면 예외를 던지고 캐시는 건드리지 않는다
 */
function setGuildLayout(userId: string, rev: number, items: LayoutItem[]): { ok: boolean; layout: GuildLayout } {
  const result = conn().transaction(() => {
    const before = readDoc(userId);
    const now = before.guildLayout ?? { rev: 0, items: [] };
    if (now.rev !== rev) return { ok: false, layout: now, doc: before };
    const layout = { rev: rev + 1, items };
    const doc = { ...before, guildLayout: layout };
    writeDoc(userId, doc);
    return { ok: true, layout, doc };
  })();
  cache.set(userId, result.doc);
  if (result.ok) announce(userId, ["guildLayout"]);
  return { ok: result.ok, layout: result.layout };
}

/** 개인 기록을 켜며 만 14세 이상임을 확인한 시각. 확인한 적 없으면 null */
function agreedAtOf(userId: string): number | null {
  return docOf(userId).listeningAgreedAt ?? null;
}

/** 개인 청취 기록을 켜라는 안내 기록. 없으면 null */
function offerOf(userId: string): ListeningOffer | null {
  return docOf(userId).listeningOffer ?? null;
}

/** 안내를 거절하지 않고 닫은 기록 중 before(밀리초)보다 앞의 것을 지운다. 거절한 기록은 둔다 */
function dropClosedOffers(before: number) {
  const rows = conn().prepare("SELECT user_id, data_json FROM user_settings").all() as Array<{ user_id: string; data_json: string }>;
  for (const row of rows) {
    const offer = shapeOf(row.user_id, row.data_json).listeningOffer;
    if (offer && !offer.declined && offer.at < before) update(row.user_id, { listeningOffer: null });
  }
}

/** 청취 기록 설정이 있는 사람과 그 설정. 캐시를 거치지 않고 표를 읽는다 */
function listeningUsers(): Map<string, UserListening> {
  const rows = conn().prepare("SELECT user_id, data_json FROM user_settings").all() as Array<{ user_id: string; data_json: string }>;
  const out = new Map<string, UserListening>();
  for (const row of rows) {
    const listening = shapeOf(row.user_id, row.data_json).listening;
    if (listening) out.set(row.user_id, listening);
  }
  return out;
}

/** 보관 기간을 정한 사람과 그 기간(개월) */
function retentionUsers(): Map<string, Retention> {
  const rows = conn().prepare("SELECT user_id, data_json FROM user_settings").all() as Array<{ user_id: string; data_json: string }>;
  const out = new Map<string, Retention>();
  for (const row of rows) {
    const months = shapeOf(row.user_id, row.data_json).listeningRetention;
    if (months) out.set(row.user_id, months);
  }
  return out;
}

/** 해당 사용자의 설정 행이 있는지. 운영자가 아무 id 나 조회하니 캐시에 넣지 않는다 */
function hasSettings(userId: string): boolean {
  return conn().prepare("SELECT 1 FROM user_settings WHERE user_id = ?").get(userId) !== undefined;
}

/** 설정이 있는 사람 수 */
function userCount(): number {
  return conn().prepare("SELECT COUNT(*) FROM user_settings").pluck().get() as number;
}

/** 모든 사람의 설정을 지운다(사용자 데이터 초기화). 캐시도 비우고, 커밋 뒤 설정이 있던 사람마다 지운 필드를 알린다. 실패하면 예외를 던진다 */
function removeAll() {
  const removed = conn().transaction(() => {
    const rows = conn().prepare("SELECT user_id, data_json FROM user_settings").all() as Array<{ user_id: string; data_json: string }>;
    conn().prepare("DELETE FROM user_settings").run();
    return rows;
  })();
  forgetCache();
  for (const row of removed) announce(row.user_id, Object.keys(shapeOf(row.user_id, row.data_json)) as UserField[]);
}

/** 해당 사용자의 행을 지운다(계정 삭제. 서버 배치까지 모든 칸, 커밋 뒤 지운 칸을 알린다). 지운 칸을 반환한다 */
function removeUser(userId: string): UserField[] {
  const removed = conn().transaction(() => {
    const before = readDoc(userId);
    conn().prepare("DELETE FROM user_settings WHERE user_id = ?").run(userId);
    return Object.keys(before) as UserField[];
  })();
  cache.set(userId, {});
  announce(userId, removed);
  return removed;
}

/** 해당 사용자의 잘못된 설정 경고 기록을 지운다(계정 삭제. 문서는 removeUser로 지운다) */
function forgetWarnings(userId: string) {
  for (const key of warned) if (key.startsWith(`${userId}|`)) warned.delete(key);
}

export { removeUser, forgetWarnings, hasSettings, agreedAtOf, offerOf, dropClosedOffers, guildLayoutOf, setGuildLayout, recapAnnounceOf, setRecapAnnounce, languageOf, setLanguage, listeningOf, setListening, timeZoneSetOf, setTimeZone, retentionOf, retentionUsers, keptSinceOf, raiseKeptSince, listeningUsers, update, onChanged, forgetCache, userCount, removeAll };
export type { UserLanguage, UserListening, ListeningOffer, UserDoc, UserField, UserPatch };
