// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 안내(ui/text/notice의 Notice)를 테스트에서 문자열로 적는다: 첫 줄은 경고 수준과 헤더 줄(아이콘과 제목), 본문은 다음 줄

import { headOf } from "../../src/ui/frame.ts";
import type { Notice } from "../../src/ui/text/notice.ts";

/** 헤더 줄과 본문의 글자만(아이콘 없이) */
const plainText = (notice: Notice) => (notice.body ? `${notice.title}\n${notice.body}` : notice.title);

const shown = (notice: Notice) => `${notice.severity} ${headOf(notice)}${notice.body ? `\n${notice.body}` : ""}`;

export { shown, plainText };
