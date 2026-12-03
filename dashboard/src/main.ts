// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import "./style.css";
import { startDashboard } from "./start.ts";
import symbolsFont from "./assets/material-symbols.woff2?url";

// 아이콘 글꼴은 첫 아이콘이 그려질 때에야 다운로드하기 시작한다. 그보다 먼저 다운로드해 비어 보이는 시간을 줄인다
const preload = Object.assign(document.createElement("link"), { rel: "preload", as: "font", type: "font/woff2", crossOrigin: "anonymous", href: symbolsFont });
document.head.append(preload);

void startDashboard();
