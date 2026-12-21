// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버 배치의 항목이 들렸는지(guild-drag 가 켠다). 서랍 손짓(drawer-swipe)이 보고 진행 중인 손짓을 버린다

import { reactive } from "vue";

const dragLock = reactive({ lifted: false });

export { dragLock };
