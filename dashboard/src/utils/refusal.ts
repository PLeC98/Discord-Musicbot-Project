// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 토큰, 시크릿, 대시보드 주소가 거절된 까닭의 글. 첫 설정 화면과 접속 정보 카드가 같이 쓴다

import type { ConnectionRefusal } from "../../../src/dashboard/contract/connection.ts";
import { text } from "../text/index.ts";

/** 디스코드의 상태 코드와 DNS 결과는 그대로 붙인다 */
export function refusalText({ reason, status, detail }: ConnectionRefusal): string {
  const more = reason === "discord" && status ? ` (HTTP ${status})` : detail ? ` (${detail})` : "";
  return `${{ ...text.setup.problems, ...text.connection.problems }[reason]}${more}`;
}
