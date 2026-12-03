// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 봇의 앱 이모지 전부를 메모리에 두고, 설정에 적힌 토큰을 찾을 때 쓴다.
// 아이콘의 옛 이름과 유니코드는 app이 넣는다(이 층은 ui를 import할 수 없다).
import type { AppEmoji, EmojiBook } from "../rules/app-emoji-token.ts";

let emojis: readonly AppEmoji[] = [];
let fallbacks: Pick<EmojiBook, "former" | "iconUnicode"> = {};

/** 앱의 이모지 목록을 통째로 교체한다 */
function useAppEmojis(next: readonly AppEmoji[]) {
  emojis = next.map(({ id, name, animated }) => ({ id, name, animated }));
}

/** 아이콘의 옛 이름과 유니코드(찾지 못한 아이콘 토큰을 대신할 것). app이 한 번 넣는다 */
function useIconFallbacks(next: Pick<EmojiBook, "former" | "iconUnicode">) {
  fallbacks = next;
}

const appEmojis = (): readonly AppEmoji[] => emojis;

/** 지금 목록과 아이콘의 옛 이름, 유니코드로 찾는다 */
const emojiBook = (): EmojiBook => ({ emojis, ...fallbacks });

export { useAppEmojis, useIconFallbacks, appEmojis, emojiBook };
