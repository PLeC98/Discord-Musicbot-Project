// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 탭 페이지(운영자 패널, 설정)의 검색이 데려갈 카드와 행의 표식. 화면에 data-search="id"를 달고 여기에 같은 id를 적는다(test/dashboard/client의 테스트가 양쪽을 맞춘다).
// 이름은 부를 때 문구표에서 읽는다(고른 언어를 따른다). 운영 설정값의 행은 data-tunable로 찾아 여기에 없다

import type { text } from "../text/index.ts";

type Text = typeof text;
/**
 * id: 화면의 data-search 값, tab: 그 페이지의 탭, label: 찾을 이름.
 * open: 상세 화면 안에 있으면 그 상세를 여는 주소 값(이름은 DETAIL_PARAM), advanced: "고급 설정 보기"를 켰을 때만 보이는 화면에 있다
 */
export type SearchMark = { id: string; tab: string; label: (t: Text) => string; open?: string; advanced?: boolean };

/** 목록과 상세로 된 탭에서 고른 상세를 두는 주소 값의 이름. 전역 설정은 "@defaults"(composables/list-detail) */
export const DETAIL_PARAM: Readonly<Record<string, string>> = { autoplay: "genre", presence: "presence", ai: "ai" };
const GLOBAL = "@defaults";

export const SEARCH_MARKS: readonly SearchMark[] = [
  { id: "operators", tab: "settings", label: (t) => t.tunables.groups.operators.title },
  { id: "connection", tab: "settings", label: (t) => t.connection.title },
  { id: "visibility", tab: "settings", label: (t) => t.tunables.visibility.title },
  { id: "age-content", tab: "settings", label: (t) => t.ageContent.title },
  { id: "commands", tab: "settings", label: (t) => t.commands.title },
  { id: "favicon", tab: "appearance", label: (t) => t.appearance.favicon },
  { id: "app-emojis", tab: "emojis", label: (t) => t.appEmojis.title },
  { id: "presence", tab: "presence", label: (t) => t.presence.title },
  { id: "ai", tab: "ai", label: (t) => t.ai.title },
  { id: "ai-provider", tab: "ai", open: "model", label: (t) => t.ai.model.provider },
  { id: "ai-timeout", tab: "ai", open: "advanced", advanced: true, label: (t) => t.ai.advanced.timeout },
  { id: "ai-retries", tab: "ai", open: "advanced", advanced: true, label: (t) => t.ai.advanced.retries },
  { id: "ai-total", tab: "ai", open: "advanced", advanced: true, label: (t) => t.ai.advanced.total },
  { id: "ai-delay", tab: "ai", open: "advanced", advanced: true, label: (t) => t.ai.advanced.delay },
  { id: "ai-delay-max", tab: "ai", open: "advanced", advanced: true, label: (t) => t.ai.advanced.delayMax },
  { id: "ai-retry-timeouts", tab: "ai", open: "advanced", advanced: true, label: (t) => t.ai.advanced.retryTimeouts },
  { id: "ai-retry-status", tab: "ai", open: "advanced", advanced: true, label: (t) => t.ai.advanced.retryStatus },
  { id: "genre-prefetch", tab: "autoplay", open: GLOBAL, label: (t) => t.genres.defaults.prefetch },
  { id: "genre-min-duration", tab: "autoplay", open: GLOBAL, label: (t) => t.genres.minDuration },
  { id: "genre-max-duration", tab: "autoplay", open: GLOBAL, label: (t) => t.genres.maxDuration },
  { id: "genre-blocked", tab: "autoplay", open: GLOBAL, label: (t) => t.genres.defaults.blocked },
  { id: "presence-interval", tab: "presence", open: GLOBAL, label: (t) => t.presence.interval },
  { id: "presence-messages", tab: "presence", open: GLOBAL, label: (t) => t.presence.messages },
  { id: "announce", tab: "guilds", label: (t) => t.manage.announce.title },
  { id: "log-settings", tab: "settings", label: (t) => t.tunables.groups.logs.title },
  { id: "archive-export", tab: "backup", label: (t) => t.archive.exportTitle },
  { id: "archive-import", tab: "backup", label: (t) => t.archive.importTitle },
  { id: "snapshots", tab: "backup", label: (t) => t.snapshots.title },
  { id: "user-erase", tab: "backup", label: (t) => t.userErase.title },
  { id: "reset", tab: "backup", label: (t) => t.reset.title },
  { id: "ytdlp", tab: "update", label: (t) => t.ytdlp.title },
  { id: "bgutil", tab: "update", label: (t) => t.bgutil.title },
  { id: "tool-versions", tab: "update", label: (t) => t.toolVersions.title },
  { id: "dev-toggle", tab: "dev", label: (t) => t.dev.toggle.title },
  { id: "view-as", tab: "dev", label: (t) => t.dev.viewAs.title },
];

/** 설정 페이지의 표식. 화면 설정의 줄은 반복되는 행("pref:이름")이다 */
export const SETTINGS_MARKS: readonly SearchMark[] = [
  { id: "brightness", tab: "display", label: (t) => t.shell.brightness },
  { id: "language", tab: "language", label: (t) => t.language.mine },
  { id: "recap-announce", tab: "notify", label: (t) => t.settings.recapAnnounce.title },
  { id: "listening", tab: "privacy", label: (t) => t.settings.listening.title },
  { id: "devices", tab: "privacy", label: (t) => t.settings.devices.title },
  { id: "account", tab: "privacy", label: (t) => t.settings.account.title },
];

/** 반복되는 행의 표식: "접두어:종류"(서비스 키 카드, 초기화 행, 내보내기 칸, 설정의 화면 설정 줄). 종류는 각 화면이 반복하는 목록 그대로다 */
export const SEARCH_MARK_PREFIXES = ["service-key", "reset", "archive", "pref"] as const;

/** 표식 없이 상세 화면을 여는 항목(목록의 고정 항목): 그 상세를 연다 */
export const SEARCH_DETAILS: ReadonlyArray<Omit<SearchMark, "id" | "open"> & { open: string }> = [
  { tab: "ai", open: "model", label: (t) => t.ai.items.model },
  { tab: "ai", open: "prompt", label: (t) => t.ai.items.prompt },
  { tab: "ai", open: "advanced", advanced: true, label: (t) => t.ai.items.advanced },
  { tab: "ai", open: "log", label: (t) => t.ai.items.log },
  { tab: "ai", open: "usage", label: (t) => t.ai.items.usage },
  { tab: "autoplay", open: GLOBAL, label: (t) => t.genres.global },
  { tab: "presence", open: GLOBAL, label: (t) => t.presence.defaults },
];
