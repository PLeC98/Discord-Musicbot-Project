// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그 문구: 글꼴, 아이콘, 이모지 목록, 조사 표를 만드는 빌드 도구(scripts/build-*, font-names)의 터미널 출력과 예외

const build = {
  iconsUnknown: ({ names }: { names: string }) => `Material Symbols에 없는 이름: ${names}`,
  discordEmojiWritten: ({ count, file }: { count: number; file: string }) => `앱 이모지 기호 ${count}개 → ${file}`,
  discordCardIconsWritten: ({ count, file }: { count: number; file: string }) => `그리는 이미지의 아이콘 ${count}개 → ${file}`,
  emojiGroupUnknown: ({ name }: { name: string }) => `분류 id가 없는 분류: ${name}. GROUP_IDS와 화면 문구표의 분류 이름에 추가 필요`,
  twemojiListUnread: () => `Twemoji 파일 목록을 읽지 못했다`,
  emojiNotRgi: ({ group, code }: { group: string; code: string }) => `${group}:${code} (RGI 아님)`,
  emojiListWritten: ({ language, total, kb, twemoji }: { language: string; total: number; kb: string; twemoji: string }) => `[${language}] 총 ${total}개, ${kb}KB, @discordapp/twemoji@${twemoji}`,
  emojiDropped: ({ language, count, items, more }: { language: string; count: number; items: string; more: string }) => `[${language}] 뺀 것 ${count}개: ${items}${more}`,
  emojiNoAsset: ({ language, count, items }: { language: string; count: number; items: string }) => `[${language}] 이미지 파일이 없는 것 ${count}개: ${items}`,
  emojiAssetsComplete: ({ language }: { language: string }) => `[${language}] 이미지 파일은 전부 있음`,
  englishFinalsWritten: ({ words, final, rieul, none, file }: { words: number; final: number; rieul: number; none: number; file: string }) => `사전 ${words}낱말 → 받침 ${final} · ㄹ ${rieul} · 받침 없음 ${none} → ${file}`,
  iconFontWritten: ({ count, kb, sourceKb }: { count: number; kb: string; sourceKb: string }) => `기호 ${count}개, 글꼴 ${kb}KB (원본 ${sourceKb}KB)`,
  kanjiZipEndMissing: () => `zip 끝 마커가 없다`,
  kanjiZipEntryMissing: ({ name }: { name: string }) => `zip에 없다: ${name}`,
  kanjiVersionUnread: ({ header }: { header: string }) => `버전 표기를 읽지 못했다: ${header}`,
  kanjiFinalsWritten: ({ version, date, endsN, endsVowel, file }: { version: string; date: string; endsN: number; endsVowel: number; file: string }) => `Unicode ${version} (${date}): ん ${endsN}자 · 모음 ${endsVowel}자 → ${file}`,
  monoReleaseNoZip: ({ tag }: { tag: string }) => `릴리스 ${tag}에 zip이 없습니다`,
  monoReleaseNoLicense: () => `릴리스에 OFL.txt가 없습니다`,
  monoReleaseNoWeight: ({ weight }: { weight: number }) => `릴리스에 ${weight} 굵기 TTF가 없습니다`,
  monoDownloading: ({ name }: { name: string }) => `다운로드 중: ${name}`,
  monoSubsets: ({ weight, count }: { weight: number; count: number }) => `${weight}: 서브셋 ${count}개`,
  monoFontWritten: ({ family, version, count, kb }: { family: string; version: string; count: number; kb: string }) => `${family}(D2Coding ${version}): 서브셋 ${count}개, 모두 ${kb}KB`,
  sansFaceFieldMissing: ({ subset, pattern }: { subset: string; pattern: string }) => `${subset}: 찾지 못했습니다(${pattern})`,
  sansFacesMissing: () => `full.css에서 @font-face를 찾지 못했습니다`,
  sansFontWritten: ({ count, beforeKb, afterKb }: { count: number; beforeKb: number; afterKb: number }) => `서브셋 ${count}개, ${beforeKb}KB → ${afterKb}KB`,
  twemojiToolFailed: ({ command, status }: { command: string; status: string }) => `${command} 실패(종료 코드 ${status})`,
  twemojiPythonMissing: ({ range }: { range: string }) => `파이썬 ${range}를 찾지 못했습니다. 설치하거나 PYTHON 환경 변수로 경로를 지정하세요`,
  twemojiEmojiTestVersion: ({ emoji, twemoji }: { emoji: string; twemoji: string }) => `emoji-test.txt의 버전이 다릅니다(기대 Emoji ${emoji}, Twemoji ${twemoji})`,
  twemojiVenvCreating: ({ dir }: { dir: string }) => `가상환경 만드는 중: ${dir}`,
  twemojiVenvStale: ({ dir, range }: { dir: string; range: string }) => `가상환경의 파이썬이 실행되지 않거나 ${range}가 아니라 지우고 다시 만듦: ${dir}`,
  twemojiSources: ({ twemoji, svgs, emoji }: { twemoji: string; svgs: number; emoji: string }) => `Twemoji ${twemoji}: SVG ${svgs}개, Emoji ${emoji}`,
  twemojiFontWritten: ({ family, kb, codepoints, ligatures, added }: { family: string; kb: string; codepoints: number; ligatures: number; added: number }) => `${family}: ${kb}KB, 문자 ${codepoints}개, 합자 ${ligatures}개(뒤처리로 ${added}개 더함)`,
  fontNotSfnt: ({ tag }: { tag: string }) => `글꼴 하나(sfnt)여야 합니다: ${tag}`,
  fontNameTableMissing: () => `name 테이블이 없습니다`,
  emojiSourceFailed: ({ url, status }: { url: string; status: number }) => `${url} → HTTP ${status}`,
  kanjiSourceFailed: ({ url, status }: { url: string; status: number }) => `${url} → ${status}`,
};

export { build };
