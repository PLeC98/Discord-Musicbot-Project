// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

/** 브라우저 안에서 만든 텍스트를 파일로 내려받는다(서버를 거치지 않는다) */
export function downloadText(name: string, body: string, type = "application/json") {
  const url = URL.createObjectURL(new Blob([body], { type }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  // 클릭이 다운로드를 시작한 뒤에 해제한다
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
