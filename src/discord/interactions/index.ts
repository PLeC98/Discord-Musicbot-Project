// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 버튼, 메뉴, 모달 핸들러 전부. 새 핸들러는 여기에 더한다(src/discord/events/interaction-create가 이 표로 선택한다)

import { routes as buttons } from "./button-handler.ts";
import { routes as panelInputs } from "./panel-inputs.ts";
import { routes as autoplay } from "./autoplay.ts";
import { routes as playlistMore } from "./playlist-more-handler.ts";
import { routes as settingsPanel } from "./settings-panel-handler.ts";
import { routes as search } from "./search-pick.ts";
import { routes as help } from "./help.ts";
import { routes as queue } from "./queue-handler.ts";
import { routes as language } from "./language-handler.ts";
import { routes as privacy } from "./privacy-handler.ts";
import { routes as recap } from "./recap-handler.ts";
import type { Route } from "./route.ts";

const ROUTES: readonly Route[] = [...buttons, ...panelInputs, ...autoplay, ...playlistMore, ...settingsPanel, ...search, ...help, ...queue, ...language, ...privacy, ...recap];

export { ROUTES };
