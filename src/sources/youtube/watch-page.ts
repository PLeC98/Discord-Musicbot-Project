// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 유튜브 시청 페이지의 음악 카드. yt-dlp가 추출할 때 이미 받는 시청 페이지를 --write-pages로 남기게 해서 읽는다(유튜브 요청을 늘리지 않는다).
// 남는 파일 이름에 서명된 주소와 IP가 들어가므로 봇만 쓰는 임시 폴더에 남기고, 읽은 뒤 폴더째 바로 지운다.
// 같은 영상도 요청에 따라 카드가 빠지는 일이 있다(있으면 쓰는 근거다)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * 음악 카드 하나. title: 곡, subtitle: 가수, secondary: 앨범 등, video: 카드가 가리키는 영상 ID.
 * kind: song은 곡 카드, entity는 사람이나 작품 카드(title이 이름, subtitle이 "German composer (1813–1883)" 같은 설명)
 */
type MusicCard = { title: string | null; subtitle: string | null; secondary: string | null; video: string | null; kind: CardKind };
type CardKind = "song" | "entity";
/** 시청 페이지에서 읽은 것. headers: 카드 그룹의 이름(Music 등) */
type PageFacts = { cards: MusicCard[]; headers: string[] };

const pages = new AsyncLocalStorage<string>();

/** 지금 실행 문맥에서 yt-dlp가 시청 페이지를 남길 폴더. withWatchPage 문맥 밖이면 null(남기지 않는다) */
const pagesDir = (): string | null => pages.getStore() ?? null;

/** 시청 페이지를 남기게 하고 fn을 돌린 뒤 페이지를 읽어 돌려준다. 남긴 파일은 성공, 실패와 상관없이 지운다 */
async function withWatchPage<T>(fn: () => Promise<T>): Promise<{ result: T; page: PageFacts | null }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "musicbot-pages-"));
  try {
    const result = await pages.run(dir, fn);
    return { result, page: readPages(dir) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

// 폴더의 덤프 중 시청 페이지(ytInitialData가 든 것). 클라이언트를 바꿔 다시 추출했으면 여럿일 수 있어 카드가 있는 쪽을 쓴다
function readPages(dir: string): PageFacts | null {
  let found: PageFacts | null = null;
  for (const name of fs.readdirSync(dir)) {
    let html: string;
    try {
      html = fs.readFileSync(path.join(dir, name), "utf8");
    } catch {
      continue;
    }
    const facts = factsOf(html);
    if (facts && (!found || facts.cards.length > found.cards.length)) found = facts;
  }
  return found;
}

/** 시청 페이지 HTML에서 음악 카드를 읽는다. ytInitialData가 없으면 null */
function factsOf(html: string): PageFacts | null {
  const data = jsonAt(html, "ytInitialData = ");
  if (!data) return null;
  const cards: MusicCard[] = [];
  const headers = new Set<string>();
  walk(data, (node) => {
    const card = node.videoAttributeViewModel as Record<string, unknown> | undefined;
    if (card) cards.push({ title: textOf(card.title), subtitle: textOf(card.subtitle), secondary: textOf(card.secondarySubtitle), video: videoOf(card), kind: kindOf(card) });
    const header = node.richListHeaderRenderer as Record<string, unknown> | undefined;
    const name = header ? textOf(header.title) : null;
    if (name) headers.add(name);
  });
  return { cards, headers: [...headers] };
}

type Node = Record<string, unknown>;

function walk(node: unknown, visit: (node: Node) => void) {
  if (!node || typeof node !== "object") return;
  visit(node as Node);
  for (const value of Object.values(node)) walk(value, visit);
}

// 유튜브 텍스트 필드: 문자열, { simpleText }, { content }, { runs: [{ text }] }
function textOf(value: unknown): string | null {
  if (typeof value === "string") return value || null;
  if (!value || typeof value !== "object") return null;
  const v = value as { simpleText?: unknown; content?: unknown; runs?: Array<{ text?: unknown }> };
  if (typeof v.simpleText === "string") return v.simpleText || null;
  if (typeof v.content === "string") return v.content || null;
  if (Array.isArray(v.runs)) return v.runs.map((r) => (typeof r.text === "string" ? r.text : "")).join("") || null;
  return null;
}

// 곡 카드는 앨범 필드(secondarySubtitle)가 있고(비었어도) 가로로 놓인다. 사람이나 작품 카드는 앨범 필드가 없고 세로로 놓인다.
// 설명의 언어와 상관없이 구분한다(설명은 "Japanese singer"처럼 사람마다 제각각이다)
const kindOf = (card: Node): CardKind => ("secondarySubtitle" in card || card.orientation === "VIDEO_ATTRIBUTE_ORIENTATION_HORIZONTAL" ? "song" : "entity");

const videoOf = (card: Node): string | null => {
  const id = (card.onTap as { innertubeCommand?: { watchEndpoint?: { videoId?: unknown } } } | undefined)?.innertubeCommand?.watchEndpoint?.videoId;
  return typeof id === "string" ? id : null;
};

// marker 뒤의 첫 {부터 짝이 맞는 }까지를 JSON으로 읽는다. 문자열 안의 괄호는 세지 않는다
function jsonAt(html: string, marker: string): unknown {
  const at = html.indexOf(marker);
  if (at < 0) return null;
  const start = html.indexOf("{", at);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      try {
        return JSON.parse(html.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

export { withWatchPage, pagesDir, factsOf };
export type { MusicCard, CardKind, PageFacts };
