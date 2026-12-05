// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// Vite가 처리하는 가져오기(CSS 등)의 타입
/// <reference types="vite/client" />

// 키캡 이모지 Twemoji 이미지를 두는 경로(BASE_URL 기준). twemoji-images.ts가 정한다
declare const __TWEMOJI_DIR__: string;

// hls.js의 가벼운 빌드(자막, 다른 오디오, DRM을 뺀 것)는 타입을 따로 싣지 않는다. 전체 빌드와 같은 형태다
declare module "hls.js/light" {
  export { default } from "hls.js";
}
