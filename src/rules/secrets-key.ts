// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// .env의 SECRETS_KEY(비밀값 암호화 키) 형식과 만들기.

import crypto from "crypto";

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

export { SECRETS_KEY_BYTES, SECRETS_KEY_COMMAND, newSecretsKey, isSecretsKey };
