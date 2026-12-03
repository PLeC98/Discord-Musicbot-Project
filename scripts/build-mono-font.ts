// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 대시보드 고정폭 글꼴(D2Coding의 서브셋 수정본)을 만든다. 손으로 실행하고 결과물은 저장소에 넣는다.
//   node scripts/build-mono-font.ts               공식 저장소(naver/d2-coding-font)의 최신 릴리스를 다운로드해 만든다
//   node scripts/build-mono-font.ts <릴리스 zip>  다운로드해 둔 공식 릴리스 zip으로 만든다
//
// 공식 릴리스에는 웹 글꼴이 없고 원본 TTF가 커서, 화면에 나온 글자의 서브셋만 다운로드하도록 woff2 서브셋으로 나눈다.
// 한글, 라틴은 Pretendard의 dynamic subset 경계를 빌린다(자주 쓰는 글자끼리 묶여 있어 한 화면에 필요한 서브셋이 적다).
// 결과: dashboard/src/assets/mono/(서브셋, OFL.txt), dashboard/src/mono.css(@font-face)
//
// D2Coding은 예약된 글꼴 이름(Reserved Font Name) "D2Coding", "D2Coding-Bold"를 단 SIL OFL 1.1이라 서브셋 수정본은 그 이름을 쓸 수 없다(OFL 조건 3).
// 그래서 글꼴 안 이름과 CSS 이름을 FAMILY로 바꾸고, 저작권(0번), 라이선스(13, 14번)는 남긴다

import "../src/infra/log/choose-at-start.ts"; // 다른 import보다 먼저 로그 언어를 고른다
import fs from "node:fs";
import path from "node:path";
import * as fontkit from "fontkit";
import subsetFont from "subset-font";
import * as prettier from "prettier";
import { unzip } from "../src/infra/zip.ts";
import { setNames, LICENSE_NAME_IDS, OFL_NAMES } from "./font-names.ts";
import { codepointsOf, rangeOf } from "./unicode-range.ts";
import { PROJECT } from "../src/infra/project-paths.ts";
import { L } from "../src/infra/log/text.ts";
import { asText, logTextError } from "../src/infra/log/log-text.ts";

const DASHBOARD = path.join(PROJECT.root, "dashboard");
const OUT_DIR = path.join(DASHBOARD, "src", "assets", "mono");
const OUT_CSS = path.join(DASHBOARD, "src", "mono.css");
/** 수정본의 이름. "D2Coding"이 들어가면 안 된다 */
const FAMILY = "Musicbot Mono";
const PRETENDARD_CSS = path.join(DASHBOARD, "node_modules", "pretendard", "dist", "web", "variable", "pretendardvariable-dynamic-subset.css");
const RELEASES = "https://api.github.com/repos/naver/d2-coding-font/releases/latest";
// Pretendard 서브셋에 들지 않은 글자를 묶는 크기(한자는 서브셋 하나에 이만큼)
const REST_CHUNK = 400;
const WEIGHTS = [
  { weight: 400, style: "Regular", file: /^D2Coding\/D2Coding-Ver[\d.]+-\d+\.ttf$/ },
  { weight: 700, style: "Bold", file: /^D2Coding\/D2CodingBold-Ver[\d.]+-\d+\.ttf$/ },
] as const;

/** 원본 이름을 FAMILY로 바꾼다. 1 패밀리, 3 고유 ID, 4 전체, 6 PostScript이고, 원본의 16, 17(선호 패밀리), 20(CID 이름)은 지운다 */
const renamed = (style: string) => ({ 1: FAMILY, 3: `${FAMILY} ${style}`, 4: style === "Regular" ? FAMILY : `${FAMILY} ${style}`, 6: `${FAMILY.replace(/ /g, "")}-${style}`, 16: "", 17: "", 20: "" });

async function releaseZip(): Promise<Buffer> {
  const given = process.argv[2];
  if (given) return fs.readFileSync(given);
  const latest = (await (await fetch(RELEASES, { headers: { Accept: "application/vnd.github+json" } })).json()) as { tag_name: string; assets: Array<{ name: string; browser_download_url: string }> };
  const asset = latest.assets.find((one) => one.name.endsWith(".zip"));
  if (!asset) throw logTextError(L.build.monoReleaseNoZip({ tag: latest.tag_name }));
  console.log(asText(L.build.monoDownloading({ name: asset.name })));
  return Buffer.from(await (await fetch(asset.browser_download_url)).arrayBuffer());
}

/** Pretendard의 서브셋 경계로 나누고, 남은 글자(한자, 가나 일부 등)는 코드 순서로 REST_CHUNK개씩 묶는다 */
function chunksOf(charset: Set<number>): number[][] {
  const css = fs.readFileSync(PRETENDARD_CSS, "utf8");
  const taken = new Set<number>();
  const chunks: number[][] = [];
  for (const [, range] of css.matchAll(/unicode-range:\s*([^;]+);/g)) {
    const cps = codepointsOf(range).filter((cp) => charset.has(cp) && !taken.has(cp));
    for (const cp of cps) taken.add(cp);
    if (cps.length) chunks.push(cps);
  }
  const rest = [...charset].filter((cp) => !taken.has(cp) && cp >= 0x20).sort((a, b) => a - b);
  for (let i = 0; i < rest.length; i += REST_CHUNK) chunks.push(rest.slice(i, i + REST_CHUNK));
  return chunks;
}

async function main() {
  const entries = unzip(await releaseZip(), { maxEntries: 64, maxBytes: 512 * 1024 * 1024 });
  const license = entries.find((one) => one.name === "OFL.txt");
  if (!license) throw logTextError(L.build.monoReleaseNoLicense());

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, "OFL.txt"), license.data);

  const faces: string[] = [];
  let version = "";
  let total = 0;
  for (const { weight, style, file } of WEIGHTS) {
    const entry = entries.find((one) => file.test(one.name));
    if (!entry) throw logTextError(L.build.monoReleaseNoWeight({ weight }));
    version = /Ver([\d.]+)/.exec(entry.name)?.[1] ?? version;
    const source = setNames(entry.data, { ...renamed(style), ...OFL_NAMES });
    const charset = new Set<number>((fontkit.create(source) as fontkit.Font).characterSet);
    const chunks = chunksOf(charset);
    for (const [i, cps] of chunks.entries()) {
      const name = `${weight}-${i}.woff2`;
      const font = await subsetFont(source, String.fromCodePoint(...cps), { targetFormat: "woff2", preserveNameIds: LICENSE_NAME_IDS });
      fs.writeFileSync(path.join(OUT_DIR, name), font);
      total += font.length;
      faces.push(`@font-face {\n  font-family: "${FAMILY}";\n  font-style: normal;\n  font-weight: ${weight};\n  font-display: swap;\n  src: url("./assets/mono/${name}") format("woff2");\n  unicode-range: ${rangeOf(cps)};\n}`);
    }
    console.log(asText(L.build.monoSubsets({ weight, count: chunks.length })));
  }

  const body = `/* SPDX-FileCopyrightText: 2026 PLeC */
/* SPDX-License-Identifier: AGPL-3.0-or-later */

/* ${FAMILY}: D2Coding ${version}(NAVER, SIL OFL 1.1, assets/mono/OFL.txt)의 서브셋 수정본, 예약된 글꼴 이름이라 이름을 바꿨다. 대시보드의 고정폭 글꼴(style.css의 --font-mono).
   손으로 고치지 않는다: node scripts/build-mono-font.ts가 공식 릴리스를 서브셋으로 나눠 만든다. 화면에 나온 글자의 서브셋만 다운로드한다 */
${faces.join("\n")}
`;
  const options = (await prettier.resolveConfig(OUT_CSS)) ?? {};
  fs.writeFileSync(OUT_CSS, await prettier.format(body, { ...options, filepath: OUT_CSS }));
  console.log(asText(L.build.monoFontWritten({ family: FAMILY, version, count: faces.length, kb: (total / 1024).toFixed(0) })));
}

await main();
