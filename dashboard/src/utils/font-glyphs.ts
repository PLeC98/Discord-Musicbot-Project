// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

/** text 에 쓰인 글자의 본문 글꼴 서브셋(unicode-range 로 나뉜 웹 글꼴)을 미리 다운로드한 뒤 보이지 않게 한 번 레이아웃해 둔다.
 *  글자가 화면에 처음 나올 때 서브셋이 늦게 도착하면 문서 전체의 레이아웃을 다시 계산하고, 처음 쓰는 글꼴은 글자 모양을 계산하는 데 오래 걸려 그동안 프레임이 끊긴다 */
export function preloadGlyphs(text: string): void {
  const glyphs = [...new Set(text)].join("");
  const families = getComputedStyle(document.documentElement).getPropertyValue("--font-sans").trim();
  if (!glyphs || !families) return;
  document.fonts.load(`16px ${families}`, glyphs).then(
    () => {
      const box = document.createElement("div");
      box.className = "fixed top-0 left-0 w-80 invisible pointer-events-none font-semibold";
      box.setAttribute("aria-hidden", "true");
      box.textContent = glyphs;
      document.body.append(box);
      // 레이아웃이 한 번 끝난 뒤에 요소를 제거한다
      requestAnimationFrame(() => requestAnimationFrame(() => box.remove()));
    },
    // 다운로드에 실패하면 글자가 처음 나올 때 브라우저가 다시 다운로드한다
    () => undefined,
  );
}
