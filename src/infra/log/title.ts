// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그에 적는 곡 제목. 출처가 제목을 주지 않았으면(null) 제목 없음으로 적는다

import { L } from "./text.ts";
import { asText } from "./log-text.ts";

const logTitle = (title: string | null | undefined) => title ?? asText(L.log.untitled());

export { logTitle };
