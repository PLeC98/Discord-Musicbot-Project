// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 탭 페이지(운영자 패널, 설정)의 탭 하나. 레일(PanelRail), 휴대폰 탭 목록(PanelTabList), 검색이 같이 쓴다

import type { IconName } from "../icons.ts";

export type PanelTab = { id: string; label: string; icon: IconName };
