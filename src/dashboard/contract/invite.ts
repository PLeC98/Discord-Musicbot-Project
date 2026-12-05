// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버와 화면이 주고받는 모양: 봇 초대(/api/invite)

import type { GuildsUnavailable } from "./guilds.ts";

/** 초대할 수 있는 서버 하나. icon은 백엔드가 만든 서버 아이콘 주소(없으면 null), inviteUrl은 그 서버를 미리 고른 초대 링크 */
type InviteRow = { id: string; name: string; icon: string | null; inviteUrl: string };

/** 초대 화면. ready: 서버 관리 권한이 있고 봇이 없는 서버들, relogin: 디스코드에서 서버 목록을 받으려면 다시 로그인해야 한다(unavailable 의 reason 은 no-token 이나 rejected) */
type InviteList = { state: "ready"; guilds: InviteRow[] } | { state: "relogin"; unavailable: GuildsUnavailable };

export type { InviteRow, InviteList };
