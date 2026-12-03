// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 봇이 그리는 이미지(/system 카드, /queue 썸네일의 번호, 리캡 카드)의 글꼴. 대시보드와 같은 패키지(pnpm catalog로 같은 버전)의 파일을 고치지 않고 읽는다.
// 시스템 글꼴 대체는 OS와 설치된 글꼴마다 달라(한국어 Windows에서도 sans-serif의 한글이 네모로 나올 수 있다) 등록한 이름으로만 쓴다

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/** 등록 이름과 패키지 안의 파일. 글자는 이 순서로 찾는다(라틴은 Google Sans Flex, 한글은 Pretendard) */
const FONTS = [
  { family: "Card Latin", file: "@fontsource-variable/google-sans-flex/files/google-sans-flex-latin-full-normal.woff2" },
  { family: "Card Hangul", file: "pretendard/dist/public/variable/PretendardVariable.ttf" },
] as const;

/** 캔버스 font에 넣는 글꼴 목록 */
const FAMILIES = FONTS.map((one) => `"${one.family}"`).join(", ");

/** 곡 이름의 한자, 가나를 그리는 패키지(일본어가 먼저, 간체자만 있는 글자는 중국어). 유니코드 구간마다 나뉜 조각 파일이라 조각마다 따로 등록한다 */
const CJK_PACKAGES = [
  { pkg: "@fontsource-variable/noto-sans-jp", tag: "JP" },
  { pkg: "@fontsource-variable/noto-sans-sc", tag: "SC" },
] as const;
const SLICE = /-(\d+)-wght-normal\.woff2$/;

/** CJK 조각 글꼴(등록 이름, 파일). 패키지를 아직 설치하지 않았으면 빈 목록(그때는 아래 시스템 글꼴에서 찾는다) */
function cjkSlices(): Array<{ family: string; path: string }> {
  return CJK_PACKAGES.flatMap(({ pkg, tag }) => {
    let dir: string;
    let files: string[];
    try {
      dir = path.join(path.dirname(require.resolve(`${pkg}/package.json`)), "files");
      files = fs.readdirSync(dir);
    } catch {
      // 패키지가 없거나 짜임이 다르면 시스템 글꼴로만 찾는다
      return [];
    }
    return files
      .flatMap((file) => {
        const n = SLICE.exec(file)?.[1];
        return n === undefined ? [] : [{ n: Number(n), file }];
      })
      .sort((a, b) => a.n - b.n)
      .map(({ n, file }) => ({ family: `Card ${tag} ${n}`, path: path.join(dir, file) }));
  });
}
const CJK_SLICES = cjkSlices();

/**
 * 리캡 카드의 글꼴 목록: 등록한 글꼴, CJK 조각 글꼴, 그 뒤에 시스템의 CJK 글꼴. 앞의 것에 없는 글자만 다음 것에서 찾고, 어느 것도 없는 OS에서는 그 글자가 빈 네모로 나온다.
 * 시스템 글꼴은 Windows(Noto Sans JP를 설치했거나 Yu Gothic, Microsoft YaHei), 리눅스(fonts-noto-cjk)의 이름이다
 */
const CJK_FAMILIES = [FAMILIES, ...CJK_SLICES.map((one) => `"${one.family}"`), ...["Noto Sans JP", "Noto Sans CJK JP", "Noto Sans SC", "Noto Sans CJK SC", "Yu Gothic", "Microsoft YaHei"].map((name) => `"${name}"`)].join(", ");

/**
 * 글꼴 스타일(대시보드 규칙과 같다). regular는 본문, medium은 보조 값, strong은 제목과 큰 숫자다. Pretendard에는 둥글기 축이 없어 굵기만 적용된다.
 * 크기 맞춤 축(opsz)은 이미지 안의 글자가 화면에서 11 ~ 30px 정도라 그 사이의 한 값으로 고정한다
 */
const FACES = {
  regular: { weight: 400, variations: `"wght" 400, "ROND" 0, "opsz" 18` },
  medium: { weight: 500, variations: `"wght" 500, "ROND" 0, "opsz" 18` },
  strong: { weight: 600, variations: `"wght" 600, "ROND" 100, "opsz" 18` },
} as const;
type Face = keyof typeof FACES;

const fontPath = (file: string) => require.resolve(file);

export { FONTS, FAMILIES, CJK_SLICES, CJK_FAMILIES, FACES, fontPath };
export type { Face };
