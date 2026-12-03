// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 슬래시 명령 전부. 새 명령은 여기에 더한다(등록, 배포가 이 목록을 쓴다). 폴더의 파일과 같은지는 테스트가 본다

import stay from "./247.ts";
import normalize from "./normalize.ts";
import autoplay from "./autoplay.ts";
import clear from "./clear.ts";
import dashboard from "./dashboard.ts";
import help from "./help.ts";
import highlight from "./highlight.ts";
import invite from "./invite.ts";
import language from "./language.ts";
import join from "./join.ts";
import leave from "./leave.ts";
import license from "./license.ts";
import loop from "./loop.ts";
import move from "./move.ts";
import nowplaying from "./nowplaying.ts";
import pause from "./pause.ts";
import ping from "./ping.ts";
import privacy from "./privacy.ts";
import incognito from "./incognito.ts";
import recap from "./recap.ts";
import play from "./play.ts";
import playfirst from "./playfirst.ts";
import previous from "./previous.ts";
import queue from "./queue.ts";
import remove from "./remove.ts";
import replay from "./replay.ts";
import search from "./search.ts";
import seek from "./seek.ts";
import setchannel from "./setchannel.ts";
import setting from "./setting.ts";
import setplaylistlimit from "./setplaylistlimit.ts";
import shuffle from "./shuffle.ts";
import skip from "./skip.ts";
import stop from "./stop.ts";
import system from "./system.ts";
import volume from "./volume.ts";
import type { SlashCommand } from "../../app/command-loader.ts";

// 순서가 곧 /help의 순서다(그룹 안에서 위에서 아래로)
const COMMANDS: readonly SlashCommand[] = [play, playfirst, pause, stop, skip, previous, replay, seek, highlight, queue, clear, remove, move, shuffle, loop, autoplay, volume, normalize, search, nowplaying, recap, join, leave, stay, language, privacy, incognito, setchannel, setting, setplaylistlimit, dashboard, ping, system, license, invite, help];

export { COMMANDS };
