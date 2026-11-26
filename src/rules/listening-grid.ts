// 청취 기록 표(운영자 패널 DB 브라우저)의 표, 열, 행 모양과 행을 만드는 규칙. 조회 워커가 listening.db에서 읽은 줄로 행을 만들고,
// 대시보드의 contract/listening-db가 같은 모양을 화면에 알린다. 화면도 부르므로 Node를 부르지 않는다

import type { ColumnKind } from "./grid-filter.ts";

const LISTENING_TABLES = ["tracks", "links", "edits"] as const;
type ListeningTable = (typeof LISTENING_TABLES)[number];
const isListeningTable = (value: unknown): value is ListeningTable => LISTENING_TABLES.includes(value as ListeningTable);

/** 표마다의 열(화면의 처음 순서). 필터, 정렬은 이 이름으로만 받고 원시 값으로 한다(때는 ms, 길이는 초) */
const LISTENING_COLUMNS = {
  tracks: ["target", "videoTitle", "channel", "kind", "artists", "title", "work", "evidence", "source", "version", "plays", "lastPlayedAt", "length", "edited"],
  links: ["kind", "aName", "bName", "source", "state", "items", "aKey", "bKey"],
  edits: ["id", "op", "target", "change", "by", "at", "undoneAt", "undoneBy"],
} as const satisfies Record<ListeningTable, readonly string[]>;
type ListeningColumn<T extends ListeningTable = ListeningTable> = (typeof LISTENING_COLUMNS)[T][number];
const LISTENING_COLUMN_KINDS: { readonly [T in ListeningTable]: Record<ListeningColumn<T>, ColumnKind> } = {
  tracks: { target: "text", videoTitle: "text", channel: "text", kind: "text", artists: "text", title: "text", work: "text", evidence: "text", source: "text", version: "text", plays: "count", lastPlayedAt: "time", length: "seconds", edited: "count" },
  links: { kind: "text", aName: "text", bName: "text", source: "text", state: "text", items: "count", aKey: "text", bKey: "text" },
  edits: { id: "count", op: "text", target: "text", change: "text", by: "text", at: "time", undoneAt: "time", undoneBy: "text" },
};
/** 행의 키 열(정렬의 마지막 기준, 화면이 바뀐 행과 선택한 행을 가리키는 키) */
const LISTENING_KEY: Readonly<Record<ListeningTable, string>> = { tracks: "target", links: "id", edits: "id" };

/**
 * 곡 정보 표의 한 행: 재생 항목 하나와 그 판정 결과. artists는 가수를 ", "로 이은 문자열(필터, 정렬용. 고칠 때는 artistList).
 * evidence: confirmed, candidate, none. source: 확인한 근거(edit이면 사람이 고쳤다). edited: 지금 걸린 수정 번호(없으면 null, 조작의 expect)
 */
type ListeningTrackRow = {
  target: string;
  platform: string;
  videoTitle: string | null;
  channel: string | null;
  kind: string;
  artists: string;
  artistList: string[];
  title: string | null;
  work: string | null;
  evidence: string;
  source: string | null;
  version: string | null;
  plays: number;
  lastPlayedAt: number | null;
  /** 길이(초). 모르면 null */
  length: number | null;
  edited: number | null;
};

/**
 * 이름 짝 표의 한 행. 같은 두 키의 자동 짝은 여러 항목이 남겨도 한 행이다(items: 남긴 항목 수).
 * id: 행의 키(종류와 두 키, 사람이 이은 짝은 edit:번호). state: auto(판정이 남김), cut(사람이 끊음), manual(사람이 이음).
 * source: 짝을 만든 근거(title, card, channel, uploader, edit). editId: 끊거나 이은 수정 번호(되돌리기).
 * 키는 보이는 모양으로 바꿔 둔다(곡 짝은 "가수 키|가수 키 / 곡 제목 키", 올린 사람 채널은 "up:플랫폼:id")
 */
type ListeningLinkRow = {
  id: string;
  kind: "artist" | "song";
  /** 저장된 두 키(끊기 조작이 보낸다) */
  a: string;
  b: string;
  aKey: string;
  bKey: string;
  aName: string | null;
  bName: string | null;
  source: string;
  state: "auto" | "cut" | "manual";
  items: number;
  editId: number | null;
};

/** 수정 내역 표의 한 행. change: 고친 내용의 요약(칸=값, 이름 = 이름), value: 고친 칸의 JSON(set, confirm) */
type ListeningEditRow = {
  id: number;
  op: "set" | "confirm" | "link" | "cut";
  target: string | null;
  kind: "artist" | "song" | null;
  aName: string | null;
  bName: string | null;
  value: string | null;
  change: string;
  by: string;
  at: number;
  undoneAt: number | null;
  undoneBy: string | null;
};

type ListeningRow<T extends ListeningTable = ListeningTable> = { tracks: ListeningTrackRow; links: ListeningLinkRow; edits: ListeningEditRow }[T];

const NUL = "\u0000";
/** 저장된 키를 보이는 모양으로(곡 짝의 가수와 제목 사이 구분 문자를 " / "로) */
const shownKey = (key: string) => key.split(NUL).join(" / ");

/** 자동 짝 한 줄(이름 짝 표), 사람이 이은 짝과 끊은 짝 한 줄(수정 표) */
type AutoLink = { kind: "artist" | "song"; a: string; b: string; aName: string | null; bName: string | null; source: string };
type EditLink = { id: number; op: "link" | "cut"; kind: "artist" | "song"; a: string; b: string; aName: string | null; bName: string | null };

const pairId = (kind: string, a: string, b: string) => `${kind}:${[a, b].sort().join(NUL)}`;

/** 이름 짝 표의 행들: 같은 두 키(순서 상관없음)의 자동 짝을 한 행으로 모으고, 끊은 짝 표시와 사람이 이은 짝을 더한다. edits는 되돌리지 않은 것만 */
function linkRowsOf(autos: readonly AutoLink[], edits: readonly EditLink[]): ListeningLinkRow[] {
  const cuts = new Map(edits.filter((e) => e.op === "cut").map((e) => [pairId(e.kind, e.a, e.b), e.id]));
  const rows = new Map<string, ListeningLinkRow>();
  for (const l of autos) {
    const id = pairId(l.kind, l.a, l.b);
    const row = rows.get(id);
    if (row) row.items++;
    else {
      const cut = cuts.get(id) ?? null;
      rows.set(id, { id, kind: l.kind, a: l.a, b: l.b, aKey: shownKey(l.a), bKey: shownKey(l.b), aName: l.aName, bName: l.bName, source: l.source, state: cut === null ? "auto" : "cut", items: 1, editId: cut });
    }
  }
  for (const e of edits.filter((one) => one.op === "link")) rows.set(`edit:${e.id}`, { id: `edit:${e.id}`, kind: e.kind, a: e.a, b: e.b, aKey: shownKey(e.a), bKey: shownKey(e.b), aName: e.aName, bName: e.bName, source: "edit", state: "manual", items: 0, editId: e.id });
  return [...rows.values()];
}

/** 수정 한 행의 요약. set: "칸=값; 칸=값", confirm: "가수 - 곡 제목", link: "이름 = 이름", cut: "이름 ≠ 이름" */
function changeOf(e: { op: string; value: string | null; aName: string | null; bName: string | null; a: string | null; b: string | null }): string {
  if (e.op === "link" || e.op === "cut") return `${e.aName ?? shownKey(e.a ?? "")} ${e.op === "link" ? "=" : "≠"} ${e.bName ?? shownKey(e.b ?? "")}`;
  let value: Record<string, unknown> = {};
  try {
    value = JSON.parse(e.value ?? "{}") as Record<string, unknown>;
  } catch {
    // 읽지 못하는 값은 빈 값으로 친다(쓰는 쪽이 JSON으로만 쓴다)
  }
  const text = (v: unknown) => (Array.isArray(v) ? v.join(", ") : v === null ? "" : String(v));
  if (e.op === "confirm") return `${text(value.artists)} - ${text(value.title)}`;
  return Object.entries(value)
    .map(([field, v]) => `${field}=${text(v)}`)
    .join("; ");
}

export { LISTENING_TABLES, LISTENING_COLUMNS, LISTENING_COLUMN_KINDS, LISTENING_KEY, isListeningTable, linkRowsOf, changeOf, shownKey };
export type { ListeningTable, ListeningColumn, ListeningTrackRow, ListeningLinkRow, ListeningEditRow, ListeningRow, AutoLink, EditLink };
