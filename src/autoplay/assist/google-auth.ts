// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 구글 서비스 계정 → 액세스 토큰.
//
// 버텍스 AI는 API 키를 안 받는다. 서비스 계정 JSON으로 JWT를 만들어 서명하고,
// 그것을 구글 토큰 엔드포인트에 내밀어 한 시간짜리 액세스 토큰을 받아 쓴다.
//
// 이 파일이 다루는 것은 이 기능에서 가장 값비싼 비밀이다. private_key는 어떤 경로로도
// 밖으로 나가면 안 된다. 오류 메시지에도, 로그에도, 화면에도.
// 그래서 여기서 던지는 오류는 우리가 쓴 문구뿐이고, 구글 응답은 본문 앞부분만 담는다.

import crypto from "crypto";
import { plain, rule, type RuleCode } from "../../rules/rule-problem.ts";
import { ruleError } from "../../rules/text/index.ts";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/cloud-platform";
const LIFETIME_SEC = 3600;
// 만료 직전에 쓰면 요청이 가는 사이에 죽는다. 조금 일찍 새로 받는다.
const EARLY_MS = 60_000;

/** 서비스 계정 JSON에서 읽는 필드 */
type Account = { client_email: string; private_key: string; token_uri?: string; project_id?: string };

const b64url = (input: string) => Buffer.from(input).toString("base64url");

// 서비스 계정을 읽지 못하거나 토큰을 받지 못한 이유
const accountError = (code: RuleCode) => ruleError(rule(code));

/**
 * 서비스 계정 JSON을 읽는다. 내용을 통째로 받는다(비밀 표에 암호화해 둔 것).
 * 파일 경로는 받지 않는다. 경로만 감추면 private_key가 디스크에 그대로 남는다
 */
function readAccount(where: unknown): Account {
  const raw = String(where || "").trim();
  if (!raw) throw accountError("ai-account-missing");
  if (!raw.startsWith("{")) throw accountError("ai-account-not-json");

  let account: Partial<Account> | null;
  try {
    account = JSON.parse(raw);
  } catch {
    throw accountError("ai-account-broken");
  }

  const { client_email, private_key } = account ?? {};
  if (!client_email || !private_key) throw accountError("ai-account-fields");
  return { ...account, client_email, private_key };
}

// 키는 client_email
const cache = new Map<string, { token: string; expiresAt: number }>();

/**
 * 액세스 토큰을 받는다. 한 시간짜리라 받아 두고 만료 직전까지 그대로 쓴다.
 */
async function accessToken(where: unknown, { timeoutMs = 15000, fetch: send = fetch }: { timeoutMs?: number; fetch?: typeof fetch } = {}): Promise<string> {
  const account = readAccount(where);

  const held = cache.get(account.client_email);
  if (held && held.expiresAt - EARLY_MS > Date.now()) return held.token;

  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: account.client_email,
    scope: SCOPE,
    aud: account.token_uri || TOKEN_URL,
    iat: now,
    exp: now + LIFETIME_SEC,
  };

  const signing = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify(claims))}`;
  let signature;
  try {
    signature = crypto.createSign("RSA-SHA256").update(signing).sign(account.private_key, "base64url");
  } catch {
    // 오류에 키가 섞여 나올 수 있다. 저쪽 문구를 그대로 담지 않는다
    throw accountError("ai-google-sign-failed");
  }

  const res = await send(account.token_uri || TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${signing}.${signature}` }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await res.text();
  // 응답 본문은 바깥 글이라 이유(plain)로 담는다. 화면에 내보내는 쪽(assist/mask)이 바깥 글에서 키를 가린다
  if (!res.ok) throw ruleError(rule("ai-google-token-http", { status: res.status }, plain(text.slice(0, 200))));

  let token: { access_token?: string; expires_in?: unknown } | null;
  try {
    token = JSON.parse(text);
  } catch {
    throw accountError("ai-google-token-unreadable");
  }
  if (!token?.access_token) throw accountError("ai-google-token-missing");

  cache.set(account.client_email, {
    token: token.access_token,
    expiresAt: Date.now() + (Number(token.expires_in) || LIFETIME_SEC) * 1000,
  });
  return token.access_token;
}

/** 이 서비스 계정의 프로젝트(설정에 안 적었으면 JSON 것을 쓴다). */
function projectOf(where: unknown): string {
  try {
    return readAccount(where).project_id || "";
  } catch {
    // 같은 오류를 실제 요청의 accessToken이 다시 던지고, 그때 warn으로 남는다
    return "";
  }
}

/** 받아 둔 토큰. 가려야 할 것이라 바깥에서도 알아야 한다(assist/mask). */
const heldTokens = () => [...cache.values()].map((one) => one.token).filter(Boolean);

export { accessToken, projectOf, heldTokens, readAccount };
export const _reset = () => cache.clear();
