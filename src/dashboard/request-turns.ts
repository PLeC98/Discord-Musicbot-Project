// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 몰려온 요청을 이벤트 루프의 여러 차례에 나눠 처리한다. HTTP/2 프록시 뒤에서는 화면 하나가 요청 백여 개를 한꺼번에 보내기도 한다.
// 한 차례에 다 처리하면 그동안 타이머가 돌지 못해, 20ms마다 보내는 음성 패킷이 밀린다

import type { NextFunction, RequestHandler } from "express";

/** 한 차례에서 새 요청 처리를 시작할 수 있는 제한 시간(ms). 음성 패킷 간격(20ms)보다 충분히 짧게 둔다 */
const TURN_MS = 5;

/** 요청을 온 순서대로 넘기는 미들웨어. 한 차례를 시작한 지 turnMs가 지나면 나머지는 다음 차례로 미룬다 */
function requestTurns(turnMs = TURN_MS): RequestHandler {
  let waiting: NextFunction[] = [];
  let scheduled = false;
  const turn = () => {
    const until = performance.now() + turnMs;
    let done = 0;
    while (done < waiting.length && (done === 0 || performance.now() < until)) waiting[done++]();
    waiting = waiting.slice(done);
    scheduled = waiting.length > 0;
    // setImmediate 안에서 건 setImmediate는 다음 차례에 돌아, 그 사이에 타이머가 돈다
    if (scheduled) setImmediate(turn);
  };
  return (_req, _res, next) => {
    waiting.push(next);
    if (scheduled) return;
    scheduled = true;
    setImmediate(turn);
  };
}

export { requestTurns };
