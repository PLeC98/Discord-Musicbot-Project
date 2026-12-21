// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버 배치 조작의 화면 쪽 입구. 메뉴와 끌기가 같은 조작을 지나 스토어의 저장 줄에 세우고, 옮긴 뒤 포커스를 둘 항목과 화면 낭독기가 읽을 결과를 돌려준다

import { arrange, applyDrop, dissolve, editFolder, isFolder, LAYOUT_LIMITS, newFolderId, settle, step, stepsOf, takeOut, addToFolder, wrap, type DropIntent, type FolderColor, type LayoutFolder, type LayoutItem, type Step } from "../../../src/rules/guild-layout.ts";
import type { GuildRow } from "../../../src/dashboard/contract/guilds.ts";
import { useGuildsStore } from "../stores/guilds.ts";
import { text } from "../text/index.ts";

/** 조작의 결과. focus: 포커스를 둘 항목(서버 ID 또는 폴더 ID), said: 읽어 줄 문장, made: 새로 만든 폴더 */
type Outcome = { focus: string; said: string; made: string | null };

const T = () => text.servers.layout;

/** 폴더 이름. 정하지 않았으면 안의 서버 이름 앞 셋 */
function folderNameOf(folder: Pick<LayoutFolder, "name" | "guilds">, names: Map<string, string>) {
  return folder.name || T().unnamed(folder.guilds.flatMap((id) => names.get(id) ?? []).slice(0, 3));
}

function useGuildLayoutOps() {
  const store = useGuildsStore();
  const names = () => new Map(store.guilds.map((row) => [row.id, row.name]));
  // 조작은 보이는 서버를 모두 들인 배치 위에서 한다(스토어의 apply 와 같은 모양)
  const view = (): LayoutItem[] =>
    settle(
      store.layout ?? [],
      store.guilds.map((row) => row.id),
    );
  const folderOf = (items: LayoutItem[], id: string) => items.find((one): one is LayoutFolder => isFolder(one) && one.folder === id) ?? null;
  const parentOf = (items: LayoutItem[], key: string) => items.find((one): one is LayoutFolder => isFolder(one) && one.guilds.includes(key)) ?? null;

  function nameOf(key: string, items = view()) {
    const folder = folderOf(items, key);
    return folder ? folderNameOf(folder, names()) : (names().get(key) ?? "");
  }

  // 읽어 주는 결과 속 이름. 폴더는 "~ 폴더"로 불러 서버 이름 나열과 구별한다
  const saidName = (key: string, items: LayoutItem[]) => (folderOf(items, key) ? T().called(nameOf(key, items)) : nameOf(key, items));

  // 옮긴 자리를 화면에 보이는 순서(보이는 항목만) 기준으로 알린다. 들어간 폴더는 옮기기 전 이름으로 부른다(이름 없는 폴더는 옮긴 뒤 이름에 옮긴 서버가 들어간다)
  function placeSaid(key: string, before: LayoutItem[]) {
    const items = view();
    const entries = arrange(store.guilds, items);
    const parent = parentOf(items, key);
    const list: Array<{ key: string; name: string }> = parent ? ((entries.find((one) => one.kind === "folder" && one.folder.folder === parent.folder) as { rows: GuildRow[] } | undefined)?.rows.map((row) => ({ key: row.id, name: row.name })) ?? []) : entries.map((one) => (one.kind === "guild" ? { key: one.row.id, name: one.row.name } : { key: one.folder.folder, name: T().called(folderNameOf(one.folder, names())) }));
    const at = list.findIndex((one) => one.key === key);
    return T().moved(saidName(key, items), list[at - 1]?.name ?? null, list[at + 1]?.name ?? null, parent ? folderNameOf(folderOf(before, parent.folder) ?? parent, names()) : null);
  }

  // 닫힌 폴더 안이면 그 폴더 칸에 포커스한다
  const focusOf = (key: string) => parentOf(view(), key)?.folder ?? key;

  function moved(key: string, op: (items: LayoutItem[]) => LayoutItem[]): Outcome {
    const before = view();
    store.apply(op);
    return { focus: key, said: placeSaid(key, before), made: null };
  }

  /** 끌어 놓았다 */
  function drop(key: string, intent: DropIntent): Outcome {
    const id = newFolderId();
    const before = view();
    store.apply((items) => applyDrop(items, key, intent, id));
    const after = view();
    const made = folderOf(after, id);
    if (made) return { focus: id, said: T().made(made.guilds.map((one) => names().get(one) ?? "")), made: id };
    if ("combine" in intent && folderOf(before, intent.combine)) {
      return { focus: intent.combine, said: T().moved(nameOf(key, after), null, null, nameOf(intent.combine, before)), made: null };
    }
    return { focus: key, said: placeSaid(key, before), made: null };
  }

  /** 메뉴의 항목들이 쓸 지금 상태 */
  function menuState(key: string) {
    const items = view();
    const folder = folderOf(items, key);
    const parent = parentOf(items, key);
    // 폴더는 폴더에 넣지 않는다
    const folders = folder ? [] : items.filter((one): one is LayoutFolder => isFolder(one) && one.folder !== parent?.folder);
    return { folder, parent, folders, steps: stepsOf(items, key), canWrap: !folder && !parent && items.filter(isFolder).length < LAYOUT_LIMITS.folders, folderName: (one: LayoutFolder) => folderNameOf(one, names()), name: nameOf(key, items) };
  }

  return {
    nameOf,
    menuState,
    drop,
    step: (key: string, how: Step) => moved(key, (items) => step(items, key, how)),
    toFolder: (key: string, folderId: string) => ({ ...moved(key, (items) => addToFolder(items, key, folderId)), focus: folderId }),
    takeOut: (key: string) => moved(key, (items) => takeOut(items, key)),
    wrap(key: string): Outcome {
      const id = newFolderId();
      store.apply((items) => wrap(items, key, id));
      return { focus: id, said: T().made([names().get(key) ?? ""]), made: id };
    },
    dissolve(folderId: string): Outcome {
      const items = view();
      const name = nameOf(folderId, items);
      const first = folderOf(items, folderId)?.guilds.find((id) => names().has(id)) ?? folderId;
      store.apply((all) => dissolve(all, folderId));
      return { focus: first, said: T().dissolved(name), made: null };
    },
    edit(folderId: string, change: { name: string; color: FolderColor | null }): Outcome {
      store.apply((items) => editFolder(items, folderId, change));
      return { focus: folderId, said: T().edited(nameOf(folderId)), made: null };
    },
    focusOf,
  };
}

export { useGuildLayoutOps, folderNameOf };
export type { Outcome };
