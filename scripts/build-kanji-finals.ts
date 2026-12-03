// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 조사 헬퍼(infra/josa)가 쓰는 한자 표(data/kanji-finals.json)를 만든다. 손으로 실행한다.
//   node scripts/build-kanji-finals.ts
//
// 원본은 유니코드 Unihan 데이터베이스의 일본어 읽기(kJapaneseOn 음독, kJapaneseKun 훈독, 로마자)다.
// 한자마다 읽기가 모두 ん(로마자 끝 N)으로 끝나면 "ㄴ 받침", 모두 아니면 "받침 없음"으로 나누고, 갈리면 표에 넣지 않는다
// (그 한자로 끝나는 말은 조사를 괄호 형식으로 둔다). 실행에는 인터넷이 필요하다. 결과물은 저장소에 넣고, 출처와 라이선스는 data/NOTICE에 적는다.

import "../src/infra/log/choose-at-start.ts"; // 다른 import보다 먼저 로그 언어를 고른다
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { PROJECT } from "../src/infra/project-paths.ts";
import { L } from "../src/infra/log/text.ts";
import { asText, logTextError } from "../src/infra/log/log-text.ts";

const SOURCE = "https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip";
const ENTRY = "Unihan_Readings.txt";
const OUT = path.join(PROJECT.data, "kanji-finals.json");

// zip 안의 파일 하나를 꺼낸다. 중앙 디렉터리에서 크기와 위치를 읽고 deflate를 푼다
function unzipEntry(zip: Buffer, name: string) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw logTextError(L.build.kanjiZipEndMissing());
  let at = zip.readUInt32LE(end + 16);
  const count = zip.readUInt16LE(end + 10);
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    if (zip.toString("utf8", at + 46, at + 46 + nameLength) === name) {
      const data = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const body = zip.subarray(data, data + size);
      return method === 8 ? zlib.inflateRawSync(body) : body;
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  throw logTextError(L.build.kanjiZipEntryMissing({ name }));
}

const response = await fetch(SOURCE);
if (!response.ok) throw logTextError(L.build.kanjiSourceFailed({ url: SOURCE, status: response.status }));
const text = unzipEntry(Buffer.from(await response.arrayBuffer()), ENTRY).toString("utf8");

const header = text.split("\n").slice(0, 3).join(" ");
const version = /Unicode Version ([\d.]+)/.exec(header)?.[1];
const date = /Date: (\d{4}-\d{2}-\d{2})/.exec(header)?.[1];
if (!version || !date) throw logTextError(L.build.kanjiVersionUnread({ header }));

const readings = new Map<number, string[]>();
for (const line of text.split("\n")) {
  if (line.startsWith("#")) continue; // 헤더 설명(열 이름도 탭으로 적혀 있다)
  const [cp, field, value] = line.split("\t");
  if (field !== "kJapaneseOn" && field !== "kJapaneseKun") continue;
  const code = Number.parseInt(cp.slice(2), 16);
  readings.set(code, [...(readings.get(code) ?? []), ...value.trim().split(/\s+/)]);
}

let endsN = "";
let endsVowel = "";
for (const [code, list] of [...readings].sort(([a], [b]) => a - b)) {
  const n = list.filter((r) => r.toUpperCase().endsWith("N")).length;
  if (n === list.length) endsN += String.fromCodePoint(code);
  else if (n === 0) endsVowel += String.fromCodePoint(code);
}

// 버전 표기는 data/NOTICE의 출처 줄과 맞춘다
const source = `Unicode Character Database, ${ENTRY} (Unicode ${version}, ${date})`;
fs.writeFileSync(OUT, `${JSON.stringify({ source, endsN, endsVowel })}\n`);
console.log(asText(L.build.kanjiFinalsWritten({ version, date, endsN: [...endsN].length, endsVowel: [...endsVowel].length, file: path.relative(process.cwd(), OUT) })));
