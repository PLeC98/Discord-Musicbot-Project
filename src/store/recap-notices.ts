// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 연간 리캡 공지를 맡은 서버와 해(state.db 의 recap_notices). 공지는 한 서버에 한 해 한 번:
// 보내기 전에 claim 으로 먼저 적고, 적었을 때만 보낸다. 보내지 못하면 release 로 지워 다음 계산 때 다시 보낸다

import { stateDb } from "./state-db.ts";

// 열기 전에 호출하면 예외를 던진다
const conn = () => stateDb.get();

/** 그 서버의 그 해 공지를 맡는다. 새로 적었으면 true, 이미 맡은 것이 있으면 false. 쓰지 못하면 예외를 던진다(호출하는 쪽은 보내지 않는다) */
function claimRecapNotice(guildId: string, year: number): boolean {
  return conn().prepare("INSERT OR IGNORE INTO recap_notices (guild_id, year) VALUES (?, ?)").run(guildId, year).changes === 1;
}

/** 맡은 것을 푼다(보내지 못했다) */
function releaseRecapNotice(guildId: string, year: number) {
  conn().prepare("DELETE FROM recap_notices WHERE guild_id = ? AND year = ?").run(guildId, year);
}

export { claimRecapNotice, releaseRecapNotice };
