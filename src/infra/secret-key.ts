// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 비밀 키(SECRETS_KEY, base64로 인코딩한 32바이트). 대시보드에 저장한 비밀값과 연결 파일(infra/connection-file)을 잠그는 키를 모두 여기서 파생한다.
// 키는 환경 변수, .env, 키 파일(userdata/secret.key) 순서로 찾는다(순서는 config/connection이 정한다). 로그 언어를 고르기 전에도 쓰므로 로그 문구를 import하지 않는다

import crypto from "crypto";
import fs from "fs";
import path from "path";

/** 키 길이(바이트). base64로 적는다 */
const SECRETS_KEY_BYTES = 32;

/** 운영자에게 알려 줄 만드는 명령. 출력을 .env의 SECRETS_KEY= 뒤에 넣는다 */
const SECRETS_KEY_COMMAND = `node -e "console.log(require('node:crypto').randomBytes(${SECRETS_KEY_BYTES}).toString('base64'))"`;

function newSecretsKey() {
  return crypto.randomBytes(SECRETS_KEY_BYTES).toString("base64");
}

/** base64로 적은 32바이트인가. 다시 적었을 때 같은 문자열이어야 한다(잘린 값, 다른 글자가 섞인 값을 막는다) */
function isSecretsKey(value: string) {
  const text = value.trim();
  const bytes = Buffer.from(text, "base64");
  return bytes.length === SECRETS_KEY_BYTES && bytes.toString("base64") === text;
}

/** 용도마다 다른 키를 파생한다(HKDF-SHA256). info를 바꾸면 그 용도로 잠가 둔 것을 풀지 못한다 */
const deriveKey = (key: string, info: string, bytes: number) => Buffer.from(crypto.hkdfSync("sha256", Buffer.from(key, "base64"), Buffer.alloc(0), info, bytes));

/** 키 지문. 잠근 데이터 옆에 저장해 다른 키로 잠갔는지 구분한다. 키는 드러나지 않는다 */
const keyIdOf = (key: string) => deriveKey(key, "musicbot secrets v1 key-id", 8).toString("hex");

/** 키 파일의 내용. 없으면 null, 형식은 보지 않는다. 있는데 읽지 못하면 예외를 던진다(없는 것으로 보면 새 키를 만들게 된다) */
function readKeyFile(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** 새 키를 만들어 저장하고 반환한다. 이미 있으면 덮어쓰지 않고 예외를 던진다. 0600: 본인만 읽게(POSIX. Windows는 폴더 권한을 따른다) */
function createKeyFile(file: string): string {
  const key = newSecretsKey();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fd = fs.openSync(file, "wx", 0o600);
  try {
    fs.writeFileSync(fd, `${key}\n`);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  return key;
}

export { SECRETS_KEY_BYTES, SECRETS_KEY_COMMAND, newSecretsKey, isSecretsKey, deriveKey, keyIdOf, readKeyFile, createKeyFile };
