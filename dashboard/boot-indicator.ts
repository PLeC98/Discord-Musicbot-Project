// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 앱 첫 화면의 로딩 인디케이터를 index.html 에 넣는다(#boot). 화면 스크립트를 받고 계정, 봇 정보를 기다리는 동안 보인다(src/start.ts 가 걷는다).
// CSP 가 인라인 스크립트, 인라인 스타일을 막고 스크립트 전에 떠야 해서, 움직임을 모두 SMIL(SVG 안의 animate)로 적는다. 자리, 덮개, 움직임 줄이기는 style.css 의 #boot.
// 모양과 시간표는 화면의 LoadingIndicator 와 같은 src/utils/loading-shapes.ts. SMIL 은 1을 넘는 곡선을 못 그려 스프링 대신 1에서 멎는 베지어를 쓴다(최대 오차 0.08)
import type { Plugin } from "vite";
import { pathOf } from "../src/rules/recap-shapes.ts";
import { LOADING_SHAPES, MORPH_MS, SHOW_AFTER_MS, TURN_MS } from "./src/utils/loading-shapes.ts";
import { loading } from "../locales/ko/screen/common.ts";

/** 첫 화면 경로의 점 수. 모양 일곱이 index.html 에 들어가 크기를 줄인다(38px 에서 모서리가 보이지 않는 수) */
const POINTS = 48;
const SPLINE = "0.32 0.95 0 1";

const thin = (radii: number[]) => radii.filter((_, i) => i % (radii.length / POINTS) === 0);
// 소수 한 자리(100 상자에서 0.1, 38px 에서 0.04px)
const compact = (d: string) => d.replace(/\d+\.\d+/g, (n) => String(Math.round(Number(n) * 10) / 10));
const shapes = LOADING_SHAPES.map((radii) => compact(pathOf(thin(radii), 100, 0)));

function bootMarkup(): string {
  const steps = shapes.length;
  const times = Array.from({ length: steps + 1 }, (_, i) => (i / steps).toFixed(4)).join(";");
  const splines = Array(steps).fill(SPLINE).join(";");
  // 모양마다 90도 돈다. 일곱 번이면 630도라 한 바퀴에 맞지 않아, 돌기는 모양 차례 4번(28번, 7바퀴)을 한 주기로 둔다
  const turns = steps * 4;
  const turnTimes = Array.from({ length: turns + 1 }, (_, i) => (i / turns).toFixed(4)).join(";");
  const turnValues = Array.from({ length: turns + 1 }, (_, i) => `${i * 90} 50 50`).join(";");
  return [
    `<div id="boot" role="progressbar" aria-label="${loading}">`,
    `<svg viewBox="0 0 100 100" width="38" height="38" opacity="0" aria-hidden="true">`,
    `<animate attributeName="opacity" from="0" to="1" begin="${SHOW_AFTER_MS}ms" dur="250ms" fill="freeze"/>`,
    `<path class="boot-still" d="${shapes[0]}" fill="currentColor" display="none"/>`,
    `<g class="boot-morph"><animateTransform attributeName="transform" type="rotate" from="0 50 50" to="360 50 50" dur="${TURN_MS}ms" repeatCount="indefinite"/>`,
    `<g><animateTransform attributeName="transform" type="rotate" values="${turnValues}" keyTimes="${turnTimes}" calcMode="spline" keySplines="${Array(turns).fill(SPLINE).join(";")}" dur="${turns * MORPH_MS}ms" repeatCount="indefinite"/>`,
    `<path d="${shapes[0]}" fill="currentColor"><animate attributeName="d" values="${[...shapes, shapes[0]].join(";")}" keyTimes="${times}" calcMode="spline" keySplines="${splines}" dur="${steps * MORPH_MS}ms" repeatCount="indefinite"/></path>`,
    `</g></g></svg></div>`,
  ].join("");
}

/** index.html 의 #app 앞에 첫 화면 표시를 넣는다. 더미 대시보드도 같이 쓴다 */
export function bootIndicator(): Plugin {
  return {
    name: "boot-indicator",
    transformIndexHtml: (html) => html.replace('<div id="app"></div>', `${bootMarkup()}<div id="app"></div>`),
  };
}
