// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 곡을 추가한 안내(응답 템플릿). 일부만 추가했으면(받을 수 없는 곡을 뺐거나 대기열이 찼다) 헤더 줄을 바꾸고 이유를 본문에 이어 적으며 경고 색을 쓴다.

import config from "../config/index.ts";
import { frame } from "./frame.ts";
import type { BotText } from "./text/index.ts";

/** 일부만 추가한 이유. dropped 대기열이 차서 못 넣은 곡 수, skipped 받을 수 없어 뺀 곡 수, total 출처 전체 곡 수(일부만 불러왔을 때), queueLimited 자리가 모자라 목록을 덜 불러옴 */
type AdditionNotice = { dropped?: number; skipped?: number; total?: number | null; queueLimited?: boolean };
/** 추가한 곡. collection은 여러 곡을 추가한 출처의 종류(null이면 한 곡), position은 넣은 첫 곡의 대기열 순번(1부터, 첫 곡을 바로 틀었으면 null) */
type Added = { tracks: Array<{ title?: string | null }>; collection: string | null; insertFirst?: boolean; position?: number | null; notice?: AdditionNotice };

/** T는 그 서버의 문구표(채널에 보이는 안내) */
function addedView(T: BotText, { tracks, collection, insertFirst = false, position = null, notice = {} }: Added) {
  const { dropped = 0, skipped = 0, total = null, queueLimited = false } = notice;
  const head = T.queue.added({ tracks, collection: collection === null ? null : T.labels.collection(collection), total, first: insertFirst, position });
  const warnings = T.queue.addedWarnings({ dropped, skipped, queueLimited, max: config.bot.maxQueueSize });
  if (!warnings.length) return frame({ icon: head.icon, title: head.title, body: head.body });
  const partly = T.queue.partlyAdded();
  return frame({ icon: partly.icon, title: partly.title, body: [head.body, ...warnings].join("\n"), color: "warning" });
}

export { addedView };
export type { Added, AdditionNotice };
