// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 그리기 워커(render-worker)의 글꼴 등록과 해제. 등록한 글꼴은 프로세스 전체에 남아 워커를 종료해도 해제되지 않으므로,
// 워커는 끝나기 전에 releaseFonts로 해제한다(@napi-rs/canvas 1.1.1부터 해제한 글꼴의 메모리가 반환된다)

import { GlobalFonts, type FontKey } from "@napi-rs/canvas";
import { CJK_SLICES, FONTS, fontPath } from "./fonts.ts";

let keys: Array<FontKey | null> | null = null;
let cjkKeys: Array<FontKey | null> | null = null;

/** 처음 그릴 때 한 번 등록한다. cjk 면 곡 이름의 한자, 가나 조각 글꼴(수백 개, 등록에 0.2초 안팎)도. 리캡 카드만 쓴다 */
function ensureFonts(cjk = false) {
  keys ??= FONTS.map((one) => GlobalFonts.registerFromPath(fontPath(one.file), one.family));
  if (cjk) cjkKeys ??= CJK_SLICES.map((one) => GlobalFonts.registerFromPath(one.path, one.family));
}

/** 등록한 글꼴을 해제해 메모리를 반환한다. 워커가 끝나기 직전에 호출한다 */
function releaseFonts() {
  for (const key of [...(keys ?? []), ...(cjkKeys ?? [])]) if (key) GlobalFonts.remove(key);
  keys = null;
  cjkKeys = null;
}

export { ensureFonts, releaseFonts };
