// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 터미널의 칸 수로 글을 자르고 나눈다. 한글과 이모지는 두 칸이라 글자 수로 세면 줄이 어긋난다

import { stripVTControlCharacters } from "node:util";

/** 사람이 보는 한 글자씩 나눈다. 이모지나 자모가 반만 잘리거나 지워지지 않게 한다 */
const LETTERS = new Intl.Segmenter();

/** 터미널에서 차지하는 칸 수. 한글, 한자, 가나, 전각 기호, 이모지는 두 칸, 앞 글자에 얹히거나 보이지 않는 글자는 0칸 */
const cells = (text: string) => [...stripVTControlCharacters(text)].reduce((sum, char) => sum + (/[\p{M}\p{Cf}]/u.test(char) ? 0 : /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Emoji_Presentation}\u3000-\u303f\uff01-\uff60]/u.test(char) ? 2 : 1), 0);

/** 폭(칸)을 넘으면 뒤를 자른다 */
function head(text: string, width: number): string {
  if (cells(text) <= width) return text;
  const chars = [...text];
  while (chars.length && cells(chars.join("")) > width - 1) chars.pop();
  return `${chars.join("")}…`;
}
/** 폭(칸)을 넘으면 앞을 자른다. 입력 중인 글은 끝이 보여야 한다 */
function tail(text: string, width: number): string {
  if (cells(text) <= width) return text;
  const chars = [...text];
  while (chars.length && cells(chars.join("")) > width - 1) chars.shift();
  return `…${chars.join("")}`;
}

/** 띄어쓰기가 없는 글(일본어, 중국어, 태국어)은 폭(칸)마다 끊는다. 주소 같은 ASCII 낱말은 끊지 않는다 */
function pieces(word: string, width: number): string[] {
  if (cells(word) <= width || /^[!-~]+$/.test(word)) return [word];
  const out = [""];
  for (const { segment } of LETTERS.segment(word)) {
    if (cells(out[out.length - 1] + segment) > width) out.push("");
    out[out.length - 1] += segment;
  }
  return out;
}
/** 폭(칸)에 맞춰 띄어쓰기에서 줄을 나눈다 */
function wrapped(text: string, width: number): string[] {
  const rows = [""];
  for (const word of text.split(" ").flatMap((one) => pieces(one, width))) {
    const row = rows[rows.length - 1];
    if (!row) rows[rows.length - 1] = word;
    else if (cells(row) + 1 + cells(word) <= width) rows[rows.length - 1] = `${row} ${word}`;
    else rows.push(word);
  }
  return rows;
}

export { LETTERS, cells, head, tail, wrapped };
