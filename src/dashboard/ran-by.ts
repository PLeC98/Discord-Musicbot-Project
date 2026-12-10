// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Request } from "express";
import { signedIn } from "./middleware/require-auth.ts";

/** 실행한 사람의 사용자 id(로그와 곡 정보 수정 내역). 이름은 바뀌고, 계정 삭제는 id 로 찾는다 */
function ranBy<P>(req: Request<P>) {
  return signedIn(req).id;
}

export { ranBy };
