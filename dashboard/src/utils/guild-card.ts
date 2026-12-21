// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버 배치 항목(사이드바 행, 서버 카드, 폴더 카드)이 같이 쓰는 클래스

/** 서버, 폴더 카드의 겉(같은 크기, 같은 모양) */
export const CARD = "group state-layer flex flex-col gap-3 rounded-(--r-window) bg-surface-container p-4 no-underline text-on-surface text-left cursor-pointer transition-[border-radius,box-shadow] effects hover:rounded-xl";

/** 끌 수 있는 항목: 길게 누를 때 브라우저 메뉴, 글 선택, 그림 끌기를 막는다. 끄는 동안은 호버를 받지 않는다(손가락 밑 항목에 호버 표시가 켜지지 않게) */
export const DRAG_ITEM = "select-none [-webkit-touch-callout:none] [-webkit-user-drag:none] [[data-guild-dragging]_&]:pointer-events-none";

/** 겹칠 카드의 안쪽 테두리 */
export const COMBINE_RING = "ring-[3px] ring-inset ring-primary";
