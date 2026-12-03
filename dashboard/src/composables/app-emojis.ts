// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 봇의 앱 이모지 목록과, 입력란 경계에서 저장 값의 토큰(<:이름:id>)과 이모지마다 정한 문자(보조 사용자 정의 영역)를 서로 바꾸는 함수.
// 그 문자는 Musicbot App Emoji 글꼴이 이미지로 그린다. 안드로이드가 글자가 아닌 인라인 요소를 선택하지 못해 편집기 대신 이렇게 한다

import { computed, ref } from "vue";
import axios from "axios";
import { tokenOf, tokensIn, type EmojiBook } from "../../../src/rules/app-emoji-token.ts";
import type { AppEmojiItem, AppEmojiList } from "../../../src/dashboard/contract/app-emojis.ts";
import type { Code } from "../../../src/rules/problems.ts";
import { text } from "../text/index.ts";

/** 앱 이모지 전부(아이콘 포함). 읽기 전에는 비어 있다 */
export const appEmojis = ref<AppEmojiItem[]>([]);
/** 운영자 패널에서 더 올릴 수 있는 수(봇 준비 전이면 0) */
export const appEmojiRoom = ref(0);

const FAMILY = "Musicbot App Emoji";
let loading: Promise<boolean> | null = null;
let fontVersion = "";

const book = computed<EmojiBook>(() => ({ emojis: appEmojis.value }));
const byChar = computed(() => new Map(appEmojis.value.map((one) => [one.char, one])));
const byId = computed(() => new Map(appEmojis.value.map((one) => [one.id, one])));

/** 목록을 읽는다(한 번). again이면 다시(올리기, 이름 바꾸기, 지우기 뒤). 읽었으면 true */
export function loadAppEmojis(again = false): Promise<boolean> {
  if (loading && !again) return loading;
  loading = axios
    .get<AppEmojiList>("/api/app-emojis")
    .then(({ data }) => {
      appEmojis.value = data.emojis;
      appEmojiRoom.value = data.room;
      swapFont(data.fontVersion);
      return true;
    })
    .catch(() => {
      // 다음에 다시 읽는다. 그동안 입력란의 토큰은 글자 그대로 보인다
      loading = null;
      return false;
    });
  return loading;
}

// 글꼴은 style.css의 @font-face가 고정 주소로 건다. 같은 탭에서 목록이 바뀌면 새 버전을 하나 더 건다(나중에 더한 것이 앞선다).
// 형식은 @font-face의 tech() 차례를 따른다
function swapFont(version: string) {
  const first = !fontVersion;
  fontVersion = version;
  if (first || typeof FontFace === "undefined") return;
  const knowsTech = CSS.supports("font-tech(color-COLRv0)") || CSS.supports("font-tech(color-SVG)");
  const format = !knowsTech || CSS.supports("font-tech(color-sbix)") ? "sbix" : "svg";
  const face = new FontFace(FAMILY, `url(/api/app-emojis/font.${format}?v=${version})`, { unicodeRange: "U+F0000-FFFFD", display: "block" });
  document.fonts.add(face);
}

/** 저장 값 → 입력란: 찾은 토큰은 그 이모지의 문자로 바꾸고, 찾지 못한 토큰(지운 이모지)은 그대로 둔다 */
export function toChars(text: string): string {
  let out = text;
  for (const { from, to, found } of tokensIn(text, book.value).reverse()) {
    const item = found && "emoji" in found ? byId.value.get(found.emoji.id) : undefined;
    if (item) out = out.slice(0, from) + item.char + out.slice(to);
  }
  return out;
}

/** 입력란 → 저장 값: 앱 이모지 문자를 그 토큰으로 바꾼다 */
export function fromChars(text: string): string {
  return [...text].map((char) => (byChar.value.has(char) ? tokenOf(byChar.value.get(char)!) : char)).join("");
}

/** 찾지 못한 토큰(지웠거나 다른 봇의 이모지)이 있는가 */
export function hasMissing(text: string): boolean {
  return tokensIn(text, book.value).some(({ found }) => !found);
}

/** 앱 이모지 문자가 들어 있는가(복사, 잘라내기를 토큰으로 바꿀 때) */
export const hasAppEmojiChar = (text: string) => [...text].some((char) => byChar.value.has(char));

/** 이미지 주소(움직이는 것은 GIF) */
export const appEmojiImage = (emoji: { id: string; animated: boolean }) => `/api/app-emojis/${emoji.id}.${emoji.animated ? "gif" : "png"}`;

/** 토큰 하나를 찾는다(장르 이모지 입력란 등). 못 찾으면 null */
export function appEmojiOf(token: string): AppEmojiItem | null {
  const [hit] = tokensIn(token, book.value);
  return hit?.found && "emoji" in hit.found ? (byId.value.get(hit.found.emoji.id) ?? null) : null;
}

/** 디스코드 이모지 이름 규칙 */
const NAME = /^\w{2,32}$/;

/** 이름 문제 코드(화면이 본 것, 봇이 거절한 것) → 입력란 아래 짧은 글. 이름 문제가 아니면 null */
export const nameIssueText = (code: string | null | undefined): string | null => (code && Object.hasOwn(text.appEmojis.nameIssue, code) ? text.appEmojis.nameIssue[code] : null);

/** 화면이 미리 본 이름의 문제 코드(형식, 다른 이모지가 쓰는 이름). 없으면 null. taken: 다른 이모지의 이름 → 봇 아이콘인가 */
export function nameProblem(name: string, taken: ReadonlyMap<string, boolean>): Code | null {
  if (!NAME.test(name)) return "emoji-name-bad";
  if (!taken.has(name)) return null;
  return taken.get(name) ? "emoji-name-reserved" : "emoji-name-taken";
}
