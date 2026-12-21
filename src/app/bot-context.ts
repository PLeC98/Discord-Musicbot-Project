// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 조립(app/main)이 한 번 만들어 진입점(명령, 핸들러, 이벤트, 대시보드)에 넘기는 것. 디스코드 클라이언트에 매달지 않는다.
// 아래층(usecases, ui, player)은 이것을 통째로 받지 않고 쓰는 필드만 받는다.

import type { Client } from "discord.js";
import type { PlayerRegistry } from "../player/registry.ts";
import type { NowPlayingPanel } from "../ui/now-playing-panel.ts";
import type { SlashCommand } from "./command-loader.ts";
import type { StayKeeper } from "./stay-keeper.ts";
import type { AppEmojis } from "./app-emojis.ts";

type BotContext = {
  client: Client;
  /** 서버마다 플레이어 하나 */
  players: PlayerRegistry;
  panels: NowPlayingPanel;
  /** 켜진 슬래시 명령. 이름으로 */
  commands: ReadonlyMap<string, SlashCommand>;
  /** 24/7 자리 지킴이 */
  stay: StayKeeper;
  /** 앱 이모지 동기화와 운영자 패널의 조작. 디스코드 클라이언트가 준비된 뒤(onReady)에 채운다 */
  appEmojis?: AppEmojis;
  /** 계정 삭제가 쓰는 대시보드 훅. endSessions: 해당 사용자의 모든 로그인 세션을 끝내고 끝낸 수. 대시보드를 띄운 뒤에 채운다 */
  accounts?: { endSessions: (userId: string) => number };
};

export type { BotContext };
