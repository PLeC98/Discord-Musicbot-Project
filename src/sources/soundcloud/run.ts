// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 사운드클라우드를 yt-dlp로 읽는다. 공통 옵션만 쓰고(유튜브 전용 없음), 요청하는 포맷을 줄여 API 요청 수를 줄인다.
//
// SoundCloud는 요청이 몰리면 IP를 몇 분 막는다(403). 곡 하나에 드는 API 요청은
// 요청하는 포맷 수에 달렸다(정보 1 + 포맷마다 1, 기본값이면 5). 그래서 쓰임마다 필요한 포맷만 요청한다.

// yt-dlp는 ytdlp-spawn으로만 띄운다. 바로 띄우면 그 yt-dlp(와 그 자식 ffmpeg)를 추적하지 못해 좀비가 남는다.
import ytdlp from "../ytdlp-spawn.ts";
import { baseOptions } from "../ytdlp-options.ts";
import { codedError, codeOf, isNetworkCode } from "../../rules/error-kind.ts";
import { rule, type RuleProblem } from "../../rules/rule-problem.ts";
import { saidOf } from "../youtube/errors.ts";
import type { RunYtDlp, YtDlpFlags } from "../ytdlp-spawn.ts";
import logger from "../../infra/log/logger.ts";
import { record } from "../../infra/link-status.ts";
import { L } from "../../infra/log/text.ts";
const log = logger.child({ category: "track" });

/**
 * 요청하는 포맷(yt-dlp의 soundcloud:formats). 뒤의 수는 곡 하나의 API 요청 수.
 *   play         재생, 캐시 다운로드, 세트 읽기. AAC 160k(SoundCloud가 권하는 포맷). 요청 3
 *   progressive  HLS를 못 여는 ffmpeg용 mp3 파일. 요청 2
 *   lookup       곡 링크 찾기. 미리듣기는 mp3 조각만 있어 mp3까지 요청해야 미리듣기(_preview)와 다른 실패를 구분한다. AAC가 없는 곡도 이것으로 튼다. 요청 4
 */
const FORMATS = { play: "hls_aac", progressive: "http_mp3", lookup: "hls_aac,http_mp3" } as const;
type Formats = keyof typeof FORMATS;

/** 무엇을 읽는가. 없는 것(404)의 이름이 달라진다 */
type What = "track" | "set";

// yt-dlp 오류에서 로그에 남길 텍스트(판정은 saidOf)
const textOf = (error: unknown) => {
  const e = error as { stderr?: unknown; message?: unknown } | null;
  return String(e?.stderr || e?.message || error || "");
};

/**
 * 사운드클라우드 실패의 이름. yt-dlp를 실행하는 곳이 붙인 이름(지역 차단, 네트워크, 429 등) 위에 사운드클라우드만의 뜻을 얹는다.
 *   no-formats  요청한 포맷이 없거나 선택할 것이 없다(호출부가 구분한다: 미리듣기, AAC 없는 곡). 유튜브의 "클라이언트 탓"과 뜻이 다르다
 *   404         없거나 비공개인 곡, 세트
 *   403         사운드클라우드가 요청이 몰린 IP를 막았다(client_id가 낡은 경우는 yt-dlp가 새로 받아 한 번 더 요청한다)
 */
function nameOf(error: unknown, what: What): string | null {
  const text = saidOf(error);
  if (/No video formats found|Requested format is not available/i.test(text)) return "no-formats";
  if (/HTTP Error 404/.test(text)) return what === "set" ? "unavailable-playlist" : "unavailable-contents";
  if (/HTTP Error 403/.test(text)) return "rate-limited";
  const code = codeOf(error);
  return typeof code === "string" ? code : null;
}

// 여러 곡 중 일부를 불러오지 못하면 yt-dlp는 1로 끝나지만 JSON은 끝까지 낸다(못 불러온 곡은 null). 그 JSON이면 쓴다.
// 다만 요청 제한(403, 429)에 걸린 곡이 섞였으면 쓰지 않는다. 그 곡들은 받을 수 없는 곡이 아니라 막힌 것이다
function partialPlaylist(error: unknown): unknown {
  const stdout = (error as { stdout?: unknown } | null)?.stdout;
  if (typeof stdout !== "string" || !stdout.trim()) return null;
  if (/HTTP Error (?:403|429)/.test(saidOf(error))) return null;
  try {
    const out = JSON.parse(stdout) as { _type?: unknown; entries?: unknown };
    return out && out._type === "playlist" && Array.isArray(out.entries) ? out : null;
  } catch {
    return null;
  }
}

// 세트 읽기는 곡마다 요청이 필요해 여러 서버가 동시에 추가해도 한 번에 하나씩 한다. 곡 하나(재생, 캐시 다운로드)는 막지 않는다
let setReads: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  const turn = setReads.then(job, job);
  setReads = turn.catch(() => undefined);
  return turn;
}

/** 사운드클라우드에 쓸 yt-dlp 옵션. 공통 옵션 위에 포맷 줄이기와 extra */
function flagsFor(formats: Formats, extra: YtDlpFlags = {}): YtDlpFlags {
  return baseOptions({ extractorArgs: `soundcloud:formats=${FORMATS[formats]}`, ...extra });
}

// 곡 쪽의 원인(없는 곡, 선택할 포맷 없음)은 사운드클라우드가 응답한 것이라 연결은 성공으로 친다
const TRACK_SIDE = new Set(["unavailable-contents", "unavailable-playlist", "no-formats"]);

// 실패 이름을 봇 상태 탭의 연결 원인으로
function linkProblem(name: string | null): RuleProblem {
  if (name === "rate-limited") return rule("link-rate-limited");
  if (name === "network-error") return rule("link-net");
  if (name && isNetworkCode(name)) return rule("link-net", { code: name });
  return rule("link-ytdlp-failed", name ? { code: name } : undefined);
}

/**
 * yt-dlp를 한 번 실행한다. 실패는 사운드클라우드의 이름을 단 오류로 던진다(원래 오류는 cause).
 * 여러 곡에서 일부만 못 불러온 것은 실패가 아니다. 실행한 결과는 봇 상태의 연결(infra/link-status)에 남긴다(HTTP가 아니라 여기서)
 */
async function call(url: string, formats: Formats, what: What, extra: YtDlpFlags = {}, exec: RunYtDlp = ytdlp): Promise<unknown> {
  let started = 0;
  const ms = () => Math.round(performance.now() - started);
  const once = () => {
    started = performance.now();
    return exec(url, flagsFor(formats, extra));
  };
  try {
    const out = await (what === "set" ? oneAtATime(once) : once());
    record("soundcloud", { ok: true, ms: ms() });
    return out;
  } catch (error) {
    const partial = partialPlaylist(error);
    const name = partial ? null : nameOf(error, what);
    record("soundcloud", { ok: Boolean(partial) || TRACK_SIDE.has(name ?? ""), ms: ms(), error: linkProblem(name) });
    if (partial) {
      // 곡마다의 원인(지역 제한, 포맷 없음 등). 사용자 안내는 개수만 알리므로 원인은 여기 로그로 남긴다
      const reasons = [
        ...new Set(
          textOf(error)
            .split("\n")
            .filter((line) => /^ERROR/.test(line)),
        ),
      ];
      log.debug(L.track.soundcloudSetSkipReasons({ reasons: reasons.join(" / ") }));
      return partial;
    }
    if (!name) throw error;
    const text = textOf(error);
    throw codedError(name, L.track.soundcloudYtdlpError({ text: text.split("\n").find((line) => /^ERROR/.test(line)) || text }), { cause: error });
  }
}

/** 정보만 읽는다(JSON) */
const read = (url: string, formats: Formats, what: What, extra: YtDlpFlags = {}, exec: RunYtDlp = ytdlp) => call(url, formats, what, { dumpSingleJson: true, ...extra }, exec);

export { FORMATS, flagsFor, call, read, nameOf, partialPlaylist };
export type { Formats, What };
