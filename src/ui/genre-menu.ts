// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 자동재생 장르 선택 화면. 자동재생 버튼과 `/autoplay`가 같은 것을 표시한다.
// 진입점마다 따로 만들면 한쪽만 고쳐져 어긋난다.

import { ActionRowBuilder, StringSelectMenuBuilder, StringSelectMenuOptionBuilder } from "discord.js";
import { componentEmojiOf } from "../rules/app-emoji-token.ts";
import { emojiBook } from "../store/app-emoji-book.ts";
import * as genreConfig from "../config/genres.ts";
import { AUTOPLAY, customId } from "./custom-ids.ts";
import { frame, reply } from "./frame.ts";
import type { IconKey } from "./icons.ts";
import type { BotText } from "./text/index.ts";

/**
 * 본인에게만 보이는 장르 선택 메시지. 그대로 reply에 넘긴다.
 * 선택한 장르는 지금 플레이어(없으면 새로 만든 것)에 걸므로 세션을 담지 않는다.
 */
function genreSelect(placeholder: string) {
  // 장르 정의는 장르 설정 한 곳에서 관리. 호출할 때마다 읽는다(대시보드에서 저장하면 곧바로 반영)
  const { genres } = genreConfig.genres();

  return (
    new StringSelectMenuBuilder()
      .setCustomId(customId(AUTOPLAY, "genre"))
      .setPlaceholder(placeholder)
      // 보이는 것은 라벨, 선택한 값은 식별자(라벨을 바꿔도 열려 있던 메뉴가 깨지지 않는다). 이모지는 비워 둘 수 있다
      .addOptions(
        Object.entries(genres).map(([id, g]) => {
          const option = new StringSelectMenuOptionBuilder().setLabel(g.label?.trim() || id).setValue(id);
          // 앱 이모지 토큰은 지금 이모지로 찾는다(id, 이름, 아이콘 옛 이름). 찾지 못하면 이모지를 달지 않는다
          const emoji = g.emoji ? componentEmojiOf(g.emoji, emojiBook()) : null;
          return emoji ? option.setEmoji(emoji) : option;
        }),
      )
  );
}

// 장르 메뉴가 달린 화면. 본인에게만 보인다
function withMenu(t: { icon: IconKey; title: string; description: string; placeholder: string }) {
  const container = frame({ icon: t.icon, title: t.title, body: t.description });
  container.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(genreSelect(t.placeholder)));
  return reply(container);
}

/** 켤 때. 장르를 선택하면 그 장르로 켜진다 */
const buildGenreMenu = (T: BotText) => withMenu(T.autoplay.pickGenre());

/**
 * 끌 때. 이미 꺼진 상태를 알리면서, 메뉴가 열려 있는 동안 장르를 다시 선택할 기회를 준다.
 * 선택하면 그 장르로 다시 켜지고(장르 변경), 그냥 두거나 닫으면 꺼진 채로 끝난다.
 */
const buildAutoplayOffMenu = (T: BotText) => withMenu(T.autoplay.turnedOff());

/** 장르를 선택해 켰다(모두에게 보내는 결과). genre는 식별자, 보이는 것은 라벨. by는 선택한 사람 */
function autoplayOn(T: BotText, genre: string, by: { toString(): string }) {
  const t = T.autoplay.turnedOn(genreConfig.labelOf(genre));
  return frame({ icon: t.icon, title: t.title, body: t.description, footer: [`${t.by} ${String(by)}`], divider: true });
}

export { buildGenreMenu, buildAutoplayOffMenu, autoplayOn };
