// 프로세스의 소켓 연결 기본값. src/index.ts가 본체보다 먼저 불러온다(스레드마다 따로라 워커에는 적용되지 않는다. 외부로 연결하는 워커는 없다).
// Node는 IPv4와 IPv6처럼 주소가 여럿이면 차례로 연결을 시도하는데, 한 주소에 기본 250ms만 기다리고 끊은 뒤 다음 주소로 넘어간다.
// 지연이 큰 서버는 연결하는 데 그보다 오래 걸려, IPv6가 안 되는 PC에서는 모든 시도가 끊겨 ETIMEDOUT으로 실패한다

import net from "node:net";

/** 한 주소의 연결을 기다리는 시간(ms). 지연이 큰 서버의 연결 시간보다 넉넉히 길다. 첫 주소로 가는 길이 응답 없이 막힌 네트워크에서는 다음 주소로 넘어가기까지 이만큼 걸린다 */
const CONNECT_ATTEMPT_MS = 2_500;

net.setDefaultAutoSelectFamilyAttemptTimeout(CONNECT_ATTEMPT_MS);

export { CONNECT_ATTEMPT_MS };
