// 봇이 그리는 이미지(/system 카드, /queue 썸네일의 번호)의 글꼴. 대시보드와 같은 패키지(pnpm catalog로 같은 버전)의 파일을 고치지 않고 읽는다.
// 시스템 글꼴 대체는 OS와 설치된 글꼴마다 달라(한국어 Windows에서도 sans-serif의 한글이 네모로 나올 수 있다) 등록한 이름으로만 쓴다

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/** 등록 이름과 패키지 안의 파일. 글자는 이 순서로 찾는다(라틴은 Google Sans Flex, 한글은 Pretendard) */
const FONTS = [
  { family: "Card Latin", file: "@fontsource-variable/google-sans-flex/files/google-sans-flex-latin-full-normal.woff2" },
  { family: "Card Hangul", file: "pretendard/dist/public/variable/PretendardVariable.ttf" },
] as const;

/** 캔버스 font에 넣는 글꼴 목록 */
const FAMILIES = FONTS.map((one) => `"${one.family}"`).join(", ");

/**
 * 리캡 카드의 글꼴 목록: 등록한 글꼴 뒤에 시스템의 CJK 글꼴(곡 이름의 한자, 가나). 등록한 글꼴에 없는 글자만 이 차례로 찾고, 어느 것도 없는 OS에서는 그 글자가 빈 네모로 나온다.
 * Windows(Noto Sans JP를 설치했거나 Yu Gothic, Microsoft YaHei), 리눅스(fonts-noto-cjk)의 이름이다
 */
const CJK_FAMILIES = [FAMILIES, ...["Noto Sans JP", "Noto Sans CJK JP", "Noto Sans SC", "Noto Sans CJK SC", "Yu Gothic", "Microsoft YaHei"].map((name) => `"${name}"`)].join(", ");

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

export { FONTS, FAMILIES, CJK_FAMILIES, FACES, fontPath };
export type { Face };
