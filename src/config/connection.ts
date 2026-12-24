// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 접속 값의 출처. 환경 변수(.env 포함)가 먼저이고, 없거나 빈 값이면 연결 파일(infra/connection-file), 비밀 키는 키 파일(infra/secret-key)에서 온다.
// 파일의 값은 process.env에 올리지 않는다. 올리면 봇이 띄우는 외부 도구에도 넘어가고, 환경 변수로 정한 값과 구분되지 않는다.
// 파일은 진입 파일만 읽는다(app/env-bootstrap). 테스트는 진입 파일을 import하지 않으므로 실제 파일을 읽지 않는다

import { PROJECT } from "../infra/project-paths.ts";
import { CONNECTION_NAMES, readConnection, type Connection, type ConnectionName, type ConnectionRead } from "../infra/connection-file.ts";
import { isSecretsKey, readKeyFile } from "../infra/secret-key.ts";
import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";

/** 대시보드 포트를 정하지 않았을 때 */
const DEFAULT_DASHBOARD_PORT = 33333;

type Env = Record<string, string | undefined>;
type ConnectionFiles = { secretKey: string; connection: string };

let keyFromFile: string | null = null;
/** 키 파일이 있는데 사용하지 못하는 까닭 */
let keyTrouble: "unreadable" | "invalid" | null = null;
let held: ConnectionRead = { state: "none" };
/** 읽은 두 파일. 읽기 전에는 null */
let loaded: ConnectionFiles | null = null;

const given = (env: Env, name: string) => env[name]?.trim() || null;

/** 두 파일을 읽어 둔다. .env를 process.env에 올린 뒤에 호출한다 */
function loadConnection(env: Env = process.env, files: ConnectionFiles = PROJECT) {
  const key = given(env, "SECRETS_KEY");
  loaded = files;
  keyFromFile = null;
  keyTrouble = null;
  try {
    if (!key) keyFromFile = readKeyFile(files.secretKey);
    if (keyFromFile !== null && !isSecretsKey(keyFromFile)) {
      keyFromFile = null;
      keyTrouble = "invalid";
    }
  } catch {
    keyTrouble = "unreadable";
  }
  held = readConnection(files.connection, key ?? keyFromFile);
}

/** 두 파일이 있는데 사용하지 못하는 까닭. 사용할 수 있거나 파일이 없으면 null */
function connectionProblem(): LogText | null {
  if (keyTrouble) return keyTrouble === "invalid" ? L.config.secretKeyFileInvalid() : L.config.secretKeyUnreadable();
  return held.state === "ok" || held.state === "none" ? null : L.config.connectionLocked({ state: held.state });
}

/** 환경 변수에 두 파일의 값을 합친 것. 설정은 process.env 대신 이것으로 계산한다 */
function configSource(env: Env = process.env): Env {
  const values = held.state === "ok" ? held.connection.values : {};
  const fill: Env = {};
  for (const name of CONNECTION_NAMES) if (!given(env, name) && values[name]?.trim()) fill[name] = values[name];
  if (!given(env, "SECRETS_KEY") && keyFromFile) fill.SECRETS_KEY = keyFromFile;
  return { ...env, ...fill };
}

/** 연결 파일에 저장된 내용. 파일이 없거나 사용하지 못하면 null */
const savedConnection = (): Connection | null => (held.state === "ok" ? held.connection : null);

/** 읽어 둔 두 파일의 위치. 저장할 때 같은 파일에 쓴다. 읽은 적이 없으면 null */
const connectionFiles = () => loaded;

/** 환경 변수나 .env로 정한 값인가. 화면에서 바꿔도 그쪽이 이기므로 읽기 전용으로 표시한다 */
const isPreset = (name: ConnectionName | "SECRETS_KEY", env: Env = process.env) => given(env, name) !== null;

export { loadConnection, connectionProblem, savedConnection, connectionFiles, configSource, isPreset, DEFAULT_DASHBOARD_PORT };
export type { ConnectionFiles };
