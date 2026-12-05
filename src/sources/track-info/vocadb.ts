// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// VocaDB 영상으로 곡 찾기(songs/byPv). 등록되지 않은 영상은 200에 빈 본문(null)이 온다.
// 데이터는 CC BY 4.0. 허락 없이 하루 수천 건을 보내면 차단될 수 있다

import config from "../../config/index.ts";
import { httpFor, httpProblem, reasonOf, type Judged } from "../../infra/http.ts";
import { rule } from "../../rules/rule-problem.ts";
import type { Fetched, VocaSong } from "../../rules/lookup-data.ts";

const TIMEOUT_MS = 15_000;
const http = httpFor("vocadb");

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

function songOf(v: unknown): VocaSong | null {
  const s = obj(v);
  const id = typeof s.id === "number" ? s.id : null;
  const name = str(s.defaultName) ?? str(s.name);
  if (id === null || !name) return null;
  return {
    id,
    name,
    songType: str(s.songType),
    publishDate: str(s.publishDate),
    names: arr(s.names).flatMap((n) => (str(obj(n).value) ? [{ value: String(obj(n).value), language: str(obj(n).language) }] : [])),
    tags: arr(s.tags).flatMap((t) => {
      const tag = obj(obj(t).tag);
      return str(tag.name) ? [{ name: String(tag.name), category: str(tag.categoryName), count: typeof obj(t).count === "number" ? Number(obj(t).count) : 0 }] : [];
    }),
  };
}

async function judge(res: Response): Promise<Judged<Fetched<VocaSong>>> {
  if (res.status === 429 || res.status === 503) return { value: { kind: "busy", retryAfterMs: null }, error: null };
  if (res.status === 404 || res.status === 204) return { value: { kind: "none" }, error: null };
  if (res.status !== 200) return { value: { kind: "failed", reason: `HTTP ${res.status}` }, error: httpProblem(res.status) };
  const text = await res.text();
  let body: unknown;
  try {
    body = text.trim() ? JSON.parse(text) : null;
  } catch {
    return { value: { kind: "failed", reason: "bad json" }, error: rule("link-bad-body") };
  }
  const song = songOf(body);
  return { value: song ? { kind: "found", value: song } : { kind: "none" }, error: null };
}

async function songByYoutube(videoId: string): Promise<Fetched<VocaSong>> {
  const url = `https://vocadb.net/api/songs/byPv?${new URLSearchParams({ pvService: "Youtube", pvId: videoId, fields: "Names,Tags", lang: "Default" }).toString()}`;
  try {
    return await http.read(url, { headers: { Accept: "application/json", "User-Agent": config.userAgents.bot }, signal: AbortSignal.timeout(TIMEOUT_MS) }, judge);
  } catch (error) {
    return { kind: "failed", reason: reasonOf(error) };
  }
}

/** 테스트는 가짜 전송을 넣는다(null이면 진짜 fetch) */
const useFetch = (fake: typeof fetch | null) => http.useFetch(fake);

export { songByYoutube, useFetch };
