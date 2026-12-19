// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 화면 스크립트보다 먼저 도는 테마 준비(index.html 머리). 화면 스크립트를 내려받아 실행하기 전까지 브라우저 기본 흰 바탕이 보이지 않게,
// 밝기 모드와 지난번에 칠한 바탕색, 강조색(첫 화면의 로딩 인디케이터)을 먼저 깐다. CSP가 인라인 스크립트를 막아 같은 출처(origin)의 파일로 둔다.
// 저장 키와 값은 src/theme/theme.ts가 쓰는 것과 같다(theme:mode, theme:boot). 기억이 없으면 style.css의 기본색
{
  const root = document.documentElement;
  let mode = null;
  let colors = null;
  try {
    mode = localStorage.getItem("theme:mode");
    colors = JSON.parse(localStorage.getItem("theme:boot") ?? "null");
  } catch {
    // 저장소를 막아 둔 브라우저거나 망가진 값이면 기본(어둡게)
  }
  const dark = mode === "light" ? false : mode === "system" ? matchMedia("(prefers-color-scheme: dark)").matches : true;
  const theme = dark ? "dark" : "light";
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  const saved = colors && typeof colors === "object" ? colors[theme] : null;
  for (const name of ["surface", "primary"]) {
    const hex = saved && typeof saved === "object" ? saved[name] : null;
    if (typeof hex === "string" && /^#[0-9a-f]{6}$/i.test(hex)) root.style.setProperty(`--md-${name}`, hex);
  }
}
