// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { MessageFlags } from "discord.js";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player" });
import { scheduleDelete } from "../ui/transient-messages.ts";
import { messageOf } from "../rules/error-kind.ts";
import type { GuildTextBasedChannel, RepliableInteraction } from "discord.js";
import type { DrawAdded, Responder } from "../ui/now-playing-panel.ts";
import { post } from "../ui/frame.ts";
import { icon } from "../ui/icons.ts";
import { LIFETIME, postNew, unlessGone } from "../ui/delivery.ts";
import { publicText } from "../ui/language.ts";
import { L } from "../infra/log/text.ts";

/**
 * 곡 추가 결과를 사용자에게 알리는 매체별 어댑터. 코어는 매체를 모르고 아래 두 메서드만 호출한다
 * (대시보드처럼 디스코드에 아무것도 보내지 않는 진입점도 있다).
 *
 *   notifyQueued(draw)     담은 안내(ui/added-notice의 화면)를 그 서버의 언어로 그려 표시한다
 *   dismissPlaceholder()   진입점이 표시한 "검색 중…" 자리표시자를 정리한다 (멱등)
 *
 * 둘 다 예외를 던지지 않는다. 안내 실패가 재생을 망가뜨리면 안 된다.
 * 실패 경로에서는 코어가 dismissPlaceholder를 호출하지 않는다. 진입점이 자리표시자를 오류로 덮어쓸 수 있게.
 */

// 두 번 호출돼도 한 번만 실행되는 정리 함수. 코어와 진입점이 모두 호출할 수 있다.
function onceDismiss(fn: (() => unknown) | null | undefined) {
  let done = false;
  return async () => {
    if (done) return;
    done = true;
    try {
      if (fn) await fn();
    } catch (error) {
      unlessGone(log, L.player.placeholderCleanup())(error);
    }
  };
}

/**
 * 슬래시 명령. 자리표시자("검색 중")는 본인에게만 보이는 응답이라 채널에 남지 않는다. 곡 추가 안내는 모두에게 새로 보내고
 * (채널에 쓸 수 없으면 공개 후속 메시지), 자리표시자는 명령이 끝낼 때 치운다(더 넣기 메뉴로 고치거나 삭제한다).
 * 자리표시자 없이 실행한 명령(/dashboard)은 조용히 확인만 하고 삭제한다
 */
function interactionResponder(interaction: RepliableInteraction): Responder {
  const dismiss = onceDismiss(async () => {
    if (interaction.deferred || interaction.replied) return;
    await interaction.reply({ content: icon("play"), flags: MessageFlags.Ephemeral });
    await interaction.deleteReply();
  });

  return {
    async notifyQueued(draw: DrawAdded) {
      try {
        await postNew(interaction, draw(publicText(interaction.guildId)), LIFETIME.glance);
      } catch (error) {
        log.error(L.player.queueNoticeFailed({ error: messageOf(error) }));
      }
    },

    dismissPlaceholder: dismiss,
  };
}

/**
 * 텍스트 채널. 전용 채널과 검색 선택.
 * 자리표시자가 별도 메시지라 안내로 덮어쓸 수 없어 안내 전에 먼저 치운다.
 * onDismiss는 진입점이 제 자리표시자를 삭제하는 방법이다.
 */
function channelResponder(channel: GuildTextBasedChannel | null | undefined, onDismiss: (() => unknown) | null = null): Responder {
  const dismiss = onceDismiss(onDismiss);

  return {
    async notifyQueued(draw: DrawAdded) {
      await dismiss();
      if (!channel || typeof channel.send !== "function") return;
      try {
        scheduleDelete(await channel.send(post(draw(publicText(channel.guildId)))), LIFETIME.glance);
      } catch (error) {
        log.error(L.player.queueNoticeFailed({ error: messageOf(error) }));
      }
    },

    dismissPlaceholder: dismiss,
  };
}

/** 디스코드 응답이 없는 경로(대시보드). 결과는 호출자가 HTTP 응답으로 전달한다. */
const silentResponder: Responder = {
  async notifyQueued() {
    /* 알릴 곳이 없다. 결과는 호출자가 HTTP 응답으로 */
  },
  async dismissPlaceholder() {
    /* 자리표시자를 표시하지 않았다 */
  },
};

export { interactionResponder, channelResponder, silentResponder };
export const _internals = { onceDismiss };
