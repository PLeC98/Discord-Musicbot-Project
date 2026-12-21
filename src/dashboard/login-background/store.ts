// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그인 배경의 기록. 배경마다 폴더(database/dashboard/login-background/<id>/)에 파일을 두고, 무엇이 있는지, 지금 배경, 화면에서 거는 값, 한도는 같은 위치의 index.json에 둔다
// (파일과 한 위치라 백업, 이사, 불러오기에서 함께 움직인다). 단계 실행은 runner.ts가 하고, 여기는 기록과 그 규칙만 둔다.
// 규칙: 새 배경은 썸네일이 생기면 로그인 화면에 걸린다(그 전에는 쓰던 배경 그대로). 이전 배경은 걸었던 것 중 지금 배경을 빼고 마지막으로 쓴 것이다.
// 한도(보관 개수, 최대 용량)는 다 인코딩한 기록 중 지금 배경을 뺀 것을 마지막으로 쓴 지 오래된 것부터 삭제해 지킨다(이전 배경은 가장 나중에 쓴 것이라 맨 마지막).
// 이전 배경의 파일이 삭제돼도 그것을 보던 화면은 재생이 실패하면 배경 정보를 다시 읽어 지금 배경으로 넘어간다

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PROJECT } from "../../infra/project-paths.ts";
import { freeBytesOf, roomIn } from "../../infra/disk.ts";
import logger from "../../infra/log/logger.ts";
import { bestEffort } from "../../infra/best-effort.ts";
import { codedError, codeOf, messageOf } from "../../rules/error-kind.ts";
import { dropOrphans, keepLost, removeLost } from "../lost-files.ts";
import { isCode, type Code } from "../../rules/problems.ts";
import {
  LOGIN_BG_BEFORE_EDIT,
  LOGIN_BG_ENCODE_STAGES,
  LOGIN_BG_HISTORY_MAX,
  LOGIN_BG_ID,
  LOGIN_BG_LIMITS_DEFAULT,
  LOGIN_BG_OPTIONS_DEFAULT,
  LOGIN_BG_STAGES,
  SEAM_KINDS,
  SEAM_SECONDS,
  type LoginBackgroundCodec,
  type LoginBackgroundCrop,
  type LoginBackgroundEdit,
  type LoginBackgroundItem,
  type LoginBackgroundLimits,
  type LoginBackgroundOptions,
  type LoginBackgroundPhase,
  type LoginBackgroundPosition,
  type LoginBackgroundRung,
  type LoginBackgroundScene,
  type LoginBackgroundShows,
  type LoginBackgroundStage,
  type LoginBackgroundStrip,
} from "../contract/login-background.ts";
import { L } from "../../infra/log/text.ts";
const log = logger.child({ category: "dashboard" });

let dir = path.join(PROJECT.dashboardData, "login-background");
const INDEX = "index.json";

type Kind = LoginBackgroundItem["kind"];
type From = LoginBackgroundItem["from"];
/** 크기 추산의 기록(편집을 적용하면 삭제한다) */
type Estimate = { perSecond: number[]; stillBytes: number; crop: LoginBackgroundCrop; counted: [number, number] | null; encodeRatio: number; rough: boolean };
/** 인코딩한 것: 정지 이미지 폭, 대표색, 장면 색, 코덱마다의 HLS 단계(공개 응답이 쓴다) */
type Media = { stills: number[]; color: string | null; scenes: LoginBackgroundScene[]; rungs: Partial<Record<LoginBackgroundCodec, LoginBackgroundRung[]>> };
/**
 * 배경 하나의 기록. link는 링크로 다운로드할 때의 주소(다운로드 단계가 쓴다), appliedAt은 편집을 적용한 때(0이면 아직),
 * stage는 하던 단계(봇이 다시 시작하면 이어서 한다), resumed는 다시 시작해 이어서 하는 중
 */
type Stored = {
  id: string;
  kind: Kind;
  from: From;
  name: string;
  link: string | null;
  at: number;
  usedAt: number;
  appliedAt: number;
  bytes: number;
  width: number;
  height: number;
  duration: number;
  fps: number;
  edit: LoginBackgroundEdit | null;
  position: LoginBackgroundPosition;
  stages: LoginBackgroundStage[];
  done: LoginBackgroundStage[];
  stage: LoginBackgroundStage | null;
  resumed: boolean;
  problem: Code | null;
  strip: LoginBackgroundStrip | null;
  estimate: Estimate | null;
  media: Media;
};
/** index.json의 형식 */
type Index = { current: string | null; items: Stored[]; options: LoginBackgroundOptions; limits: LoginBackgroundLimits };

let index: Index | null = null;

const isNum = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isStage = (value: unknown): value is LoginBackgroundStage => LOGIN_BG_STAGES.some((one) => one === value);
const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
/** 보일 이름(올린 파일 이름은 NAME_MAX, 링크는 주소 그대로라 LINK_MAX)의 길이 상한 */
const NAME_MAX = 200;
const LINK_MAX = 2048;
/** 보일 이름: 제어 문자를 빼고 길이를 자른다(보이기만 하고 경로에 쓰지 않는다) */
const cleanName = (raw: string, max = NAME_MAX) =>
  raw
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim()
    .slice(0, max);
/** 맞히기 어려운 배경 id(소문자, 숫자 24자) */
const newId = () => Array.from(crypto.randomBytes(24), (byte) => ID_CHARS[byte % ID_CHARS.length]).join("");

function stagesOf(kind: Kind, from: From): LoginBackgroundStage[] {
  return LOGIN_BG_STAGES.filter((stage) => {
    if (stage === "highRes") return from === "youtube";
    if (stage === "strip" || stage === "tones" || stage === "h264" || stage === "encode") return kind === "video";
    return true;
  });
}

/** 쓰다 끊겨도 반쪽 파일이 남지 않게 옆에 쓰고 교체한다 */
function writeAtomic(file: string, data: string) {
  fs.writeFileSync(`${file}.tmp`, data);
  fs.renameSync(`${file}.tmp`, file);
}

/** 화면에서 거는 값을 읽는다(index.json은 사람이 건드리지 않지만 불러오기는 남이 준 파일을 읽는다). 못 쓰는 필드는 처음 값으로 둔다 */
function optionsFrom(raw: unknown): LoginBackgroundOptions {
  const one = raw as Partial<LoginBackgroundOptions> | null;
  const seam = one?.seam as Partial<LoginBackgroundOptions["seam"]> | undefined;
  const base = LOGIN_BG_OPTIONS_DEFAULT;
  return {
    blur: isNum(one?.blur) ? one.blur : base.blur,
    cover: isNum(one?.cover) ? one.cover : base.cover,
    follow: typeof one?.follow === "boolean" ? one.follow : base.follow,
    seam: {
      kind: SEAM_KINDS.find((kind) => kind === seam?.kind) ?? base.seam.kind,
      seconds: SEAM_SECONDS.find((seconds) => seconds === seam?.seconds) ?? base.seam.seconds,
    },
  };
}

function limitsFrom(raw: unknown): LoginBackgroundLimits {
  const one = raw as Partial<LoginBackgroundLimits> | null;
  return {
    history: isNum(one?.history) && one.history >= 0 && one.history <= LOGIN_BG_HISTORY_MAX ? Math.round(one.history) : LOGIN_BG_LIMITS_DEFAULT.history,
    maxBytes: isNum(one?.maxBytes) && one.maxBytes >= 0 ? Math.round(one.maxBytes) : LOGIN_BG_LIMITS_DEFAULT.maxBytes,
  };
}

const isStageList = (value: unknown) => Array.isArray(value) && value.every(isStage);
const isProblem = (value: unknown) => value === null || (typeof value === "string" && isCode(value));
const isPosition = (value: unknown) => isNum((value as Partial<LoginBackgroundPosition> | null)?.x) && isNum((value as Partial<LoginBackgroundPosition> | null)?.y);

/** 기록 한 줄이 쓸 만한 형식인지(index.json은 사람이 건드리지 않지만 불러오기는 남이 준 파일을 읽는다) */
function isStored(value: unknown): value is Stored {
  const one = value as Partial<Stored> | null;
  if (!one || typeof one.id !== "string" || !LOGIN_BG_ID.test(one.id) || typeof one.name !== "string") return false;
  const known = ["image", "video"].includes(String(one.kind)) && ["upload", "youtube", "link"].includes(String(one.from));
  const numbers = [one.at, one.usedAt, one.appliedAt, one.bytes, one.width, one.height, one.duration, one.fps].every(isNum);
  const stages = isStageList(one.stages) && isStageList(one.done) && (one.stage === null || isStage(one.stage));
  return known && numbers && stages && isProblem(one.problem) && isPosition(one.position) && Array.isArray(one.media?.stills);
}

// 저장 위치의 index.json. state: ok(읽음), none(없음), broken(형식이 깨짐), unread(파일을 읽지 못함)
function readRaw(): { state: "ok" | "none" | "broken" | "unread"; raw: Partial<Index> | null } {
  let text: string;
  try {
    text = fs.readFileSync(path.join(dir, INDEX), "utf8");
  } catch (error) {
    if (codeOf(error) === "ENOENT") return { state: "none", raw: null };
    log.warn(L.dashboard.backgroundIndexUnread({ file: INDEX, error: messageOf(error) }));
    return { state: "unread", raw: null };
  }
  try {
    const raw = JSON.parse(text) as Partial<Index> | null;
    if (Array.isArray(raw?.items)) return { state: "ok", raw };
    log.warn(L.dashboard.backgroundIndexBroken({ file: INDEX, error: "items" }));
  } catch (error) {
    log.warn(L.dashboard.backgroundIndexBroken({ file: INDEX, error: messageOf(error) }));
  }
  return { state: "broken", raw: null };
}

// 쓸 만한 형식, 폴더가 있는 기록만
function indexFrom(raw: Partial<Index> | null): Index {
  const items = (raw?.items ?? []).filter(isStored).filter((one) => fs.existsSync(path.join(dir, one.id)));
  const current = items.some((one) => one.id === raw?.current) ? (raw!.current as string) : null;
  return { current, items, options: optionsFrom(raw?.options), limits: limitsFrom(raw?.limits) };
}

// 목록에 없는 폴더를 치운다. 목록을 믿을 수 있고 목록에 이름도 없는 것(올리다 끊긴 것)만 삭제하고, 그 밖은 lost/로 옮긴다
function tidy(state: "ok" | "none" | "broken", raw: Partial<Index> | null, kept: Index) {
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir);
  } catch (error) {
    // 아직 하나도 올리지 않았다
    if (codeOf(error) !== "ENOENT") log.warn(L.dashboard.backgroundPathReadFailed({ error: messageOf(error) }));
  }
  const listed = new Set(kept.items.map((one) => one.id));
  const orphans = names.filter((name) => LOGIN_BG_ID.test(name) && !listed.has(name));
  // 형식 검사에서 떨어진 기록의 폴더
  const named = new Set((raw?.items ?? []).map((one: Partial<Stored> | null) => one?.id));
  const lost = orphans.filter((name) => state !== "ok" || named.has(name));
  keepLost({ dir, index: INDEX, state, lost });
  dropOrphans(
    dir,
    orphans.filter((name) => !lost.includes(name)),
  );
}

/**
 * 기록. 처음 호출할 때 index.json을 읽고(하던 단계가 있으면 이어서 하도록 표시하고, 목록에 없는 폴더를 치운다), 그 뒤로는 바꿀 때 같이 고친다.
 * 파일을 읽지 못하면 빈 기록을 주되 기억하지 않는다(다음 호출에 다시 읽고, 그동안 저장은 예외를 던진다)
 */
function loaded(): Index {
  if (index) return index;
  const { state, raw } = readRaw();
  const read = indexFrom(raw);
  if (state === "unread") return read;
  index = read;
  for (const one of index.items) if (one.stage) one.resumed = true;
  tidy(state, raw, index);
  return index;
}

function save() {
  // 여기서 다시 읽지 않는다(읽지 못한 동안 고친 것이 빠진 채 저장된다)
  if (!index) throw codedError("EBUSY", L.dashboard.backgroundIndexUnsaved());
  fs.mkdirSync(dir, { recursive: true });
  writeAtomic(path.join(dir, INDEX), `${JSON.stringify(index, null, 2)}\n`);
}

/** lost/로 옮겨 둔 것을 삭제한다(디스플레이 설정 초기화) */
const clearLost = () => removeLost(dir);

const items = () => loaded().items;
const find = (id: string) => (LOGIN_BG_ID.test(id) ? (items().find((one) => one.id === id) ?? null) : null);
/** 배경의 폴더 */
const folderOf = (id: string) => path.join(dir, id);
/** 올리거나 다운로드한 원본(다운로드 단계가 읽어 보고, 다 인코딩하면 삭제한다) */
const sourceOf = (id: string) => path.join(folderOf(id), "source");

/** 다 인코딩했나 */
const isReady = (one: Stored) => one.problem === null && one.edit !== null && one.stages.every((stage) => one.done.includes(stage));
/** 로그인 화면에 걸 수 있는 것이 있나(썸네일) */
const canShow = (one: Stored) => one.problem === null && one.done.includes("thumb");
/** 다음에 할 단계(없으면 null). 편집을 적용하기 전에는 편집 전 단계만 */
function nextStage(one: Stored): LoginBackgroundStage | null {
  const left = one.stages.find((stage) => !one.done.includes(stage)) ?? null;
  if (left === null || one.problem !== null) return null;
  return one.edit === null && !LOGIN_BG_BEFORE_EDIT.includes(left) ? null : left;
}

/** 이전 배경: 로그인 화면에 걸었던 것 중 지금 배경을 빼고 마지막으로 쓴 것 */
function previousId(): string | null {
  const { current } = loaded();
  return (
    items()
      .filter((one) => one.id !== current && canShow(one) && one.usedAt > 0)
      .sort((a, b) => b.usedAt - a.usedAt)[0]?.id ?? null
  );
}

/** 로그인 화면에 이 배경을 건다(null이면 봇 프로필 이미지). 쓰던 배경과 새 배경의 usedAt에 지금 시각을 적는다 */
function show(id: string | null) {
  const state = loaded();
  const now = Date.now();
  const old = state.current ? find(state.current) : null;
  if (old) old.usedAt = now;
  const next = id ? find(id) : null;
  if (next) next.usedAt = now;
  state.current = next?.id ?? null;
}

/** 썸네일이 생긴 배경을 건다. 그 사이 더 나중에 적용한 배경이 걸렸으면 그대로 */
function showIfLatest(one: Stored) {
  const now = loaded().current ? find(loaded().current!) : null;
  if (!now || one.appliedAt >= now.appliedAt) show(one.id);
}

/**
 * 배경 폴더를 삭제한다. 멈춘 인코딩의 ffmpeg가 아직 파일을 쥐고 있으면(Windows) 뒤에서 잠시 다시 삭제하고,
 * 그래도 안 되면 다음에 켤 때 목록에 없는 폴더로 치운다
 */
function removeFolder(id: string) {
  const folder = folderOf(id);
  try {
    fs.rmSync(folder, { recursive: true, force: true });
  } catch {
    bestEffort(log, fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }), L.dashboard.backgroundFolderRemove({ id }), "warn");
  }
}

/** 배경 하나를 기록에서 뺀다(폴더째 삭제한다). 걸려 있던 배경이면 이전 배경으로 */
function remove(id: string) {
  const state = loaded();
  const back = state.current === id ? previousId() : undefined;
  state.items = state.items.filter((one) => one.id !== id);
  removeFolder(id);
  if (back !== undefined) show(back);
}

/** 한도를 지킨다. 삭제한 배경의 이름 */
function enforceLimits(): string[] {
  const state = loaded();
  const victims = items()
    .filter((one) => isReady(one) && one.id !== state.current)
    .sort((a, b) => a.usedAt - b.usedAt || a.at - b.at);
  const history = () => items().filter((one) => isReady(one) && one.id !== state.current).length;
  const used = () => items().reduce((sum, one) => sum + one.bytes, 0);
  const removed: string[] = [];
  for (const one of victims) {
    if (history() <= state.limits.history && (!state.limits.maxBytes || used() <= state.limits.maxBytes)) break;
    remove(one.id);
    removed.push(one.name);
  }
  return removed;
}

/** 새 배경의 폴더를 먼저 잡는다(올리는 동안은 기록에 없어 단계가 시작되지 않는다. 끊기면 삭제하고, 봇이 꺼지면 다음에 읽을 때 삭제한다) */
function reserve(): string {
  // 처음 읽을 때 목록에 없는 폴더를 삭제하므로 먼저 읽어 둔다
  loaded();
  const id = newId();
  fs.mkdirSync(folderOf(id), { recursive: true });
  return id;
}

/** 새 배경의 기록(폴더가 없으면 만든다). 종류는 다운로드 단계가 원본을 읽고 다시 정한다 */
function create(fields: { kind: Kind; from: From; name: string; link?: string; id?: string }): Stored {
  const one: Stored = {
    id: fields.id ?? newId(),
    kind: fields.kind,
    from: fields.from,
    name: fields.name,
    link: fields.link ?? null,
    at: Date.now(),
    usedAt: 0,
    appliedAt: 0,
    bytes: 0,
    width: 0,
    height: 0,
    duration: 0,
    fps: 0,
    edit: null,
    position: { x: 50, y: 50 },
    stages: stagesOf(fields.kind, fields.from),
    done: [],
    stage: null,
    resumed: false,
    problem: null,
    strip: null,
    estimate: null,
    media: { stills: [], color: null, scenes: [], rungs: {} },
  };
  // 처음 읽을 때 목록에 없는 폴더를 삭제하므로 먼저 읽고 폴더를 만든다
  const index = loaded();
  fs.mkdirSync(folderOf(one.id), { recursive: true });
  index.items.unshift(one);
  return one;
}

/** 폴더의 파일 크기 합 */
function folderBytes(id: string): number {
  let sum = 0;
  const walk = (at: string) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const file = path.join(at, entry.name);
      if (entry.isDirectory()) walk(file);
      else sum += fs.statSync(file).size;
    }
  };
  try {
    walk(folderOf(id));
  } catch (error) {
    // 폴더가 없다
    if (codeOf(error) !== "ENOENT") log.warn(L.dashboard.backgroundFolderSizeFailed({ id, error: messageOf(error) }));
  }
  return sum;
}

/** 배경이 어느 처리 상태에 있는가. running은 단계가 도는 중인가 */
function phaseOf(one: Stored, running: boolean): LoginBackgroundPhase {
  if (one.problem !== null) return "failed";
  if (one.edit === null) return LOGIN_BG_BEFORE_EDIT.every((stage) => !one.stages.includes(stage) || one.done.includes(stage)) ? "editing" : "preparing";
  if (isReady(one)) return "ready";
  const next = nextStage(one);
  return !running && next !== null && LOGIN_BG_ENCODE_STAGES.includes(next) ? "queued" : "encoding";
}

/** 로그인 화면에 걸 수 있는 것 */
function showsOf(one: Stored | null): LoginBackgroundShows {
  if (!one || !canShow(one)) return "none";
  if (isReady(one)) return "full";
  return one.done.includes("h264") ? "partial" : "thumb";
}

const freeBytes = () => {
  fs.mkdirSync(dir, { recursive: true });
  return freeBytesOf(dir) ?? 0;
};
/** 저장 위치에 더 써도 되는 크기(남겨 둘 여유를 뺀다) */
const room = () => {
  fs.mkdirSync(dir, { recursive: true });
  return roomIn(dir);
};

/** 기록을 통째로 바꾼다(백업 불러오기: 새 배경의 폴더는 이미 풀어 두었다). 옛 배경의 폴더는 삭제한다 */
function replace(next: Index) {
  const old = items().map((one) => one.id);
  index = next;
  save();
  const kept = new Set(next.items.map((one) => one.id));
  for (const id of old) if (!kept.has(id)) removeFolder(id);
}

/** 테스트: 다른 폴더를 쓰고 읽은 기록을 버린다 */
function _useDir(folder: string) {
  dir = folder;
  index = null;
}

export { loaded, save, clearLost, items, find, folderOf, sourceOf, folderBytes, isReady, canShow, nextStage, previousId, show, showIfLatest, remove, enforceLimits, reserve, create, replace, removeFolder, phaseOf, showsOf, stagesOf, freeBytes, room, isStored, optionsFrom, limitsFrom, cleanName, newId, NAME_MAX, LINK_MAX, _useDir };
export type { Stored, Estimate, Media, Index };
