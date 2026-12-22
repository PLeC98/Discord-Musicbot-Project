// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 연결 파일(userdata/connection.dat): 봇이 디스코드에 접속하고 대시보드를 여는 데 쓰는 값. DB를 열기 전에도, 봇을 켜지 않는 스크립트도 읽으므로 DB가 아니라 파일이다.
// 파일 전체를 비밀 키로 잠근다. 토큰뿐 아니라 주소나 신뢰할 프록시만 바꿔치기해도 풀리지 않는다.
// 로그 언어를 고르기 전에도 읽으므로(log/choose-at-start) 로그 문구를 import하지 않고, 실패는 상태로 반환한다

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { bug } from "./bug.ts";
import { deriveKey, isSecretsKey, keyIdOf } from "./secret-key.ts";

/** 담는 값의 이름. 같은 이름의 환경 변수가 있으면 그쪽이 이긴다(config/connection) */
const CONNECTION_NAMES = ["DISCORD_TOKEN", "CLIENT_SECRET", "DASHBOARD_URL", "DASHBOARD_PORT", "DASHBOARD_HOST", "DASHBOARD_TRUST_PROXY", "LOG_LANGUAGE"] as const;
type ConnectionName = (typeof CONNECTION_NAMES)[number];
type ConnectionValues = Partial<Record<ConnectionName, string>>;
/** 함께 바꾸는 대시보드 주소 값. host, trustProxy: 정하지 않았으면 빈 문자열 */
type AddressBundle = { url: string; port: number; host: string; trustProxy: string };
/**
 * 확정되지 않은 새 주소. 확정할 때까지 values에는 원래 주소가 남아 있어, 이 필드를 모르는 쪽은 원래 주소로 켜진다(dashboard/address-trial).
 * by: 바꾼 운영자의 사용자 id, begun: 이 주소로 봇을 켠 적이 있다
 */
type AddressTrial = { bundle: AddressBundle; by: string; begun: boolean };
/** appId: 토큰을 확인할 때 디스코드가 알려 준 앱 id. savedAt: 토큰과 시크릿을 마지막으로 저장한 시각(ms) */
type Connection = { appId: string | null; values: ConnectionValues; savedAt: { DISCORD_TOKEN?: number; CLIENT_SECRET?: number }; trial?: AddressTrial };
/** none: 파일이 없다, no-key: 비밀 키가 없거나 형식이 잘못됐다, other-key: 다른 키로 잠갔다, broken: 읽지 못하거나 망가졌거나 변조됐다 */
type ConnectionRead = { state: "ok"; connection: Connection } | { state: "none" | "no-key" | "other-key" | "broken" };

// 파일 형식의 버전. 형식을 바꾸면 올린다
const FORMAT = 1;
const AAD = Buffer.from(JSON.stringify(["connection", FORMAT]));
const lockKey = (key: string) => deriveKey(key, "musicbot connection v1 encrypt", 32);

type Sealed = { format: number; keyId: string; iv: string; tag: string; data: string };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function trialOf(data: unknown): AddressTrial | null {
  const { bundle, by, begun } = isRecord(data) ? data : {};
  const { url, port, host, trustProxy } = isRecord(bundle) ? bundle : {};
  if (typeof url !== "string" || typeof port !== "number" || typeof host !== "string" || typeof trustProxy !== "string" || typeof by !== "string") return null;
  return { bundle: { url, port, host, trustProxy }, by, begun: begun === true };
}

/** 푼 내용에서 아는 필드만 고른다 */
function shape(data: unknown): Connection {
  const { appId, values, savedAt, trial: rawTrial } = isRecord(data) ? data : {};
  const trial = trialOf(rawTrial);
  const [texts, times] = [isRecord(values) ? values : {}, isRecord(savedAt) ? savedAt : {}];
  return {
    appId: typeof appId === "string" ? appId : null,
    values: Object.fromEntries(CONNECTION_NAMES.flatMap((name) => (typeof texts[name] === "string" ? [[name, texts[name]]] : []))),
    savedAt: Object.fromEntries((["DISCORD_TOKEN", "CLIENT_SECRET"] as const).flatMap((name) => (typeof times[name] === "number" ? [[name, times[name]]] : []))),
    ...(trial && { trial }),
  };
}

function readConnection(file: string, key: string | null): ConnectionRead {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    return { state: (error as NodeJS.ErrnoException).code === "ENOENT" ? "none" : "broken" };
  }
  if (!key || !isSecretsKey(key)) return { state: "no-key" };
  try {
    const sealed = JSON.parse(text) as Sealed;
    if (sealed.format !== FORMAT) return { state: "broken" };
    if (sealed.keyId !== keyIdOf(key)) return { state: "other-key" };
    const decipher = crypto.createDecipheriv("aes-256-gcm", lockKey(key), Buffer.from(sealed.iv, "base64"), { authTagLength: 16 });
    decipher.setAAD(AAD);
    decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
    const plain = Buffer.concat([decipher.update(Buffer.from(sealed.data, "base64")), decipher.final()]);
    return { state: "ok", connection: shape(JSON.parse(plain.toString("utf8"))) };
  } catch {
    return { state: "broken" };
  }
}

/** 통째로 바꿔 쓴다. 임시 파일에 다 쓴 뒤 이름을 바꾸므로 쓰다가 꺼져도 기존 파일이 남는다. 실행 잠금을 쥔 프로세스만 호출한다 */
function writeConnection(file: string, key: string, connection: Connection) {
  if (!isSecretsKey(key)) throw bug("비밀 키의 형식을 확인하지 않고 연결 파일을 저장하려 함");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", lockKey(key), iv);
  cipher.setAAD(AAD);
  const data = Buffer.concat([cipher.update(JSON.stringify(shape(connection)), "utf8"), cipher.final()]);
  const sealed: Sealed = { format: FORMAT, keyId: keyIdOf(key), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") };
  const part = `${file}.part`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // 남은 임시 파일이 있으면 그 파일의 권한이 유지되므로 지우고 새로 만든다. 0600: 본인만 읽게(POSIX)
  fs.rmSync(part, { force: true });
  const fd = fs.openSync(part, "wx", 0o600);
  try {
    fs.writeFileSync(fd, `${JSON.stringify(sealed)}\n`);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(part, file);
}

export { CONNECTION_NAMES, readConnection, writeConnection };
export type { AddressBundle, AddressTrial, Connection, ConnectionName, ConnectionRead, ConnectionValues };
