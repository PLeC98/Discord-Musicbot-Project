// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 사람마다 정하는 서버 배치(사이드바, 서버 목록의 순서와 폴더). 저장소, 요청 검사, 화면이 같은 규칙을 쓴다.
// 조작은 화면의 번호가 아니라 ID 로 가리키고, 화면에 없는 ID(봇이 나간 서버, 목록을 받지 못한 동안의 서버)는 제자리에 둔다

import { isSnowflake } from "./snowflake.ts";

/** 폴더 색의 이름. 실제 색은 화면의 고정 색(밝기마다 따로)이고, null 은 테마 색 */
const FOLDER_COLORS = ["red", "orange", "amber", "lime", "green", "teal", "cyan", "blue", "indigo", "violet", "pink", "brown"] as const;
type FolderColor = (typeof FOLDER_COLORS)[number];

type LayoutFolder = { folder: string; name: string; color: FolderColor | null; guilds: string[] };
/** 서버 ID 또는 폴더 */
type LayoutItem = string | LayoutFolder;
/** rev: 저장마다 1씩 오른다(낡은 탭이 새 배치를 덮어쓰지 않게). 정한 적 없으면 0 */
type GuildLayout = { rev: number; items: LayoutItem[] };

const LAYOUT_LIMITS = {
  /** 폴더 안팎을 합친 서버 ID 수(디스코드 가입 상한 200 에 여유) */
  guilds: 300,
  folders: 50,
  /** 폴더 이름(코드 포인트) */
  name: 32,
};

/** 화면이 그리는 차례 하나. 폴더의 rows 는 받은 목록에 있는 서버만 */
type ArrangedEntry<R> = { kind: "guild"; row: R } | { kind: "folder"; folder: LayoutFolder; rows: R[] };

/**
 * 끌기, 메뉴가 고른 놓을 자리. insert: key(서버 ID 또는 폴더 ID)의 앞, 뒤. into 가 있으면 그 폴더 안의 key 앞, 뒤(key 가 그 폴더에 없으면 끝).
 * combine: 그 서버에 겹쳐 새 폴더, 그 폴더면 끝에 넣기
 */
type DropIntent = { insert: { key: string; side: "before" | "after"; into: string | null } } | { combine: string };

const FOLDER_ID = /^[A-Za-z0-9]{12}$/;
const isFolderId = (value: unknown): value is string => typeof value === "string" && FOLDER_ID.test(value);
const isFolder = (item: LayoutItem): item is LayoutFolder => typeof item !== "string";
const keyOf = (item: LayoutItem) => (isFolder(item) ? item.folder : item);
const idsOf = (items: LayoutItem[]) => items.flatMap((one) => (isFolder(one) ? one.guilds : [one]));
const clone = (items: LayoutItem[]): LayoutItem[] => items.map((one) => (isFolder(one) ? { ...one, guilds: [...one.guilds] } : one));
const byId = (a: string, b: string) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0);

const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** 새 폴더 ID(영숫자 12자). bytes 는 무작위 바이트를 채우는 함수 */
function newFolderId(bytes: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  let out = "";
  // 248(62의 배수) 이상은 버려 글자마다 같은 확률이 되게
  while (out.length < 12) for (const n of bytes(16)) if (n < 248 && out.length < 12) out += ABC[n % 62];
  return out;
}

// 제어 문자와 양방향 제어 문자(화면에서 글자 차례를 뒤집는다)
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** 폴더 이름을 고른다: 제어 문자를 빼고 앞뒤 공백을 걷고 상한(코드 포인트)까지 */
function cleanName(name: string): string {
  return [...name.replace(UNSAFE, "").trim()].slice(0, LAYOUT_LIMITS.name).join("").trim();
}

/**
 * 받은 값이 배치 모양인지 본다(저장소의 필드 검증과 요청 검사가 같이 쓴다). 맞으면 고르기 전의 배치를 새로 만들어 반환하고(모르는 칸은 버린다), 틀리면 null.
 * 서버 ID 개수는 고르기 전에 폴더 안팎을 합쳐 센다(같은 ID 수천 개도 상한에 걸린다)
 */
function checkLayout(value: unknown): GuildLayout | null {
  if (!value || typeof value !== "object") return null;
  const { rev, items } = value as { rev?: unknown; items?: unknown };
  if (!Number.isSafeInteger(rev) || (rev as number) < 0 || !Array.isArray(items)) return null;
  const out: LayoutItem[] = [];
  const folders = new Set<string>();
  let guilds = 0;
  for (const one of items as unknown[]) {
    const item = itemOf(one);
    if (item === null || (isFolder(item) && folders.has(item.folder))) return null;
    if (isFolder(item)) folders.add(item.folder);
    guilds += isFolder(item) ? item.guilds.length : 1;
    if (guilds > LAYOUT_LIMITS.guilds || folders.size > LAYOUT_LIMITS.folders) return null;
    out.push(item);
  }
  return { rev: rev as number, items: out };
}

const itemOf = (value: unknown): LayoutItem | null => (typeof value === "string" ? (isSnowflake(value) ? value : null) : folderOf(value));

// 폴더 하나의 모양. 맞으면 새로 만든 폴더, 틀리면 null
function folderOf(value: unknown): LayoutFolder | null {
  if (!value || typeof value !== "object") return null;
  const { folder, name, color, guilds } = value as Record<string, unknown>;
  if (!isFolderId(folder) || typeof name !== "string" || [...name].length > LAYOUT_LIMITS.name) return null;
  if (color !== null && !FOLDER_COLORS.includes(color as FolderColor)) return null;
  if (!Array.isArray(guilds) || !guilds.every(isSnowflake)) return null;
  return { folder, name, color: color as FolderColor | null, guilds: [...(guilds as string[])] };
}

/** 고르기: 같은 서버 ID 는 처음 것만, 빈 폴더는 지우고, 이름을 고른다. 서버 하나짜리 폴더는 둔다(사용자가 만든 것이다) */
function normalize(items: LayoutItem[]): LayoutItem[] {
  const seen = new Set<string>();
  const first = (id: string) => !seen.has(id) && Boolean(seen.add(id));
  const out: LayoutItem[] = [];
  for (const one of items) {
    if (!isFolder(one)) {
      if (first(one)) out.push(one);
      continue;
    }
    const guilds = one.guilds.filter(first);
    if (guilds.length) out.push({ folder: one.folder, name: cleanName(one.name), color: one.color, guilds });
  }
  return out;
}

/**
 * 들이기: 보이는 서버(rowIds) 중 배치에 없는 것을 맨 위에 서버 ID 순으로 넣는다(디스코드처럼 새로 든 서버가 위). 펼친 차례와 저장된 차례가 같아진다.
 * 조작 앞에 부른다. 배치에 있고 보이지 않는 ID 는 그대로 둔다
 */
function settle(items: LayoutItem[], rowIds: string[]): LayoutItem[] {
  const placed = new Set(idsOf(items));
  const fresh = [...new Set(rowIds.filter((id) => !placed.has(id)))].sort(byId);
  return [...fresh, ...clone(items)];
}

/** 펼치기: 받은 서버 목록을 배치 차례로. 배치가 없으면 서버 ID 순, 목록에 없는 ID 는 건너뛰고 안의 서버가 모두 없는 폴더도 건너뛴다 */
function arrange<R extends { id: string }>(rows: R[], items: LayoutItem[] | null): Array<ArrangedEntry<R>> {
  const rowOf = new Map(rows.map((row) => [row.id, row]));
  const out: Array<ArrangedEntry<R>> = [];
  for (const one of settle(items ?? [], [...rowOf.keys()])) {
    if (!isFolder(one)) {
      const row = rowOf.get(one);
      if (row) out.push({ kind: "guild", row });
      continue;
    }
    const inside = one.guilds.flatMap((id) => rowOf.get(id) ?? []);
    if (inside.length) out.push({ kind: "folder", folder: one, rows: inside });
  }
  return out;
}

// 항목을 꺼낸다(서버면 폴더 안에서도). 꺼낸 것과 남은 배치(복사본)
function take(items: LayoutItem[], key: string): { taken: LayoutItem | null; rest: LayoutItem[] } {
  let taken: LayoutItem | null = null;
  const rest = clone(items).flatMap((one): LayoutItem[] => {
    if (keyOf(one) === key) {
      taken = one;
      return [];
    }
    if (isFolder(one) && one.guilds.includes(key)) {
      taken = key;
      one.guilds = one.guilds.filter((id) => id !== key);
    }
    return [one];
  });
  return { taken, rest };
}

const folderIn = (items: LayoutItem[], id: string) => items.find((one): one is LayoutFolder => isFolder(one) && one.folder === id);

/** key 를 target(맨 바깥 항목)의 앞, 뒤로. into 면 그 폴더 안의 target 앞, 뒤(target 이 그 안에 없으면 끝). 폴더는 폴더 안에 넣지 않는다. 대상이 없으면 그대로 */
function moveTo(items: LayoutItem[], key: string, target: string, side: "before" | "after", into: string | null = null): LayoutItem[] {
  if (key === target) return items;
  const { taken, rest } = take(items, key);
  if (taken === null) return items;
  if (into !== null) {
    const folder = folderIn(rest, into);
    if (!folder || isFolder(taken)) return items;
    const at = folder.guilds.indexOf(target);
    folder.guilds.splice(at < 0 ? folder.guilds.length : side === "before" ? at : at + 1, 0, taken);
    return normalize(rest);
  }
  const at = rest.findIndex((one) => keyOf(one) === target);
  if (at < 0) return items;
  rest.splice(side === "before" ? at : at + 1, 0, taken);
  return normalize(rest);
}

type Step = "top" | "up" | "down" | "bottom";

/** 한 칸, 끝까지 옮기기(메뉴). 폴더 안 서버는 그 폴더 안에서, 나머지는 맨 바깥 차례에서 */
function step(items: LayoutItem[], key: string, how: Step): LayoutItem[] {
  const next = clone(items);
  const parent = next.find((one): one is LayoutFolder => isFolder(one) && one.guilds.includes(key));
  const list: LayoutItem[] = parent ? parent.guilds : next;
  const at = list.findIndex((one) => keyOf(one) === key);
  if (at < 0) return items;
  const [one] = list.splice(at, 1);
  const to = how === "top" ? 0 : how === "bottom" ? list.length : how === "up" ? Math.max(0, at - 1) : Math.min(list.length, at + 1);
  list.splice(to, 0, one!);
  return next;
}

/** 옮길 수 있는 방향(메뉴에서 끝에 있는 항목의 "위로" 등을 막는다) */
function stepsOf(items: LayoutItem[], key: string): { up: boolean; down: boolean } {
  const parent = items.find((one): one is LayoutFolder => isFolder(one) && one.guilds.includes(key));
  const list: LayoutItem[] = parent ? parent.guilds : items;
  const at = list.findIndex((one) => keyOf(one) === key);
  return { up: at > 0, down: at >= 0 && at < list.length - 1 };
}

const folderCount = (items: LayoutItem[]) => items.filter(isFolder).length;

/** 서버 key 를 서버 target 에 겹쳐 새 폴더(id). 새 폴더는 target 자리에. 폴더 상한이거나 대상이 맨 바깥 서버가 아니면 그대로 */
function combine(items: LayoutItem[], key: string, target: string, id: string): LayoutItem[] {
  if (key === target || folderCount(items) >= LAYOUT_LIMITS.folders) return items;
  const { taken, rest } = take(items, key);
  if (taken === null || isFolder(taken)) return items;
  const at = rest.findIndex((one) => one === target);
  if (at < 0) return items;
  rest.splice(at, 1, { folder: id, name: "", color: null, guilds: [target, taken] });
  return normalize(rest);
}

/** 서버 key 를 그 자리에서 새 폴더(id)로 감싼다(메뉴의 "새 폴더") */
function wrap(items: LayoutItem[], key: string, id: string): LayoutItem[] {
  if (folderCount(items) >= LAYOUT_LIMITS.folders) return items;
  const at = items.findIndex((one) => one === key);
  if (at < 0) return items;
  const next = clone(items);
  next.splice(at, 1, { folder: id, name: "", color: null, guilds: [key] });
  return next;
}

/** 서버 key 를 폴더 끝에 */
function addToFolder(items: LayoutItem[], key: string, folderId: string): LayoutItem[] {
  return moveTo(items, key, "", "after", folderId);
}

/** 서버를 폴더에서 빼 폴더 바로 뒤에 */
function takeOut(items: LayoutItem[], key: string): LayoutItem[] {
  const parent = items.find((one): one is LayoutFolder => isFolder(one) && one.guilds.includes(key));
  if (!parent) return items;
  const { rest } = take(items, key);
  const at = rest.findIndex((one) => keyOf(one) === parent.folder);
  rest.splice(at < 0 ? rest.length : at + 1, 0, key);
  return normalize(rest);
}

/** 폴더를 풀어 안의 서버를 그 자리에 */
function dissolve(items: LayoutItem[], folderId: string): LayoutItem[] {
  return normalize(items.flatMap((one) => (isFolder(one) && one.folder === folderId ? one.guilds : [one])));
}

/** 폴더 이름과 색. 이름은 고른다 */
function editFolder(items: LayoutItem[], folderId: string, { name, color }: { name: string; color: FolderColor | null }): LayoutItem[] {
  return items.map((one) => (isFolder(one) && one.folder === folderId ? { ...one, name: cleanName(name), color, guilds: [...one.guilds] } : one));
}

/** 끌기 의도를 적용한다. id: 새 폴더를 만들 때 쓸 ID */
function applyDrop(items: LayoutItem[], key: string, intent: DropIntent, id: string): LayoutItem[] {
  if ("combine" in intent) return folderIn(items, intent.combine) ? addToFolder(items, key, intent.combine) : combine(items, key, intent.combine, id);
  const { key: target, side, into } = intent.insert;
  return moveTo(items, key, target, side, into);
}

export { FOLDER_COLORS, LAYOUT_LIMITS, isFolder, isFolderId, keyOf, idsOf, newFolderId, cleanName, checkLayout, normalize, settle, arrange, moveTo, step, stepsOf, combine, wrap, addToFolder, takeOut, dissolve, editFolder, applyDrop };
export type { FolderColor, LayoutFolder, LayoutItem, GuildLayout, ArrangedEntry, DropIntent, Step };
