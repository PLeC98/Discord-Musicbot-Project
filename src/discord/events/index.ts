// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 디스코드 이벤트 핸들러 전부. 새 핸들러는 여기에 더한다(기동이 이 목록으로 등록한다). 폴더의 파일과 같은지는 테스트가 본다

import channelDelete from "./channel-delete.ts";
import guildDelete from "./guild-delete.ts";
import interactionCreate from "./interaction-create.ts";
import messageHandler from "./message-handler.ts";
import panelPin from "./panel-pin.ts";
import type { AnyClientEvent } from "../../app/main.ts";

const EVENTS: readonly AnyClientEvent[] = [channelDelete, guildDelete, interactionCreate, messageHandler, panelPin];

export { EVENTS };
