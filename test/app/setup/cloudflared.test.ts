// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/app/setup/cloudflared.ts: 터널 프로그램은 Cloudflare의 서명에 이어지는 것만 받는다. 색인, 목록, 패키지 가운데 하나라도 바뀌면 파일을 남기지 않고 실패한다.
// 픽스처는 패키지 저장소의 InRelease와 amd64 Packages(2026.12.2)

import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkCodeSignature, fetchCloudflared, hasCloudflared, useFetch } from "../../../src/app/setup/cloudflared.ts";
import { PROJECT } from "../../../src/infra/project-paths.ts";
import { errorText } from "../../../src/rules/text/index.ts";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "cloudflared-"));
const dir = path.join(base, "program");
after(() => {
  useFetch(null);
  fs.rmSync(base, { recursive: true, force: true });
});
const fixture = (name: string) => fs.readFileSync(path.join(PROJECT.root, "test", "fixtures", "cloudflared", name), "utf8");
const signal = new AbortController().signal;

/** 주소의 끝마다 답할 글. 없는 주소는 404 */
function serve(files: Record<string, string>): string[] {
  const asked: string[] = [];
  useFetch((async (url: string) => {
    asked.push(String(url));
    const found = Object.entries(files).find(([end]) => String(url).endsWith(end));
    return found ? new Response(found[1]) : new Response("", { status: 404 });
  }) as unknown as typeof fetch);
  return asked;
}
const failsWith = (run: Promise<unknown>, why: RegExp) =>
  assert.rejects(run, (error) => {
    assert.match(String(errorText(error)), why);
    return !fs.existsSync(dir);
  });
const linux = () => fetchCloudflared(dir, { signal }, "linux", "x64");

test("Linux: 색인에서 이어지는 패키지의 SHA-256이 다르면 받지 않는다", async () => {
  const asked = serve({ InRelease: fixture("InRelease"), "/Packages": fixture("Packages"), ".deb": "다른 내용" });
  await failsWith(linux(), /cloudflared_2026\.12\.2_amd64\.deb의 SHA-256이 서명된 목록과 다름/);
  assert.equal(asked.at(-1), "https://pkg.cloudflare.com/cloudflared/pool/main/c/cloudflared/cloudflared_2026.12.2_amd64.deb");
});

test("Linux: 색인이나 목록이 바뀌었으면 패키지를 받기 전에 멈춘다", async () => {
  const changed = serve({ InRelease: fixture("InRelease"), "/Packages": fixture("Packages").replace("a260a36f", "00000000") });
  await failsWith(linux(), /Packages의 SHA-256이 서명된 목록과 다름/);
  serve({ InRelease: fixture("InRelease").replace("1561983d", "00000000") });
  await failsWith(linux(), /서명 확인 실패: 서명이 맞지 않음/);
  assert.ok(!changed.some((url) => url.endsWith(".deb")));
});

test("받지 못하면 파일과 까닭을 알린다", async () => {
  serve({});
  await failsWith(linux(), /InRelease 다운로드 실패: HTTP 404/);
  useFetch((async () => {
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
  }) as unknown as typeof fetch);
  await failsWith(linux(), /InRelease 다운로드 실패: ENOTFOUND/);
});

test("지원하지 않는 운영체제와 아키텍처에서는 쓸 수 없다", () => {
  assert.deepEqual([hasCloudflared("win32", "arm64"), hasCloudflared("linux", "x64"), hasCloudflared("linux", "arm"), hasCloudflared("darwin", "arm64"), hasCloudflared("linux", "riscv64"), hasCloudflared("freebsd", "x64")], [true, true, true, true, false, false]);
});

test("Windows: 서명이 없거나 다른 회사가 서명한 프로그램은 거절한다", { skip: process.platform !== "win32" }, async () => {
  const plain = path.join(base, "plain.exe");
  fs.writeFileSync(plain, "MZ");
  await assert.rejects(checkCodeSignature(plain, signal), /서명자: 없음/);
  await assert.rejects(checkCodeSignature(process.execPath, signal), /Cloudflare의 것이 아님\(Valid, 서명자: OpenJS Foundation\)/);
});

test("macOS: 지정한 CPU의 압축 파일을 받고, 열 수 없으면 파일을 남기지 않는다", async () => {
  const asked = serve({ ".tgz": "다른 내용" });
  await failsWith(fetchCloudflared(dir, { signal }, "darwin", "x64"), /cloudflared-darwin-amd64\.tgz 읽기 실패/);
  assert.deepEqual(asked, ["https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-amd64.tgz"]);
});

test("macOS: 서명이 없거나 다른 회사가 서명한 프로그램은 거절한다", { skip: process.platform !== "darwin" }, async () => {
  const plain = path.join(base, "plain");
  fs.writeFileSync(plain, "plain");
  await assert.rejects(checkCodeSignature(plain, signal), /not signed at all, 서명자: 없음/);
  await assert.rejects(checkCodeSignature("/bin/ls", signal), /Cloudflare의 것이 아님\(.*requirement.*, 서명자: (?!없음)/);
});
