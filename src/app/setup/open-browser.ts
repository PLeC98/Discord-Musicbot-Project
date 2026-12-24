// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 이 기기의 기본 브라우저로 주소를 연다. 열리지 않아도 알리지 않는다(같은 주소를 터미널에도 찍어 둔다)

import { spawn } from "node:child_process";
import { toolEnv } from "../../config/tool-env.ts";

const COMMANDS: Partial<Record<NodeJS.Platform, readonly [string, ...string[]]>> = { win32: ["rundll32", "url.dll,FileProtocolHandler"], darwin: ["open"] };

function openBrowser(url: string): void {
  const [command, ...args] = COMMANDS[process.platform] ?? ["xdg-open"];
  spawn(command, [...args, url], { stdio: "ignore", detached: true, env: toolEnv() })
    // 명령이 없는 환경(화면 없는 Linux). 주소는 터미널에 있다
    .on("error", () => undefined)
    .unref();
}

/** 이 기기에서 브라우저를 띄울 화면이 있는지. SSH로 들어온 경우는 따로 본다 */
const hasDisplay = (env: NodeJS.ProcessEnv = process.env) => process.platform === "win32" || process.platform === "darwin" || Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);

export { openBrowser, hasDisplay };
