// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 첫 설정에서 정한 값의 저장. 비밀 키와 연결 파일은 DB를 열기 전에, 기본 설정과 운영자의 언어는 DB를 연 뒤에 저장한다. 실행 잠금을 쥔 프로세스만 호출한다

import fs from "node:fs";
import path from "node:path";
import * as root from "../../config/index.ts";
import { configSource } from "../../config/connection.ts";
import { addressValues, updateConnection, withValues } from "../../config/connection-save.ts";
import { chooseLogLanguage } from "../../infra/log/choose-language.ts";
import { LOG_LANGUAGES } from "../../infra/log/language.ts";
import { PROJECT } from "../../infra/project-paths.ts";
import { createKeyFile } from "../../infra/secret-key.ts";
import * as tunables from "../../store/tunables.ts";
import * as userSettings from "../../store/user-settings.ts";
import type { Settled } from "./draft.ts";

type Files = { secretKey: string; connection: string; database: string };

/** 비밀 키로 암호화한 것이 들어 있을 수 있는 파일(DB 폴더 기준) */
const LOCKED = ["settings.db", "sessions.db", "erasures.json"];

const hasFiles = (dir: string, pattern: RegExp) => fs.existsSync(dir) && fs.readdirSync(dir).some((name) => pattern.test(name));

/** 비밀 키로 암호화한 것이 남아 있는 파일의 이름. 하나라도 있으면 새 키를 저절로 만들지 않는다(저장해 둔 API 키를 모두 잃는다) */
function lockedLeft({ connection, database }: Files = PROJECT): string[] {
  const names = LOCKED.filter((name) => fs.existsSync(path.join(database, name))).map((name) => `database/${name}`);
  if (hasFiles(path.join(database, "backups"), /\.db$/)) names.push("database/backups");
  return fs.existsSync(connection) ? [path.basename(connection), ...names] : names;
}

/** 새 비밀 키를 만들어 설정에 올린다. 키 파일이 이미 있으면 예외를 던진다 */
function makeKey(files: Files = PROJECT): void {
  createKeyFile(files.secretKey);
  root.reloadConnection(files);
}

/** 정한 값을 연결 파일에 저장하고 설정에 올린다. 환경 변수로 정한 값은 저장하지 않는다. 확정되지 않은 새 주소(trial)는 버린다 */
function saveConnection(settled: Settled, files: Files = PROJECT, now = Date.now()): void {
  const { token, secret, found, address, basics } = settled;
  updateConnection(({ values, savedAt }) => {
    const next = withValues(values, {
      DISCORD_TOKEN: token,
      CLIENT_SECRET: secret,
      ...addressValues(address),
      ...(basics && LOG_LANGUAGES.length > 1 && { LOG_LANGUAGE: basics.log }),
    });
    const at = Object.fromEntries((["DISCORD_TOKEN", "CLIENT_SECRET"] as const).filter((name) => next[name] !== values[name]).map((name) => [name, now]));
    return { appId: found.app.id, values: next, savedAt: { ...savedAt, ...at } };
  }, files);
  chooseLogLanguage(configSource());
}

/** 고른 기본 설정을 운영 설정값에, 직접 고른 진행 언어를 운영자의 개인 언어에 저장한다. 이미 정해 둔 개인 언어와 운영자가 여럿인 앱은 건드리지 않는다 */
function saveChoices({ basics, language, found }: Settled): void {
  if (basics) {
    const { values, revision } = tunables.view();
    tunables.save({ ...values, BOT_LANGUAGE: basics.bot, SPONSORBLOCK_ENABLED: String(basics.sponsorblock), INVITE_COMMAND_ENABLED: String(basics.invite) }, revision);
  }
  const [operator, ...others] = found.operatorIds;
  if (language && operator && !others.length && userSettings.languageOf(operator) === null) userSettings.setLanguage(operator, language);
}

export { lockedLeft, makeKey, saveConnection, saveChoices };
