// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// yt-dlp의 공통 옵션. 어느 출처에나 붙는 것만 둔다. 출처 전용(유튜브의 JS 런타임, POToken 플러그인, 쿠키)은 그 출처가 얹는다.

import type { YtDlpFlags as Flags } from "./ytdlp-spawn.ts";

// yt-dlp에 줄 ffmpeg 경로. 넘기지 않으면 yt-dlp가 PATH에서 찾는다
let ffmpegLocation: () => string | null = () => null;

/** locate: ffmpeg 경로를 돌려주는 함수 */
function useFfmpeg(locate: () => string | null) {
  ffmpegLocation = locate;
}

/**
 * 공통 옵션 위에 extra를 얹는다(extra가 이긴다).
 * noWarnings를 켜지 않는다. yt-dlp의 경고에는 봐야 할 것이 섞여 있다(유튜브의 POToken 요구, 사운드클라우드의 지역 제한 등). ERROR는 이 옵션과 무관하다.
 */
function baseOptions(extra: Flags = {}): Flags {
  const ffmpeg = ffmpegLocation();
  return {
    retries: 3,
    fragmentRetries: 3,
    // 재생과 같은 ffmpeg를 쓰게 한다. 지정하지 않으면 yt-dlp가 PATH에서 제멋대로 찾아
    // 재생(ffmpegPath 해석기)과 캐시 변환이 서로 다른 바이너리를 쓰게 된다.
    ...(ffmpeg ? { ffmpegLocation: ffmpeg } : {}),
    ...extra,
  };
}

/** --extractor-args 들. 하나면 글자, 여럿이면 배열로 온다(같은 옵션을 되풀이해 넘긴다) */
const argList = (args: string | string[] | undefined): string[] => (args === undefined ? [] : Array.isArray(args) ? args : [args]);

export { useFfmpeg, baseOptions, argList };
