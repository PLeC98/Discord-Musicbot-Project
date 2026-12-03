// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 장르 설정 ↔ 편집 행. 편집 중에는 배열로 다룬다. 맵으로 두면 식별자를 고치는 순간 키가 바뀌어 입력이 튄다.
// 키가 식별자(name, 주소, 디스코드 버튼, AI의 {{genre}})이고 보여 줄 이름은 label(비우면 식별자를 보여 준다).
// 행은 원래 장르를 통째로 들고 있다가(kept) 화면이 고친 필드만 덮어 돌려보낸다. 화면에 필드가 없는 것을 빠뜨리면 저장이 삭제한다.
// 저장은 보낸 필드의 순서대로 파일을 고쳐 쓰므로 원래 필드의 순서도 지킨다(있던 필드는 제자리, 새로 입력한 필드는 끝에).
//
// 장르마다 덮어쓸 수 있는 필드는 최소, 최대 길이 둘이다. 비우면 그 필드를 빼서 전역 값을 쓴다(재생은 { ...defaults, ...장르 }로 합친다)

import { keysFrom } from "./row-keys.ts";

/** 소스 하나(장르 문서의 그대로). 필드는 소스 종류마다 다르다(schema/genre-sources의 SPEC). _key는 편집 중 행을 붙잡아 두는 번호 */
type SourceData = Record<string, unknown> & { type?: string; _key?: number };
/** 장르 하나(장르 문서의 그대로). 화면이 모르는 필드도 들고 있다가 그대로 돌려보낸다 */
type GenreData = Record<string, unknown> & { label?: string; emoji?: string; sources?: SourceData[]; minDurationSec?: number | null; maxDurationSec?: number | null };

/** 편집 행. key는 화면이 행을 붙잡아 두는 번호, name은 식별자, label은 보여 줄 이름 */
type GenreRow = {
  key: number;
  name: string;
  label: string;
  emoji: string;
  sources: SourceData[];
  minDurationSec: number | string | null;
  maxDurationSec: number | string | null;
  kept: GenreData;
};

let serial = 0;
const nextKey = () => ++serial;

/** 장르마다 덮어쓸 수 있는 필드(제외 키워드는 키워드 출처 필드가 덮어쓴다) */
const OVERRIDES = ["minDurationSec", "maxDurationSec"] as const;

/** before: 지금 행. 이름이 같은 장르(없으면 같은 자리)는 key를 물려받는다(저장, 되돌리기, utils/row-keys) */
const toRows = (genres: Record<string, GenreData> | null | undefined, before: GenreRow[] = []): GenreRow[] => {
  const entries = Object.entries(genres || {});
  const keys = keysFrom(
    entries.map(([name]) => name),
    before,
    nextKey,
  );
  return entries.map(([name, g], i) => ({
    key: keys[i],
    name,
    label: g.label || "",
    emoji: g.emoji || "",
    sources: (g.sources || []).map((one) => ({ ...one })),
    minDurationSec: g.minDurationSec ?? null,
    maxDurationSec: g.maxDurationSec ?? null,
    kept: g,
  }));
};

// 새 행. 들고 있을 원래 장르가 없다
const newRow = (): GenreRow => ({ key: nextKey(), name: "", label: "", emoji: "", sources: [], minDurationSec: null, maxDurationSec: null, kept: {} });

// _key는 편집 중 행을 붙잡아 두려고 붙인 것이라 저장할 때는 뺀다
const clean = (one: SourceData): SourceData => Object.fromEntries(Object.entries(one).filter(([k]) => k !== "_key"));

// 덮어쓰기 필드의 값. 비었으면 undefined(그 필드를 뺀다)
function overrideOf(row: GenreRow, key: (typeof OVERRIDES)[number]) {
  const value = row[key];
  return value === null || value === undefined || value === "" ? undefined : value;
}

function toGenre(row: GenreRow): GenreData {
  // 라벨, 이모지도 비우면 필드를 뺀다(빈 글자를 파일에 적지 않는다)
  const changed: Record<string, unknown> = { label: row.label.trim() || undefined, emoji: row.emoji || undefined, sources: row.sources.map(clean) };
  for (const key of OVERRIDES) changed[key] = overrideOf(row, key);
  // 있던 필드는 제자리에서 바꾸거나 빼고, 새 필드는 끝에 붙인다
  const out: GenreData = {};
  for (const [key, value] of Object.entries(row.kept)) {
    if (!(key in changed)) out[key] = value;
    else if (changed[key] !== undefined) out[key] = changed[key];
  }
  for (const [key, value] of Object.entries(changed)) if (!(key in out) && value !== undefined) out[key] = value;
  return out;
}

const toMap = (list: GenreRow[]): Record<string, GenreData> => Object.fromEntries(list.map((r) => [r.name.trim(), toGenre(r)]));

/** 보여 줄 이름(라벨, 없으면 식별자) */
const shownName = (row: GenreRow) => row.label.trim() || row.name.trim();

export { toRows, toMap, newRow, shownName };
export type { SourceData, GenreData, GenreRow };
