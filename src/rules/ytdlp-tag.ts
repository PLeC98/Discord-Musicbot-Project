// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// yt-dlp 릴리스 태그의 모양과 채널. stable은 2026.08.19, nightly, master는 뒤에 시각이 붙는다(2026.09.27.232849)
const YTDLP_TAG = /^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/;

const isYtdlpTag = (tag: string) => YTDLP_TAG.test(tag);

/** yt-dlp를 다운로드하는 채널 */
const YTDLP_CHANNELS = ["stable", "nightly", "master"] as const;
type YtdlpChannelName = (typeof YTDLP_CHANNELS)[number];
const isYtdlpChannel = (value: string): value is YtdlpChannelName => (YTDLP_CHANNELS as readonly string[]).includes(value);

export { isYtdlpTag, YTDLP_CHANNELS, isYtdlpChannel };
export type { YtdlpChannelName };
