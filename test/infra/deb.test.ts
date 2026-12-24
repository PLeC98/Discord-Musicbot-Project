// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/infra/deb.ts: .deb에서 설치 경로로 파일 하나를 꺼낸다. 잘렸거나 다른 형식이면 거절한다

import { test } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { fileInDeb } from "../../src/infra/deb.ts";

function tarOf(files: Record<string, string>): Buffer {
  const blocks = Object.entries(files).map(([name, text]) => {
    const head = Buffer.alloc(512);
    head.write(name, 0);
    head.write(text.length.toString(8).padStart(11, "0"), 124);
    head.write(name.endsWith("/") ? "5" : "0", 156);
    return Buffer.concat([head, Buffer.from(text.padEnd(Math.ceil(text.length / 512) * 512, "\0"))]);
  });
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}
function debOf(entries: Record<string, Buffer>): Buffer {
  const parts = Object.entries(entries).map(([name, data]) => Buffer.concat([Buffer.from(`${`${name}/`.padEnd(48)}${String(data.length).padEnd(10)}\`\n`), data, Buffer.alloc(data.length % 2, "\n")]));
  return Buffer.concat([Buffer.from("!<arch>\n"), ...parts]);
}
const TAR = tarOf({ "./": "", "./usr/bin/": "", "./usr/bin/other": "x".repeat(700), "./usr/bin/tool": "program" });
const DEB = debOf({ "debian-binary": Buffer.from("2.0\n1"), "control.tar.gz": Buffer.from("odd"), "data.tar.gz": zlib.gzipSync(TAR) });

test("설치 경로로 파일을 꺼낸다", () => {
  assert.equal(fileInDeb(DEB, "/usr/bin/tool").toString(), "program");
  assert.equal(fileInDeb(DEB, "/usr/bin/other").length, 700);
});

test("없는 파일, 잘린 아카이브, 다른 형식을 거절한다", () => {
  for (const [deb, file] of [
    [DEB, "/usr/bin/none"],
    [DEB, "/usr/bin"],
    [DEB.subarray(0, DEB.length - 40), "/usr/bin/tool"],
    [Buffer.from("PK\u0003\u0004"), "/usr/bin/tool"],
    [debOf({ "data.tar.xz": Buffer.from("x") }), "/usr/bin/tool"],
    [debOf({ "data.tar.gz": zlib.gzipSync(TAR.subarray(0, 1600)) }), "/usr/bin/tool"],
  ] as const)
    assert.throws(() => fileInDeb(deb, file), /\.deb 패키지 읽기 실패/);
});
