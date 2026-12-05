// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 프로세스의 소켓 연결 기본값. 본체보다 먼저 불러온다(스레드마다 따로다. 외부로 연결하는 워커는 없다).
// Node는 주소가 여럿이면 한 주소에 250ms만 기다리고 다음 주소로 넘어가, 지연이 큰 서버는 IPv6가 안 되는 PC에서 ETIMEDOUT으로 실패한다

import net from "node:net";

/** 한 주소의 연결을 기다리는 시간(ms). 첫 주소가 응답 없이 막힌 네트워크에서는 다음 주소로 넘어가기까지 이만큼 걸린다 */
const CONNECT_ATTEMPT_MS = 2_500;

net.setDefaultAutoSelectFamilyAttemptTimeout(CONNECT_ATTEMPT_MS);

export { CONNECT_ATTEMPT_MS };
