// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 틀의 상태: 세로 막대를 펼쳤는지와 펼친 폭, 사이드바에서 연 서버 폴더(이 브라우저에만 기억한다), 위 막대 제목 뒤에 붙일 말(휴대폰에서 지금 보는 탭 등)

import { reactive } from "vue";
import { readStored, writeStored } from "../utils/storage.ts";
import { isFolderId } from "../../../src/rules/guild-layout.ts";

const KEY = "shell:sidebar";
const WIDTH_KEY = "shell:sidebar-width";
const FOLDERS_KEY = "shell:folders";

/** 펼친 폭(px)의 기본, 범위 */
const SIDEBAR_WIDTH = { initial: 240, min: 180, max: 360 };

const clampWidth = (px: number) => Math.round(Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, px)));
const storedWidth = Number(readStored(WIDTH_KEY));

// 열린 폴더 ID(쉼표로 잇는다). 폴더 ID 모양이 아닌 것은 버린다
function storedFolders(): string[] {
  return (readStored(FOLDERS_KEY) ?? "").split(",").filter(isFolderId);
}

const shell = reactive({
  sidebarOpen: readStored(KEY) === "open",
  sidebarWidth: Number.isFinite(storedWidth) && storedWidth > 0 ? clampWidth(storedWidth) : SIDEBAR_WIDTH.initial,
  /** 휴대폰 위 막대 제목 뒤에 " - 이것"(화면이 정한다, 없으면 빈 글) */
  subtitle: "",
  /** 바탕화면 높이(px). 화면 아래에 붙는 시트(휴대폰 대기열 바텀 시트)가 높이를 계산하는 데 쓴다 */
  deskHeight: 0,
  /**
   * 화면이 바탕화면 높이에 딱 맞고 스크롤하지 않는다(휴대폰 서버 화면). 이때 바탕화면은 스크롤바 자리를 비워 두지 않는다:
   * 비워 두면 화면 폭이 그만큼 좁아져 오른쪽 끝에 그린 것(옆 곡 앨범 아트)이 잘린다
   */
  fitsDesk: false,
  /** 봇 아바타. 없거나 못 불러오면 null이고, 모든 서버 아이콘이 기호로 그려진다 */
  botAvatar: null as string | null,
  /** 봇 이름(리캡 카드의 서명). 없으면 null */
  botName: null as string | null,
  /** 사이드바에서 연 서버 폴더 ID. 최근에 연 100개까지 기억한다(없어진 폴더의 ID 가 남아도 해가 없다) */
  openFolders: storedFolders(),
});

function toggleSidebar() {
  shell.sidebarOpen = !shell.sidebarOpen;
  writeStored(KEY, shell.sidebarOpen ? "open" : "closed");
}

/** 펼친 폭을 바꾼다. save면 기억한다(드래그하는 동안은 기억하지 않고 놓을 때 한 번) */
function setSidebarWidth(px: number, save = false) {
  shell.sidebarWidth = clampWidth(px);
  if (save) writeStored(WIDTH_KEY, String(shell.sidebarWidth));
}

/** 폴더를 열거나 닫고 기억한다 */
function setFolderOpen(id: string, open: boolean) {
  const rest = shell.openFolders.filter((one) => one !== id);
  shell.openFolders = open ? [...rest, id].slice(-100) : rest;
  writeStored(FOLDERS_KEY, shell.openFolders.join(","));
}

export { shell, toggleSidebar, setSidebarWidth, setFolderOpen, SIDEBAR_WIDTH };
