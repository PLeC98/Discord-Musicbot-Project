// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 카드(JPEG) 응답. 대시보드 이야기의 공유가 받는다. 그리기는 워커 하나가 차례로 하므로 모두가 기다리는 수에 상한을 두고(넘으면 503),
// 한 사람은 한 장씩만 기다리며, 사람마다 따로 센다(일반 API 한도에 더해). 카드에 들어가는 값은 리캡 응답과 같은 거르기를 지난 리캡에서만 나온다

import type { Response } from "express";
import { keptRecapCard, recapCardImage, type RecapCardInput } from "../ui/recap-card/view.ts";
import { limiter } from "./rate-limits.ts";
import { isCardStyle, type CardStyle } from "../rules/recap-look.ts";

/** 모두가 동시에 기다릴 수 있는 그리기 수 */
const PENDING_MAX = 4;
/** 한 사람이 한도 구간(dashboard.rateLimit.windowMs)마다 받을 수 있는 카드 수 */
const CARD_MAX = 20;

const waitingUsers = new Set<string>();

/** 사람마다 카드 받기를 세는 미들웨어 */
const cardLimiter = limiter(() => CARD_MAX);

/**
 * 카드를 그려 보낸다(그려 둔 것이 있으면 그것). 열리지 않은 리캡이면 404, 그 사람이 이미 기다리는 중이거나 그리는 줄이 차 있거나 그리지 못하면 503.
 * 브라우저에 남기지 않는다(같은 기기에서 다음에 로그인한 사람에게 이전 사람의 카드가 보이지 않게)
 */
async function sendRecapCard(res: Response, userId: string, input: RecapCardInput) {
  if (!input.recap.opened) return res.status(404).end();
  // 이미 그려 둔 카드는 그리는 줄을 잡지 않고 바로 보낸다(줄이 차 있어도)
  const kept = keptRecapCard(input);
  if (kept) return res.set("Cache-Control", "no-store").type("image/jpeg").send(kept);
  if (waitingUsers.has(userId) || waitingUsers.size >= PENDING_MAX) return res.status(503).end();
  waitingUsers.add(userId);
  try {
    const image = await recapCardImage(input);
    if (!image) return res.status(404).end();
    res.set("Cache-Control", "no-store");
    return res.type("image/jpeg").send(image);
  } catch {
    // 그리기 실패는 그리기 워커가 로그에 남긴다
    return res.status(503).end();
  } finally {
    waitingUsers.delete(userId);
  }
}

/** 카드 바탕 쿼리(style). 없으면 대표 색, 정해 둔 값이 아니면 null(잘못된 요청) */
function cardStyleOf(value: unknown): CardStyle | null {
  if (value === undefined) return "art";
  return isCardStyle(value) ? value : null;
}

export { sendRecapCard, cardLimiter, cardStyleOf };
