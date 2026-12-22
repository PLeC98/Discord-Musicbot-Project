// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// .env를 읽지 않는 진입 파일(scripts의 setup-config, launch, check-bot-stopped, 빌드 도구 등)의 첫 줄. 로그 언어를 고른다.
// .env와 연결 파일에서 LOG_LANGUAGE만 읽고 process.env에는 올리지 않는다. 실행기는 { ...process.env }로 봇을 띄우므로, 올리면 다시 시작해도 고친 .env가 봇에 반영되지 않는다.
// 셸 환경이 .env보다 앞선다(process.loadEnvFile과 같은 차례). .env를 읽는 진입은 app/env-bootstrap이 읽은 바로 뒤에 고른다

import fs from "node:fs";
import { parseEnv } from "node:util";
import { readConnection } from "../connection-file.ts";
import { PROJECT } from "../project-paths.ts";
import { readKeyFile } from "../secret-key.ts";
import { chooseLogLanguage } from "./choose-language.ts";

/** .env의 내용. 파일이 없거나 읽지 못하면 빈 객체 */
function envFile(): Record<string, string | undefined> {
  try {
    return parseEnv(fs.readFileSync(PROJECT.env, "utf8"));
  } catch {
    return {};
  }
}

/** 연결 파일에 저장된 LOG_LANGUAGE. 파일이 없거나 풀지 못하면 undefined */
function fromConnection(key: string | undefined): string | undefined {
  try {
    const read = readConnection(PROJECT.connection, key?.trim() || readKeyFile(PROJECT.secretKey));
    return read.state === "ok" ? read.connection.values.LOG_LANGUAGE : undefined;
  } catch {
    return undefined;
  }
}

const file = envFile();
const setting = (name: string) => (name in process.env ? process.env[name] : file[name]);
chooseLogLanguage({ LOG_LANGUAGE: setting("LOG_LANGUAGE")?.trim() || fromConnection(setting("SECRETS_KEY")) });
