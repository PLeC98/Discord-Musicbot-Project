// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 조사 헬퍼(infra/josa)가 쓰는 영어 끝소리 표(data/english-finals.json)를 만든다. 손으로 실행한다.
//   node scripts/build-english-finals.ts
//
// 원본은 CMU 발음 사전(개발 의존성 cmu-pronouncing-dictionary)이다. 조사 헬퍼는 사전에 없는 말을 철자로 추산하고 대문자 약어는 글자 이름으로 읽으므로,
// 표에는 그 추산이 사전과 다른 단어만 넣는다. 사전 전체를 들고 있을 때와 판정이 같다.
// 결과물은 저장소에 넣고, 출처와 라이선스는 data/NOTICE에 적는다.

import "../src/infra/log/choose-at-start.ts"; // 다른 import보다 먼저 로그 언어를 고른다
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { PROJECT } from "../src/infra/project-paths.ts";
import { tableOf } from "../src/infra/english-final.ts";
import { L } from "../src/infra/log/text.ts";
import { asText } from "../src/infra/log/log-text.ts";

const OUT = path.join(PROJECT.data, "english-finals.json");

const { dictionary } = await import("cmu-pronouncing-dictionary");
const { version } = createRequire(import.meta.url)("cmu-pronouncing-dictionary/package.json") as { version: string };

const table = tableOf(dictionary, `cmu-pronouncing-dictionary ${version}`);
fs.writeFileSync(OUT, `${JSON.stringify(table)}\n`);
const count = (words: string) => (words ? words.split(" ").length : 0);
console.log(asText(L.build.englishFinalsWritten({ words: Object.keys(dictionary).length, final: count(table.final), rieul: count(table.rieul), none: count(table.none), file: path.relative(process.cwd(), OUT) })));
