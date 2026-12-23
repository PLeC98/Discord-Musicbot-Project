// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 첫 설정(app/setup)의 테스트가 쓰는 가짜 디스코드와 터미널. 토큰은 "<앱>.<아무 글자>", 시크릿은 "<앱>-<아무 글자>"가 맞는 값이다

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import type { Checks, Known } from "../../src/app/setup/draft.ts";
import type { SetupIo } from "../../src/app/setup/run.ts";
import type { FoundApp } from "../../src/dashboard/connection-checks.ts";
import type { AddressView, Basics, Permissions } from "../../src/dashboard/contract/setup.ts";

/** 정해져 있는 값이 없는 첫 실행 */
export const NONE: Known = { token: null, appId: null, secret: null, address: null, port: null, basics: false };
export const BASICS: Basics = { bot: "ko", log: "ko", sponsorblock: true, invite: true };

/** 그 앱의 응답. 돌아올 주소는 http://localhost:33333만 등록했다 */
export const foundOf = (id: string): FoundApp => ({
  app: { id, name: `봇 ${id}`, iconUrl: null, operator: "owner", team: null },
  intents: { messageContent: false, guildMembers: false, approval: false },
  userInstall: true,
  redirects: ["http://localhost:33333/auth/callback"],
  operatorIds: ["1"],
  raw: { id },
});

export function checksOf(): Checks {
  const changed = new Map<string, Partial<Permissions>>();
  const appOf = (id: string): FoundApp => {
    const { userInstall, ...intents } = { messageContent: false, guildMembers: false, userInstall: true, ...changed.get(id) };
    return { ...foundOf(id), intents: { ...intents, approval: false }, userInstall };
  };
  return {
    token: async (value, appId) => {
      const [id, rest] = value.split(".");
      if (!rest) return { reason: "token-wrong", status: 401 };
      return appId && appId !== id ? { reason: "other-app" } : appOf(id);
    },
    permissions: async (token, want) => {
      const [id] = token.split(".");
      changed.set(id, { ...changed.get(id), ...want });
      return appOf(id);
    },
    address: async (raw, port): Promise<AddressView | { reason: "address-bad" }> => {
      if (raw && !URL.canParse(raw)) return { reason: "address-bad" };
      return raw && !raw.includes("localhost") ? { url: raw, port: port ?? 0, kind: "https" } : { url: `http://localhost:${port}`, port: port ?? 0, kind: "local" };
    },
    secret: async (value, appId) => (value.startsWith(`${appId}-`) ? null : { reason: "secret-wrong", status: 401 }),
  };
}

/** 묻는 줄마다 다음 답을 넣는 가짜 터미널과 바깥 경계. opened: 브라우저로 연 주소 */
export function fakeSetupIo(keys: string[], onOpen: (url: string) => void = () => undefined) {
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => stdin });
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 80 });
  let printed = "";
  stdout.on("data", (chunk: Buffer) => {
    const text = chunk.toString();
    printed += text;
    if (/: $/.test(stripVTControlCharacters(text)) && keys.length) setImmediate(() => stdin.write(keys.shift()!));
  });
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), "setup-run-"));
  const opened: string[] = [];
  const io = { proc: { stdin, stdout }, env: { DISPLAY: ":0" }, checks: checksOf(), dist, tunnel: { available: () => false, dir: path.join(dist, "program") }, openBrowser: (url: string) => (opened.push(url), onOpen(url)) } as unknown as SetupIo;
  return { io, stdin, opened, printed: () => stripVTControlCharacters(printed), clean: () => fs.rmSync(dist, { recursive: true, force: true }) };
}
