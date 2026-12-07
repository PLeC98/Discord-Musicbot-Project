// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 생성 파일 맨 위에 붙일 SPDX 헤더(생성 스크립트와 헤더 검사 테스트가 같이 쓴다).
// 태그 이름과 콜론을 이 파일에 붙여 쓰지 않는다: REUSE 도구는 파일 안 어디든 그 표기를 그 파일의 저작권, 라이선스로 인식한다

const TAG = { copyright: "SPDX-FileCopyrightText", license: "SPDX-License-Identifier" } as const;

/** 이 저장소의 저작권 줄의 값 */
const OWN_COPYRIGHT = "2026 PLeC";
/** 이 저장소의 라이선스 */
const OWN_LICENSE = "AGPL-3.0-or-later";

type Head = { copyright: readonly string[]; license: string };

/** 이 저장소의 파일 */
const OWN: Head = { copyright: [OWN_COPYRIGHT], license: OWN_LICENSE };
/** emojibase-data(MIT)의 이름과 검색어를 담은 이모지 목록(scripts/build-emoji-list) */
const EMOJI_LIST: Head = { copyright: [OWN_COPYRIGHT, "2017-2019 Miles Johnson (emojibase-data)"], license: `${OWN_LICENSE} AND MIT` };

/** 헤더 줄들(주석 기호 없이) */
const headLines = ({ copyright, license }: Head) => [...copyright.map((one) => `${TAG.copyright}: ${one}`), `${TAG.license}: ${license}`];

/** 파일에 쓰는 헤더. line: 줄 주석(//), block: CSS 의 블록 주석. 끝에 빈 줄을 둔다 */
function spdxHeader(style: "line" | "block", head: Head = OWN): string {
  const lines = headLines(head).map((line) => (style === "line" ? `// ${line}` : `/* ${line} */`));
  return `${lines.join("\n")}\n\n`;
}

export { spdxHeader, headLines, OWN, EMOJI_LIST };
export type { Head };
