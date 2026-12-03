// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 사운드클라우드 출처. 곡 링크, 세트 링크를 yt-dlp로 읽는다(검색은 하지 않는다).

export { SET_BATCH, find, getStream, download } from "./api.ts";
export { flagsFor } from "./run.ts";
export type { ScTrack, ScSet, Found } from "./api.ts";
