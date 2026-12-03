// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// ListenBrainz Radio 소스.

import config from "../../config/index.ts";
import { query, getJson, probe } from "./http.ts";
import type { KeyCheck } from "../../rules/service-keys.ts";
import type { GenreSource } from "../../config/genres.ts";
import type { Candidate } from "./candidate.ts";
import { messageOf } from "../../rules/error-kind.ts";
import logger from "../../infra/log/logger.ts";
import { L } from "../../infra/log/text.ts";
import { logTextError } from "../../infra/log/log-text.ts";
const log = logger.child({ category: "autoplay" });

// 여기서 읽는 필드만
type Radio = { payload?: { jspf?: { playlist?: { track?: Array<{ creator?: string; title?: string; duration?: number; identifier?: string[] }> } } } };

// LB Radio는 재생목록을 그때그때 짜 주느라 느리다.
// 한도가 짧으면 멀쩡한 소스가 빈손으로 취급된다.
const SLOW_MS = 30000;

// 호출마다 50곡을 새로 짠다. 길이를 주므로 youtubeMatch의 길이 신호가 켜진다.
async function lbradio(source: GenreSource): Promise<Candidate[]> {
  const token = config.sources?.listenbrainzToken;
  if (!token) throw logTextError(L.autoplay.listenbrainzTokenMissing());
  // 기본은 hard다. 이름과 반대로 hard 쪽이 더 알려진 곡을 준다. 모드는 태그 폭을 바꾼다
  // (easy는 적은 태그만, hard는 비슷한 태그까지 끌어와서 그만큼 큰 아티스트가 섞인다).
  const modes = ([] as string[]).concat(source.mode || "hard");

  // mode 파라미터는 하나만 받지만(둘을 주면 400), 프롬프트 안에서는 원소마다 지정할 수 있다.
  // 그래서 `mode: [easy, hard]`를 한 번의 요청으로 섞을 수 있다. 50곡을 나눠 채워 준다.
  const tagPart = source.tags?.length ? `tag:(${source.tags.join(",")})` : "";
  const prompt = source.prompt || (tagPart ? modes.map((m) => `${tagPart}::${m}`).join(" ") : "");
  if (!prompt) return [];

  const url = `https://api.listenbrainz.org/1/explore/lb-radio?${query({ prompt, mode: modes[0] })}`;
  const list = (await getJson<Radio | null>("listenbrainz", url, { Authorization: `Token ${token}` }, SLOW_MS))?.payload?.jspf?.playlist?.track || [];
  return list
    .map((t) => {
      const [artist, title] = [t.creator || "", t.title || ""];
      return {
        artist,
        title,
        // 길이가 없는 곡은 길이 신호 없이 찾고 필터를 거친다.
        durationSec: Number(t.duration) > 0 ? Math.round(Number(t.duration) / 1000) : undefined,
        sourceUrl: t.identifier?.[0] || undefined, // MusicBrainz 녹음 주소
        platform: "lbradio",
        artistIs: "artist" as const,
        sourceKey: t.identifier?.[0] || `${artist}|${title}`,
      };
    })
    .filter((t) => t.artist && t.title && !PLACEHOLDER.test(t.artist) && !PLACEHOLDER.test(t.title));
}

// MusicBrainz는 아티스트, 곡을 모를 때 정해진 이름으로 빈 값을 채운다.
// 그대로 두면 그걸 유튜브에 검색하게 된다.
//
// 대괄호로 싸였다고 다 필터링하면 안 된다. `[Alexandros]`는 실존하는 일본 록밴드다.
// 그래서 정해진 목록만 본다. https://musicbrainz.org/doc/Style/Unknown_and_untitled
const PLACEHOLDERS = new Set(["[no artist]", "[unknown]", "[anonymous]", "[nobody]", "[traditional]", "[data]", "[dialogue]", "[silence]", "[untitled]"].map((s) => s.toLowerCase()));

const PLACEHOLDER = {
  test: (value: unknown) =>
    PLACEHOLDERS.has(
      String(value || "")
        .trim()
        .toLowerCase(),
    ),
};

/** 저장된 토큰을 ListenBrainz에 확인한다(운영자 패널의 연결 테스트). 답의 valid가 참이어야 한다 */
async function checkListenbrainzToken(): Promise<KeyCheck> {
  const token = config.sources?.listenbrainzToken;
  if (!token) return { ok: false, reason: "missing" };
  const res = await probe("listenbrainz", "https://api.listenbrainz.org/1/validate-token", { Authorization: `Token ${token}` });
  if (!res) return { ok: false, reason: "unreachable" };
  const body = (await res.json().catch((error: unknown) => {
    log.warn(L.autoplay.listenbrainzTokenCheckParseFailed({ status: res.status, error: messageOf(error) }));
    return null;
  })) as { valid?: boolean } | null;
  if (res.ok && body?.valid === true) return { ok: true };
  return (res.ok && body?.valid === false) || res.status === 401 ? { ok: false, reason: "rejected" } : { ok: false, reason: "unreachable" };
}

export { lbradio, checkListenbrainzToken, PLACEHOLDER, SLOW_MS as LB_TIMEOUT_MS };
