// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널 검색이 데려갈 카드의 표식. 화면의 카드에 data-search="id"를 달고 여기에 같은 id를 적는다(test/dashboard/client의 시험이 양쪽을 맞춘다).
// 이름은 부를 때 문구표에서 읽는다(고른 언어를 따른다). 운영 설정값의 행은 data-tunable로 찾아 여기에 없다

import type { text } from "../text/index.ts";

type Text = typeof text;
/** id: 화면의 data-search 값, tab: 운영자 패널 탭, label: 찾을 이름 */
export type SearchMark = { id: string; tab: string; label: (t: Text) => string };

export const SEARCH_MARKS: readonly SearchMark[] = [
  { id: "operators", tab: "settings", label: (t) => t.tunables.groups.operators.title },
  { id: "visibility", tab: "settings", label: (t) => t.tunables.visibility.title },
  { id: "age-content", tab: "settings", label: (t) => t.ageContent.title },
  { id: "commands", tab: "settings", label: (t) => t.commands.title },
  { id: "favicon", tab: "appearance", label: (t) => t.appearance.favicon },
  { id: "app-emojis", tab: "emojis", label: (t) => t.appEmojis.title },
  { id: "presence", tab: "presence", label: (t) => t.presence.title },
  { id: "ai", tab: "ai", label: (t) => t.ai.title },
  { id: "announce", tab: "guilds", label: (t) => t.manage.announce.title },
  { id: "log-settings", tab: "logs", label: (t) => t.logs.settingsDialog.title },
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

/** 반복되는 행의 표식: "접두어:종류"(서비스 키 카드, 초기화 행, 내보내기 칸). 종류는 각 화면이 반복하는 목록 그대로다 */
export const SEARCH_MARK_PREFIXES = ["service-key", "reset", "archive"] as const;
