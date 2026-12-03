// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// Last.fm 소스.

import config from "../../config/index.ts";
import { pick, rand, query, getJson, probe } from "./http.ts";
import type { KeyCheck } from "../../rules/service-keys.ts";
import type { GenreSource } from "../../config/genres.ts";
import type { Candidate } from "./candidate.ts";
import { messageOf } from "../../rules/error-kind.ts";
import logger from "../../infra/log/logger.ts";
import { L } from "../../infra/log/text.ts";
import { logTextError } from "../../infra/log/log-text.ts";
const log = logger.child({ category: "autoplay" });

// 여기서 읽는 필드만
type TopTracks = { tracks?: { track?: Array<{ name?: string; url?: string; artist?: { name?: string } }> } };

// 길이를 안 준다(유튜브에서 찾은 영상이 길이 신호 없이 필터를 거친다). 상위 페이지보다 깊은 쪽이 오히려 알차서 무작위 페이지를 불러온다.
async function lastfm(source: GenreSource): Promise<Candidate[]> {
  const key = config.sources?.lastfmKey;
  if (!key) throw logTextError(L.autoplay.lastfmKeyMissing());
  const tag = pick(source.tags || []);
  if (!tag) return [];

  const page = 1 + rand(Math.max(1, Number(source.pages) || 5));
  const url = `https://ws.audioscrobbler.com/2.0/?${query({ method: "tag.getTopTracks", tag, limit: 1000, page, api_key: key, format: "json" })}`;
  const list = (await getJson<TopTracks | null>("lastfm", url))?.tracks?.track || [];
  return list
    .map((t) => {
      const [artist, title] = [t.artist?.name || "", t.name || ""];
      // Last.fm 곡 페이지가 곧 출처 주소다. 없으면 아티스트와 제목으로 구분한다(빈 것은 아래에서 빠진다)
      return { artist, title, sourceUrl: t.url || undefined, platform: "lastfm", artistIs: "artist" as const, sourceKey: t.url || `${artist}|${title}` };
    })
    .filter((t) => t.artist && t.title);
}

/** 저장된 키로 Last.fm에 한 번 조회한다(운영자 패널의 연결 테스트). 10: 틀린 키, 26: 막힌 키 */
async function checkLastfmKey(): Promise<KeyCheck> {
  const key = config.sources?.lastfmKey;
  if (!key) return { ok: false, reason: "missing" };
  const res = await probe("lastfm", `https://ws.audioscrobbler.com/2.0/?${query({ method: "tag.getInfo", tag: "rock", api_key: key, format: "json" })}`);
  if (!res) return { ok: false, reason: "unreachable" };
  const body = (await res.json().catch((error: unknown) => {
    log.warn(L.autoplay.lastfmKeyCheckParseFailed({ status: res.status, error: messageOf(error) }));
    return null;
  })) as { error?: number } | null;
  if (res.ok && body && !body.error) return { ok: true };
  return body?.error === 10 || body?.error === 26 || res.status === 403 ? { ok: false, reason: "rejected" } : { ok: false, reason: "unreachable" };
}

export { lastfm, checkLastfmKey };
