// 통계 요청의 기간 값. 없으면 최근 4주, 모르는 값이면 null(400으로 거절한다)

import { isPeriod, type Period } from "../rules/local-clock.ts";

/** 쿼리의 period. 없으면 weeks4 */
const periodOf = (value: unknown): Period | null => (value === undefined ? "weeks4" : isPeriod(value) ? value : null);

export { periodOf };
