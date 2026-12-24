// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// REUSE.toml: 헤더를 달지 않은 파일은 모두 REUSE.toml에 저작권과 라이선스를 적는다(CI의 reuse lint에 걸리기 전에 로컬에서 누락을 찾는다)

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
// 라이선스 전문은 reuse가 검사하지 않는다(LICENSES 폴더, 이름이 LICENSE로 시작하는 파일)
const LICENSE_TEXT = /^LICENSES\/|(^|\/)LICENSE([-.][^/]*)?$/;

/** REUSE의 경로 패턴: *는 폴더 안에서만, **는 하위 폴더까지 */
const patternOf = (glob: string) =>
  new RegExp(
    `^${glob
      .split(/(\*\*|\*)/)
      .map((part) => (part === "**" ? ".*" : part === "*" ? "[^/]*" : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")))
      .join("")}$`,
  );

test("헤더가 없는 파일은 모두 REUSE.toml에 있다", () => {
  const toml = fs.readFileSync(path.join(ROOT, "REUSE.toml"), "utf8").replace(/^\s*#.*$/gm, "");
  const globs = [...toml.matchAll(/^path = (\[[^\]]*\]|"[^"]*")/gm)].flatMap(([, value]) => [...value.matchAll(/"([^"]+)"/g)].map(([, one]) => patternOf(one)));
  assert.ok(globs.length > 20, "읽은 패턴 수");
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
  const missing = files.filter((file) => !LICENSE_TEXT.test(file) && file !== "REUSE.toml" && !globs.some((glob) => glob.test(file)) && fs.existsSync(path.join(ROOT, file)) && !fs.readFileSync(path.join(ROOT, file), "utf8").slice(0, 2000).includes("SPDX-License-Identifier"));
  assert.deepEqual(missing, []);
});
