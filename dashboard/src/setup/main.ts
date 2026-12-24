// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 첫 설정 화면의 진입점(setup.html). 첫 설정 서버(app/setup)만 연다.
// 대시보드의 진입점은 시작하면서 로그인한 계정을 요청하고 라우터가 로그인을 확인하므로 함께 쓰지 않는다

import "../style.css";
import { createApp } from "vue";
import symbolsFont from "../assets/material-symbols.woff2?url";
import tooltip from "../directives/tooltip.ts";
import SetupApp from "./SetupApp.vue";

const preload = Object.assign(document.createElement("link"), { rel: "preload", as: "font", type: "font/woff2", crossOrigin: "anonymous", href: symbolsFont });
document.head.append(preload);

createApp(SetupApp).directive("tooltip", tooltip).mount("#app");
document.getElementById("boot")?.remove();
