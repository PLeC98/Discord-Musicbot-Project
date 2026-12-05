// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 위 막대의 버튼(메뉴, 뒤로, 알림, 화면이 넣는 도구). 크기는 막대 높이에 맞춘다.
// 아이콘 크기는 BaseIcon이 글자 크기를 직접 적으므로 여기서 !로 덮는다

const ICON = "[&_.symbol]:text-2xl/none! md:[&_.symbol]:text-xl/none!";

/** 아이콘 버튼 */
export const TOPBAR_BTN = `tap state-layer size-10 md:size-7 shrink-0 rounded-full flex items-center justify-center cursor-pointer text-on-surface no-underline ${ICON}`;

/** 글이 붙은 버튼(서버 설정의 ← 돌아가기 등). 휴대폰은 아이콘만(글은 hidden md:inline으로) */
export const TOPBAR_TEXT_BTN = `tap state-layer h-10 w-10 md:h-7 md:w-auto md:pl-1.5 md:pr-3 shrink-0 rounded-full flex items-center justify-center gap-1 cursor-pointer text-on-surface no-underline ${ICON}`;
