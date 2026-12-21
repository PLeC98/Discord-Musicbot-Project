// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { FolderColor } from "../../../src/rules/guild-layout.ts";

/** 폴더 색의 CSS 값(style.css 의 --folder-*, 밝기마다 따로). 고르지 않았으면 테마 색 */
export const folderColor = (color: FolderColor | null) => (color ? `var(--folder-${color})` : "var(--md-primary)");
