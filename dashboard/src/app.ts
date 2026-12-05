// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 화면 앱을 만들기만 한다. 마운트는 호출하는 쪽이 한다

import { createApp } from "vue";
import { createPinia } from "pinia";
import type { RouteRecordRaw } from "vue-router";
import axios from "axios";
import App from "./App.vue";
import router from "./router/index.ts";
import tooltip from "./directives/tooltip.ts";
import { installRequests } from "./utils/request.ts";
import { session, loginWindow, useLoginCheck, waitForReauth } from "./composables/session.ts";
import { useUserStore } from "./stores/user.ts";
import { noteBoot } from "./composables/bot-boot.ts";

// 운영자 전용 요청이 거절됐을 때: 사용자 정보를 다시 받아 이제 운영자가 아니면 운영자 화면에서 나간다
async function leaveIfNotOwner() {
  const user = useUserStore();
  await user.fetchMe();
  if (!user.isRealOwner && router.currentRoute.value.meta.requiresOwner) await router.replace("/servers");
}

/** extraRoutes: 더할 라우트. 라우터를 앱에 거는 순간 첫 주소를 정하므로 그 전에 더한다 */
function createDashboard({ extraRoutes = [] }: { extraRoutes?: RouteRecordRaw[] } = {}) {
  // 다시 로그인하면 세션이 새로 만들어져 토큰도 바뀐다. 옛 토큰은 거절되고 가로채기가 새 토큰으로 다시 보낸다
  installRequests(axios, {
    onSessionEnd: () => loginWindow.sessionEnded(),
    onReauth: waitForReauth,
    onReach: (ok, status) => {
      session.offline = !ok;
      session.gateway = ok ? null : (status ?? null);
    },
    onBoot: (id) => noteBoot(id),
    onNotOwner: () => void leaveIfNotOwner(),
    user: () => useUserStore().data?.id ?? null,
    onAccountChanged: () => (session.switched = true),
    switched: () => session.switched,
  });

  for (const route of extraRoutes) router.addRoute(route);
  const app = createApp(App);
  app.use(createPinia());
  useLoginCheck(() => useUserStore().resumeSession());
  app.use(router);
  app.directive("tooltip", tooltip);
  return app;
}

export { createDashboard };
