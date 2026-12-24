// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 연결 파일을 고쳐 저장하고 설정에 올린다. 첫 설정(app/setup)과 운영자 패널의 접속 정보 카드가 쓴다. 실행 잠금을 쥔 프로세스만 호출한다

import * as root from "./index.ts";
import { connectionFiles, DEFAULT_DASHBOARD_PORT, isPreset, savedConnection, type ConnectionFiles } from "./connection.ts";
import { bug } from "../infra/bug.ts";
import { writeConnection, type AddressBundle, type Connection, type ConnectionName, type ConnectionValues } from "../infra/connection-file.ts";

const EMPTY: Connection = { appId: null, values: {}, savedAt: {} };

/** 저장된 내용을 change가 반환한 것으로 바꾼다. 저장하지 못하면 예외를 던지고 파일은 그대로다 */
function updateConnection(change: (saved: Connection) => Connection, files: ConnectionFiles | null = connectionFiles()): void {
  const { key } = root.default.secrets;
  if (!files || !key) throw bug("연결 파일을 읽거나 비밀 키를 만들기 전에 저장하려 함");
  writeConnection(files.connection, key, change(savedConnection() ?? EMPTY));
  root.reloadConnection(files);
}

/** 값을 바꾼다. 빈 문자열이면 저장된 값을 지우고, 환경 변수로 정한 값은 저장하지 않는다(그쪽이 늘 이긴다) */
function withValues(values: ConnectionValues, changes: ConnectionValues): ConnectionValues {
  const next = { ...values };
  for (const [name, value] of Object.entries(changes) as [ConnectionName, string][]) {
    if (isPreset(name)) continue;
    if (value) next[name] = value;
    else delete next[name];
  }
  return next;
}

/** 대시보드 주소에서 저장할 값. 기본값이면 빈 문자열이다(주소는 나중에 포트만 바꿔도 따라간다) */
function addressValues({ url, port }: Pick<AddressBundle, "url" | "port">): ConnectionValues {
  return {
    DASHBOARD_PORT: port === DEFAULT_DASHBOARD_PORT ? "" : String(port),
    DASHBOARD_URL: url === `http://localhost:${port}` ? "" : url,
  };
}

export { updateConnection, withValues, addressValues };
