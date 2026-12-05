// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { createRouter, createWebHistory, type RouteRecordRaw } from "vue-router";
import { useUserStore } from "../stores/user.ts";
import { session } from "../composables/session.ts";
import { text } from "../text/index.ts";

declare module "vue-router" {
  interface RouteMeta {
    /** 로그인해야 들어간다 */
    requiresAuth?: boolean;
    /** 봇 운영자만(실 운영자 기준) */
    requiresOwner?: boolean;
    /** 그 서버의 재생 화면이다. 그 서버를 듣고 있으면 재생 바가 숨고 상태는 이 화면이 받는다(같은 서버의 설정 화면은 아니다) */
    playerPage?: boolean;
    /** 화면이 자체적으로 바탕화면을 채운다(창 배치를 갖는다). 아니면 창 하나 안에 넣는다 */
    workspace?: boolean;
    /** 위 막대 가운데에 표시할 이름(서버 화면, 운영자 패널처럼 따로 그리는 화면 말고) */
    title?: () => string;
    /** 로그인했어도 틀 없이 화면만 그린다. 미리 보기처럼 개발 도구가 더하는 라우트(createDashboard의 extraRoutes)가 쓴다 */
    bare?: boolean;
  }
}

const routes: RouteRecordRaw[] = [
  {
    path: "/",
    component: () => import("../views/LoginView.vue"),
  },
  {
    // 로그인 직후/재방문 공통 착지점. 운영자든 아니든 서버 목록으로 (운영자 패널은 계정 메뉴에서 진입)
    path: "/dashboard",
    redirect: "/servers",
  },
  {
    path: "/servers",
    component: () => import("../views/ServersView.vue"),
    meta: { requiresAuth: true, workspace: true },
  },
  {
    path: "/servers/:guildId",
    component: () => import("../views/ServerView.vue"),
    meta: { requiresAuth: true, workspace: true, playerPage: true },
  },
  {
    path: "/servers/:guildId/settings",
    component: () => import("../views/ServerSettingsView.vue"),
    meta: { requiresAuth: true },
  },
  {
    // 서버 통계(최근 재생 기록). 그 서버의 멤버면 본다
    path: "/servers/:guildId/stats",
    component: () => import("../views/ServerStatsView.vue"),
    meta: { requiresAuth: true },
  },
  {
    // 서버 리캡. 서버 통계 화면의 리캡 버튼이 연다
    path: "/servers/:guildId/recap",
    component: () => import("../views/RecapView.vue"),
    meta: { requiresAuth: true, workspace: true },
  },
  {
    // 내 리캡. 내 통계 화면의 리캡 버튼이 연다
    path: "/me/recap",
    component: () => import("../views/RecapView.vue"),
    meta: { requiresAuth: true, workspace: true, title: () => text.listeningRecap.head.mine },
  },
  {
    // 내 통계(내 청취 기록). 계정 메뉴나 설정 페이지에서 연다
    path: "/me/stats",
    component: () => import("../views/MyStatsView.vue"),
    meta: { requiresAuth: true, title: () => text.shell.myStats },
  },
  {
    // 설정: 화면, 언어, 개인정보보호(내 청취 기록, 로그인한 기기, 개인 데이터). 계정 메뉴의 설정이 연다
    path: "/setting",
    component: () => import("../views/SettingsView.vue"),
    meta: { requiresAuth: true, title: () => text.settings.title },
  },
  {
    // 봇 초대: 서버 관리 권한이 있고 봇이 없는 서버. 사이드바의 ⊕ 가 연다
    path: "/invite",
    component: () => import("../views/InviteView.vue"),
    meta: { requiresAuth: true, workspace: true },
  },
  {
    path: "/admin",
    component: () => import("../views/AdminView.vue"),
    meta: { requiresAuth: true, requiresOwner: true },
  },
  {
    // 로그 파일 보기: 실시간 로그 헤더의 "파일 보기"가 같은 창에서 연다
    path: "/admin/log-files",
    component: () => import("../views/LogFilesView.vue"),
    meta: { requiresAuth: true, requiresOwner: true, workspace: true, title: () => text.logs.files.title },
  },
  {
    // 로그인 창(다시 로그인)이 로그인을 마치고 오는 곳. 원래 탭에 알리고 창을 닫는다
    path: "/login-done",
    component: () => import("../views/LoginDoneView.vue"),
    meta: { requiresAuth: true, bare: true },
  },
  {
    // 없는 주소
    path: "/:pathMatch(.*)*",
    component: () => import("../views/NotFoundView.vue"),
    meta: { requiresAuth: true, workspace: true, title: () => text.shell.notFoundTitle },
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

router.beforeEach(async (to) => {
  const user = useUserStore();
  if (!user.fetched) await user.fetchMe();
  // 로그인했는지 모른다(봇에 닿지 않았거나 확인이 거절됐다). 로그인 화면으로 보내지 않고 머문다. 다시 시도는 SessionNotice
  if (!user.fetched) {
    session.unverified = true;
    return false;
  }
  // 세션이 끝났으면 옮기기 전에 다시 로그인했는지 본다. 아직이면 머문다(대화상자가 떠 있다)
  if (session.ended && to.meta.requiresAuth && !(await user.resumeSession())) return false;

  if (to.meta.requiresAuth && !user.isLoggedIn) return "/";
  // 실 운영자 기준. 서버의 requireOwner와 같다. 권한 수준 오버라이드로 낮춰도 해제 수단이
  // 이 화면 안에 있으므로 여기까지 막으면 스스로를 잠근다.
  if (to.meta.requiresOwner && !user.isRealOwner) return "/servers";
});

export default router;
