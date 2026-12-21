// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 리캡 공지를 맡은 서버와 기간(state.db의 recap_notice_periods). 공지는 한 서버에 한 기간 한 번:
// 보내기 전에 claim으로 먼저 적고, 적은 기간만 보낸다. 보내지 못하면 release로 지워 다음 계산 때 다시 보낸다

import { stateDb } from "./state-db.ts";

// 열기 전에 호출하면 예외를 던진다
const conn = () => stateDb.get();

/** 그 서버의 여러 기간(기간 키) 공지를 한 트랜잭션으로 맡는다. 새로 적은 기간 키를 반환한다(이미 맡은 것은 빠진다). 쓰지 못하면 예외를 던진다(호출하는 쪽은 보내지 않는다) */
function claimRecapNotices(guildId: string, periods: readonly string[]): string[] {
  const db = conn();
  const insert = db.prepare("INSERT OR IGNORE INTO recap_notice_periods (guild_id, period) VALUES (?, ?)");
  return db.transaction(() => periods.filter((period) => insert.run(guildId, period).changes === 1))();
}

/** 맡은 것을 푼다(보내지 못했다) */
function releaseRecapNotices(guildId: string, periods: readonly string[]) {
  const db = conn();
  const remove = db.prepare("DELETE FROM recap_notice_periods WHERE guild_id = ? AND period = ?");
  db.transaction(() => {
    for (const period of periods) remove.run(guildId, period);
  })();
}

export { claimRecapNotices, releaseRecapNotices };
