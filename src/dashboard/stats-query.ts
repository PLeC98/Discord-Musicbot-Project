// 통계, 리캡 요청의 기간 값. 모르는 값이면 null(400으로 거절한다)

import { isPeriod, parseRecap, type Period, type RecapPeriod } from "../rules/local-clock.ts";

/** 통계의 기간. 없으면 최근 4주 */
const periodOf = (value: unknown): Period | null => (value === undefined ? "weeks4" : isPeriod(value) ? value : null);

/** 리캡의 기간. 없으면 "latest"(가장 최근에 끝난 월) */
const recapPeriodOf = (value: unknown): RecapPeriod | "latest" | null => (value === undefined ? "latest" : typeof value === "string" ? parseRecap(value) : null);

export { periodOf, recapPeriodOf };
