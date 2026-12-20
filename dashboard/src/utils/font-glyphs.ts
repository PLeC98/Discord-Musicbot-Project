// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

/** CSS의 generic-family 이름(sans-serif 등). 글꼴 목록에서 이 이름을 만나면 그 뒤는 기기 글꼴이라 미리 받을 것이 없다 */
const GENERIC = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded", "emoji", "math", "fangsong"]);

const unquote = (name: string) => name.trim().replace(/^["']|["']$/g, "");

// unicode-range 값("U+0-FF, U+4E??")을 [시작, 끝] 코드 포인트 쌍으로 바꾼다
function rangesOf(value: string): [number, number][] {
  return value.split(",").map((part) => {
    const p = part.trim().replace(/^U\+/i, "");
    if (p.includes("?")) return [parseInt(p.replaceAll("?", "0"), 16), parseInt(p.replaceAll("?", "F"), 16)];
    const [from = "0", to = from] = p.split("-");
    return [parseInt(from, 16), parseInt(to, 16)];
  });
}

/** text 에 쓰인 글자의 본문 글꼴 서브셋(unicode-range 로 나뉜 웹 글꼴)을 미리 다운로드한 뒤 보이지 않게 한 번 레이아웃해 둔다.
 *  글자가 화면에 처음 나올 때 서브셋이 늦게 도착하면 문서 전체의 레이아웃을 다시 계산하고, 처음 쓰는 글꼴은 글자 모양을 계산하는 데 오래 걸려 그동안 프레임이 끊긴다 */
export function preloadGlyphs(text: string): void {
  const glyphs = [...new Set(text)].join("");
  const families = getComputedStyle(document.documentElement).getPropertyValue("--font-sans").split(",").map(unquote).filter(Boolean);
  if (!glyphs || !families.length) return;
  const covers = new Map<string, [number, number][]>();
  document.fonts.forEach((face) => {
    const name = unquote(face.family);
    covers.set(name, [...(covers.get(name) ?? []), ...rangesOf(face.unicodeRange)]);
  });
  // 글꼴 목록을 통째로 넘겨 받으면 글자 범위가 맞는 모든 글꼴의 서브셋을 받는다(실제로는 그리지 않을 중국어 글꼴까지).
  // 그래서 글자마다 브라우저처럼 목록 앞에서부터 범위가 맞는 첫 글꼴 하나에만 맡긴다
  const byFamily = new Map<string, string>();
  for (const ch of glyphs) {
    const point = ch.codePointAt(0) ?? 0;
    for (const name of families) {
      const ranges = covers.get(name);
      if (!ranges) {
        if (GENERIC.has(name)) break;
        continue;
      }
      if (ranges.some(([from, to]) => point >= from && point <= to)) {
        byFamily.set(name, (byFamily.get(name) ?? "") + ch);
        break;
      }
    }
  }
  Promise.all([...byFamily].map(([name, chars]) => document.fonts.load(`16px "${name}"`, chars))).then(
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
