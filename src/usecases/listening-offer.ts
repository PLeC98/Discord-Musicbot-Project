// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 개인 청취 기록을 켜라는 안내를 누구에게 띄우는가. 켠 적이 있는 사람과 거절한 사람에게는 띄우지 않고, 거절하지 않고 닫은 사람에게는 OFFER_QUIET_MS 동안 띄우지 않는다.
// 그 사람에게만 보이는 안내에 쓴다(채널에 올리는 공지는 누가 봤는지 알 수 없다). 디스코드와 대시보드가 같은 기록을 쓴다

import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player", sub: "listening" });
import * as userSettings from "../store/user-settings.ts";
import { OFFER_QUIET_MS } from "../rules/listening.ts";
import { messageOf } from "../rules/error-kind.ts";
import type { Code } from "../rules/problems.ts";
import { L } from "../infra/log/text.ts";

// 켠 적이 있다. 사용 중지하거나 기록을 지워도 남는다(계정을 삭제할 때만 지워진다)
const optedIn = (userId: string) => userSettings.agreedAtOf(userId) !== null || userSettings.listeningOf(userId) !== null;

/** 지금 안내를 띄울 사람인가 */
function offerDue(userId: string, at = Date.now()): boolean {
  if (optedIn(userId)) return false;
  const offer = userSettings.offerOf(userId);
  return !offer || (!offer.declined && at - offer.at >= OFFER_QUIET_MS);
}

/** 안내를 닫았다고 적는다. declined: 다시 안내하지 않는다(거절해도 직접 켤 수 있다). 켠 적이 있거나 이미 거절했으면 그대로 두고, 닫아서 쉬는 동안 다시 닫아도 기간을 늘리지 않는다 */
function closeOffer(userId: string, declined: boolean, at = Date.now()): { ok: true } | { ok: false; code: Extract<Code, "settings-save-failed"> } {
  if (optedIn(userId) || userSettings.offerOf(userId)?.declined) return { ok: true };
  if (!declined && !offerDue(userId, at)) return { ok: true };
  try {
    userSettings.update(userId, { listeningOffer: { at, declined } });
  } catch (error) {
    log.error(L.player.personalListeningSaveFailed({ userId, error: messageOf(error) }));
    return { ok: false, code: "settings-save-failed" };
  }
  return { ok: true };
}

/** 닫은 뒤 OFFER_QUIET_MS가 지난 기록을 지운다(안내한 적 없음으로 돌아간다) */
function expireOffers(at = Date.now()) {
  try {
    userSettings.dropClosedOffers(at - OFFER_QUIET_MS);
  } catch (error) {
    log.warn(L.player.listeningOfferExpireFailed({ error: messageOf(error) }));
  }
}

export { offerDue, closeOffer, expireOffers };
