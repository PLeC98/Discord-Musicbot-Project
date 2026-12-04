// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 파비콘. 운영자가 패널에서 크기 슬롯마다 올린 이미지를 봇의 실행 상태 폴더(database/dashboard/favicon)에 두고 낸다.
// 올린 파일은 sharp로 다시 만든다: 슬롯 크기의 png와 보관본 png. svg도 그린 png로만 둔다(꾸민 svg, 메타데이터가 그대로 나가지 않게).
// 슬롯마다 기록을 FAVICON_HISTORY 개까지 남겨 다시 올리지 않고 교체한다. 목록(index.json)은 이미지와 한 폴더라 백업, 불러오기에서 함께 움직인다.
// 그 크기를 낼 때: 그 슬롯의 지금 이미지 > 배율로 가장 가까운 슬롯의 보관본을 줄이거나 늘림 > 봇 프로필 이미지를 줄임

import crypto from "crypto";
import fs from "fs";
import path from "path";
import sharp from "sharp";
import logger from "../infra/log/logger.ts";
import { PROJECT } from "../infra/project-paths.ts";
import { repeatingFailure } from "../infra/repeating-failure.ts";
import { codedError, codeOf, messageOf } from "../rules/error-kind.ts";
import { dropOrphans, keepLost, removeLost } from "./lost-files.ts";
import { FAVICON_HISTORY, FAVICON_MIN_SIDE, FAVICON_RESERVE_SIDE, FAVICON_SIZES, type FaviconImage, type FaviconSlot, type FaviconSlots } from "./contract/appearance.ts";
import type { Code, Params } from "../rules/problems.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "dashboard" });

let dir = path.join(PROJECT.dashboardData, "favicon");
const INDEX = "index.json";
/** 래스터로 받는 형식 */
const RASTERS = ["png", "webp", "jpeg"];
/** 이미지 id(파일 이름에 그대로 쓴다) */
const ID = /^[a-z0-9]{8,24}$/;
/** 이 폴더에서 봇이 쓰는 파일: 목록, 슬롯 크기 png, 보관본 png */
const FILE = /^(index\.json|[a-z0-9]{8,24}(\.reserve)?\.png)$/;

/** 저장한 이미지 하나. reserveSide는 보관본의 변 */
type Stored = FaviconImage & { reserveSide: number };
/** 슬롯 하나: 새것부터의 기록과 지금 쓰는 이미지 */
type Slot = { current: string | null; history: Stored[] };
/** index.json의 형식(슬롯 크기 → 슬롯) */
type Index = { slots: Record<string, Slot> };
/** 파비콘 업로드 결과: 성공, 또는 거절(문제 코드, 그 값) */
type Added = { ok: true } | { ok: false; code: Code; params?: Params };
type Refused = Extract<Added, { ok: false }>;

let slots: Map<number, Slot> | null = null;
/** 바뀔 때마다 오른다. 화면이 파비콘 주소에 붙여 열린 탭의 아이콘을 교체한다 */
let version = Date.now();
const renders = new Map<string, Buffer>();
let avatar: { url: string; input: Buffer | null; at: number } | null = null;
const avatarFailure = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.dashboard.faviconAvatarDownload());

const refused = (code: Code, params?: Params): Refused => ({ ok: false, code, params });
const pngOf = (id: string) => path.join(dir, `${id}.png`);
const reserveOf = (id: string) => path.join(dir, `${id}.reserve.png`);
const newId = () => `${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`;
const isNum = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** 쓰다 끊겨도 반쪽 파일이 남지 않게 옆에 쓰고 교체한다 */
function writeAtomic(file: string, data: Buffer | string) {
  fs.writeFileSync(`${file}.tmp`, data);
  fs.renameSync(`${file}.tmp`, file);
}

/** 기록 한 줄이 쓸 만한 형식인지(index.json은 사람이 건드리지 않지만 불러오기는 남이 준 파일이다) */
function isStored(value: unknown): value is Stored {
  const one = value as Partial<Stored> | null;
  return !!one && typeof one.id === "string" && ID.test(one.id) && isNum(one.bytes) && isNum(one.width) && isNum(one.height) && typeof one.vector === "boolean" && isNum(one.at) && isNum(one.reserveSide) && one.reserveSide > 0 && one.reserveSide <= FAVICON_RESERVE_SIDE;
}

/** index.json을 슬롯으로 읽는다. 모르는 크기, 형식이 틀린 줄은 버리고, 기록은 FAVICON_HISTORY 개까지, 지금 이미지가 기록에 없으면 빈 슬롯. has: 그 id의 파일이 다 있는지 */
function slotsFrom(raw: unknown, has: (id: string) => boolean): Map<number, Slot> {
  const table = (raw as Partial<Index> | null)?.slots;
  return new Map(
    FAVICON_SIZES.map((size) => {
      const one = table && typeof table === "object" ? (table as Record<string, Partial<Slot>>)[String(size)] : undefined;
      const history = (Array.isArray(one?.history) ? one.history : [])
        .filter(isStored)
        .filter((image) => has(image.id))
        .slice(0, FAVICON_HISTORY);
      const current = history.some((image) => image.id === one?.current) ? (one!.current as string) : null;
      return [size, { current, history }];
    }),
  );
}

const indexOf = (map: Map<number, Slot>): Index => ({ slots: Object.fromEntries([...map].map(([size, slot]) => [String(size), slot])) });

// index.json을 마지막으로 읽을 때 파일을 읽지 못했다
let unread = false;

/** 슬롯들. 처음 호출할 때 폴더에서 읽고(목록에 없는 파일은 치운다), 그 뒤로는 바꿀 때 같이 고친다(사람이 건드리지 않는 위치라) */
function loaded(): Map<number, Slot> {
  if (slots) return slots;
  const names = namesIn();
  const { state, raw } = names ? readRaw() : { state: "unread" as const, raw: null };
  const present = new Set(names ?? []);
  const read = slotsFrom(raw, (id) => present.has(`${id}.png`) && present.has(`${id}.reserve.png`));
  // 파일을 읽지 못했으면 기억하지 않는다(다음 호출에 다시 읽고, 그동안 저장은 예외를 던진다)
  unread = state === "unread";
  if (state === "unread" || !names) return read;
  slots = read;
  tidy(state, raw, names);
  return slots;
}

// 폴더의 파일 이름. 폴더를 읽지 못하면 null(빈 폴더로 보면 목록의 기록이 모두 빠진 채 저장된다)
function namesIn(): string[] | null {
  try {
    return fs.readdirSync(dir);
  } catch (error) {
    // 아직 하나도 올리지 않았다
    if (codeOf(error) === "ENOENT") return [];
    log.warn(L.dashboard.faviconPathReadFailed({ error: messageOf(error) }));
    return null;
  }
}

// 슬롯마다 기록(history)이 배열인가
const isTable = (slots: unknown) => typeof slots === "object" && slots !== null && !Array.isArray(slots) && Object.values(slots).every((one: Partial<Slot> | null) => Array.isArray(one?.history));

// index.json. ok(읽음), none(없음), broken(형식이 깨짐), unread(파일을 읽지 못함)
function readRaw(): { state: "ok" | "none" | "broken" | "unread"; raw: unknown } {
  let text: string;
  try {
    text = fs.readFileSync(path.join(dir, INDEX), "utf8");
  } catch (error) {
    if (codeOf(error) === "ENOENT") return { state: "none", raw: null };
    log.warn(L.dashboard.faviconListUnread({ file: INDEX, error: messageOf(error) }));
    return { state: "unread", raw: null };
  }
  try {
    const raw = JSON.parse(text) as Partial<Index> | null;
    if (isTable(raw?.slots)) return { state: "ok", raw };
    log.warn(L.dashboard.faviconListBroken({ file: INDEX, error: "slots" }));
    return { state: "broken", raw: null };
  } catch (error) {
    log.warn(L.dashboard.faviconListBroken({ file: INDEX, error: messageOf(error) }));
    return { state: "broken", raw: null };
  }
}

// 목록에 없는 파일을 치운다. 목록을 믿을 수 있고 목록에 이름도 없는 것만 삭제하고, 그 밖은 lost/로 옮긴다
function tidy(state: "ok" | "none" | "broken", raw: unknown, names: string[]) {
  const kept = new Set([INDEX, ...[...slots!.values()].flatMap((slot) => slot.history.flatMap((one) => [`${one.id}.png`, `${one.id}.reserve.png`]))]);
  const orphans = names.filter((name) => FILE.test(name) && !kept.has(name));
  const named = namedIn(raw);
  const lost = orphans.filter((name) => state !== "ok" || named.has(name.split(".")[0]));
  keepLost({ dir, index: INDEX, state, lost });
  dropOrphans(
    dir,
    orphans.filter((name) => !lost.includes(name)),
  );
}

// 목록에 이름이 나오는 이미지의 id(형식 검사에서 떨어진 기록, 모르는 크기의 기록까지)
function namedIn(raw: unknown): Set<string> {
  const table = (raw as Partial<Index> | null)?.slots ?? {};
  const rows = Object.values(table).flatMap((one: Partial<Slot> | null) => (Array.isArray(one?.history) ? (one.history as unknown[]) : []));
  return new Set(rows.map((row) => String((row as { id?: unknown } | null)?.id)));
}

function save(map: Map<number, Slot>) {
  if (unread) throw codedError("EBUSY", L.dashboard.faviconListUnsaved());
  fs.mkdirSync(dir, { recursive: true });
  writeAtomic(path.join(dir, INDEX), `${JSON.stringify(indexOf(map), null, 2)}\n`);
}

function changed() {
  version = Date.now();
  renders.clear();
}

const slotOf = (size: number) => loaded().get(size)!;
const currentOf = (size: number) => {
  const slot = slotOf(size);
  return slot.history.find((one) => one.id === slot.current) ?? null;
};

/** 받은 이미지를 본다(형식, 래스터는 정사각형, 변). 지나가면 그 크기의 png와 보관본을 그린다 */
async function inspect(raw: Buffer, size: number): Promise<{ ok: true; image: Stored; png: Buffer; reserve: Buffer } | Refused> {
  const meta = await sharp(raw)
    .metadata()
    // 읽을 수 없는 이미지는 사용자가 업로드한 입력이다. 요청이 bad-image로 거절된다
    .catch(() => null);
  if (!meta) return refused("bad-image");
  const vector = meta.format === "svg";
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (!vector && !RASTERS.includes(meta.format ?? "")) return refused("bad-image");
  if (!vector && width !== height) return refused("image-not-square");
  if (!vector && width < FAVICON_MIN_SIDE) return refused("image-too-small", { min: FAVICON_MIN_SIDE });
  // svg는 낼 크기에 맞는 해상도로 그린다(기본 72dpi로 그린 뒤 늘이면 흐리다). 정사각형이 아니면 잘라내지 않고 투명 여백으로 채운다
  const draw = (side: number) =>
    sharp(raw, vector ? { density: Math.max(72, Math.ceil((72 * side) / Math.max(1, Math.min(width, height)))) } : {})
      .resize(side, side, { fit: vector ? "contain" : "cover", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
  const reserveSide = vector ? FAVICON_RESERVE_SIDE : Math.min(width, FAVICON_RESERVE_SIDE);
  try {
    const [png, reserve] = await Promise.all([draw(size), draw(reserveSide)]);
    return { ok: true, image: { id: newId(), bytes: raw.length, width, height, vector, at: Date.now(), reserveSide }, png, reserve };
  } catch (error) {
    log.warn(L.dashboard.faviconConvertFailed({ format: meta.format, width, height, error: messageOf(error) }));
    return refused("bad-image");
  }
}

/** 그 크기에 이미지를 올린다(정사각형 png, webp, jpeg, 변 16 이상, 또는 svg). 기록 맨 앞에 두어 지금 이미지로 쓰고, 기록을 넘친 옛 이미지는 삭제한다 */
// go: 이미지를 검사하고 변환한 뒤, 파일을 쓰기 직전에 호출하는 확인 함수(대시보드: 그사이 세션이 끝났는지 확인). 예외를 던지면 쓰지 않는다
async function addFavicon(size: number, raw: Buffer, go?: () => void): Promise<Added> {
  const checked = await inspect(raw, size);
  if (!checked.ok) return checked;
  go?.();
  const { image, png, reserve } = checked;
  const map = loaded();
  const slot = map.get(size)!;
  fs.mkdirSync(dir, { recursive: true });
  writeAtomic(pngOf(image.id), png);
  writeAtomic(reserveOf(image.id), reserve);
  const history = [image, ...slot.history];
  map.set(size, { current: image.id, history: history.slice(0, FAVICON_HISTORY) });
  save(map);
  for (const old of history.slice(FAVICON_HISTORY)) dropFiles(old.id);
  changed();
  return { ok: true };
}

function dropFiles(id: string) {
  fs.rmSync(pngOf(id), { force: true });
  fs.rmSync(reserveOf(id), { force: true });
}

/** 기록의 이미지로 교체한다. 기록에 없으면 false */
function useFavicon(size: number, id: string): boolean {
  const map = loaded();
  const slot = map.get(size)!;
  if (!slot.history.some((one) => one.id === id)) return false;
  map.set(size, { ...slot, current: id });
  save(map);
  changed();
  return true;
}

/** 슬롯을 비운다(기록은 남긴다). 비어 있었으면 false */
function clearFavicon(size: number): boolean {
  const map = loaded();
  const slot = map.get(size)!;
  if (!slot.current) return false;
  map.set(size, { ...slot, current: null });
  save(map);
  changed();
  return true;
}

/** 기록에서 삭제한다(지금 쓰는 이미지면 슬롯도 빈다). 기록에 없으면 false */
function removeFavicon(size: number, id: string): boolean {
  const map = loaded();
  const slot = map.get(size)!;
  const gone = slot.history.find((one) => one.id === id);
  if (!gone) return false;
  map.set(size, { current: slot.current === gone.id ? null : slot.current, history: slot.history.filter((one) => one.id !== gone.id) });
  save(map);
  dropFiles(gone.id);
  changed();
  return true;
}

// 빈 슬롯이 빌려 쓸 슬롯: 지금 이미지가 있는 슬롯 중 차이가 아니라 배율로 가장 가까운 것. 같으면 큰 쪽(줄이는 편이 덜 흐리다)
function nearestSlot(size: number): number | null {
  const off = (side: number) => Math.abs(Math.log(side / size));
  let best: number | null = null;
  for (const side of FAVICON_SIZES) if (side !== size && currentOf(side) && (best === null || off(side) < off(best) || (off(side) === off(best) && side > best))) best = side;
  return best;
}

async function cached(key: string, make: () => Promise<Buffer>): Promise<Buffer> {
  const hit = renders.get(key);
  if (hit) return hit;
  const out = await make();
  renders.set(key, out);
  return out;
}

const resized = (input: Buffer, size: number) => sharp(input).resize(size, size, { fit: "cover" }).png().toBuffer();

/** 디스코드가 봇 프로필 이미지를 거절했을 때 다시 다운로드하기까지의 대기 시간(ms) */
const AVATAR_RETRY_MS = 10 * 60_000;

/** 봇 프로필 이미지(다운로드한 것을 기억한다, 주소가 바뀌었거나 거절된 지 AVATAR_RETRY_MS가 지났으면 다시 다운로드한다). 없거나 다운로드하지 못하면 null */
async function avatarInput(url: string | null): Promise<Buffer | null> {
  if (!url) return null;
  if (avatar?.url === url && (avatar.input || Date.now() - avatar.at < AVATAR_RETRY_MS)) return avatar.input;
  let input: Buffer | null = null;
  const timeoutMs = 10_000;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) {
      input = Buffer.from(await res.arrayBuffer());
      avatarFailure.ok();
    } else avatarFailure.fail(L.net.httpStatus({ status: res.status }));
  } catch (error) {
    // 디스코드에 닿지 못했다: 기억하지 않고 다음 요청에서 다시 다운로드한다
    avatarFailure.fail(L.dashboard.avatarDownloadFailure({ url, timeoutMs, error: messageOf(error) }));
    return null;
  }
  avatar = { url, input, at: Date.now() };
  return input;
}

/** 그 크기의 파비콘(png). 그 슬롯의 이미지 > 가까운 슬롯의 보관본 > 봇 프로필 이미지(avatarUrl). 셋 다 없으면 null */
async function faviconPng(size: number, avatarUrl: string | null): Promise<Buffer | null> {
  const own = currentOf(size);
  if (own) return cached(`own:${own.id}`, async () => fs.readFileSync(pngOf(own.id)));
  const borrow = nearestSlot(size);
  if (borrow !== null) {
    const lent = currentOf(borrow)!;
    return cached(`reserve:${lent.id}:${size}`, async () => resized(fs.readFileSync(reserveOf(lent.id)), size));
  }
  const input = await avatarInput(avatarUrl);
  if (!input || !avatarUrl) return null;
  return cached(`avatar:${avatarUrl}:${size}`, () => resized(input, size));
}

/** 기록의 이미지를 슬롯 크기로(미리 보기). 없으면 null */
function previewPng(size: number, id: string): Buffer | null {
  const found = slotOf(size).history.find((one) => one.id === id);
  return found ? fs.readFileSync(pngOf(found.id)) : null;
}

/** 운영자 패널의 파비콘 상태. hasAvatar: 봇 프로필 이미지를 대신 쓸 수 있는지 */
function faviconSlots(hasAvatar: boolean): FaviconSlots {
  const list: FaviconSlot[] = FAVICON_SIZES.map((size) => {
    const slot = slotOf(size);
    const history = slot.history.map(({ id, bytes, width, height, vector, at }) => ({ id, bytes, width, height, vector, at }));
    const base = { size, current: slot.current, history, source: null, sourceSide: null };
    if (slot.current) return { ...base, from: "upload" };
    const borrow = nearestSlot(size);
    if (borrow !== null) return { ...base, from: "scaled", source: borrow, sourceSide: currentOf(borrow)!.reserveSide };
    return { ...base, from: hasAvatar ? "avatar" : "none" };
  });
  return { slots: list, version };
}

const faviconVersion = () => version;

// 내보내기, 불러오기

/** 저장한 파일들: index.json과 이미지마다 슬롯 크기 png, 보관본 png(이름은 저장된 그대로) */
function faviconFiles(): Array<{ name: string; data: Buffer }> {
  const map = loaded();
  const images = [...map.values()].flatMap((slot) => slot.history);
  return [{ name: INDEX, data: Buffer.from(`${JSON.stringify(indexOf(map), null, 2)}\n`) }, ...images.flatMap((one) => [`${one.id}.png`, `${one.id}.reserve.png`].map((name) => ({ name, data: fs.readFileSync(path.join(dir, name)) })))];
}

/** 검사를 지나 저장할 모양: 슬롯들과 파일(다시 만든 png) */
type Prepared = { slots: Map<number, Slot>; files: Map<string, Buffer> };
/** 불러온 파일들을 쓸 수 없는 이유: 목록이 없거나 읽을 수 없음, 목록에 있는 이미지 파일이 없음, 이미지가 망가졌거나 크기가 맞지 않음 */
type FaviconFault = "index" | "missing" | "broken";

/** 이미지 하나를 본다: png로 읽히고 정사각형 side인지. 지나가면 다시 만든 png(메타데이터를 남기지 않게) */
async function remade(data: Buffer | undefined, side: number): Promise<Buffer | "missing" | "broken"> {
  if (!data) return "missing";
  try {
    const meta = await sharp(data).metadata();
    if (meta.format !== "png" || meta.width !== side || meta.height !== side) return "broken";
    return await sharp(data).png().toBuffer();
  } catch {
    return "broken";
  }
}

/** 불러온 파일들(내보내기의 favicon/ 아래)을 본다. 목록의 이미지마다 두 파일이 있고 크기가 맞아야 한다. 지나가면 저장할 모양 */
async function checkFavicons(files: Array<{ name: string; data: Buffer }>): Promise<{ ok: true; prepared: Prepared } | { ok: false; faults: FaviconFault[] }> {
  const byName = new Map(files.map((one) => [one.name, one.data]));
  let raw: unknown;
  try {
    raw = JSON.parse(byName.get(INDEX)?.toString("utf8") ?? "");
  } catch {
    return { ok: false, faults: ["index"] };
  }
  const map = slotsFrom(raw, () => true);
  const out = new Map<string, Buffer>();
  const faults = new Set<FaviconFault>();
  for (const [size, slot] of map)
    for (const one of slot.history)
      for (const [name, side] of [[`${one.id}.png`, size] as const, [`${one.id}.reserve.png`, one.reserveSide] as const]) {
        const png = await remade(byName.get(name), side);
        if (typeof png === "string") faults.add(png);
        else out.set(name, png);
      }
  return faults.size ? { ok: false, faults: [...faults] } : { ok: true, prepared: { slots: map, files: out } };
}

/** 슬롯들을 불러온 것으로 통째 바꾼다(불러오기, 검사는 checkFavicons로 먼저) */
function replaceFavicons({ slots: next, files }: Prepared) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, data] of files) writeAtomic(path.join(dir, name), data);
  save(next);
  const kept = new Set([INDEX, ...files.keys()]);
  for (const name of fs.readdirSync(dir)) if (FILE.test(name) && !kept.has(name)) fs.rmSync(path.join(dir, name), { force: true });
  slots = next;
  changed();
}

/** 기록에 있는 파비콘 이미지 수(모든 슬롯의 합, 초기화 카드) */
function faviconCount(): number {
  return [...loaded().values()].reduce((sum, slot) => sum + slot.history.length, 0);
}

/** 파비콘을 모두 비운다(디스플레이 설정 초기화). 삭제한 이미지 수 */
function clearFavicons(): number {
  const removed = faviconCount();
  removeLost(dir);
  unread = false;
  replaceFavicons({ slots: slotsFrom(null, () => false), files: new Map() });
  return removed;
}

/** 테스트: 저장 폴더를 바꾸고 읽어 둔 것을 비운다 */
function _useDir(folder: string) {
  dir = folder;
  slots = null;
  unread = false;
  avatar = null;
  changed();
}

export { addFavicon, useFavicon, clearFavicon, removeFavicon, faviconPng, previewPng, faviconSlots, faviconVersion, faviconFiles, checkFavicons, replaceFavicons, faviconCount, clearFavicons, _useDir };
export type { Added, FaviconFault, Prepared };
