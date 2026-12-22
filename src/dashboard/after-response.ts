// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Response } from "express";

/** 응답을 보낸 뒤 한 번 실행한다. 받는 쪽이 먼저 끊었어도 실행한다(그럴 때는 "finish"가 오지 않아 다시 시작을 놓친다) */
function afterResponse(res: Response, run: () => void): void {
  if (res.closed || res.destroyed) run();
  else res.once("close", run);
}

export { afterResponse };
