// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 격자 필터의 정규식을 검사하는 워커 스레드(infra/regex-match가 띄운다).
 * 뜨면 { ready: true }를 한 번 보낸다. 입력은 { id, sources, rows }, 출력은 { id, hits }, { id, tooLarge } 또는 { id, error }이다.
 * tooLarge는 값이 너무 길어 정규식 엔진의 한도를 넘은 RangeError다. 입력 탓이라 실패와 따로 알린다
 */
import { parentPort } from "worker_threads";

type Job = { id: number; sources: string[]; rows: Array<Array<string | null>> };

parentPort?.on("message", ({ id, sources, rows }: Job) => {
  try {
    const patterns = sources.map((source) => new RegExp(source, "i"));
    const hits: number[] = [];
    // 빈 값은 정규식에 맞지 않는다(rules/grid-filter의 matchFilter와 같다)
    for (const [i, values] of rows.entries()) if (values.every((value, k) => value !== null && value !== "" && patterns[k].test(value))) hits.push(i);
    parentPort?.postMessage({ id, hits });
  } catch (error) {
    if (error instanceof RangeError) return void parentPort?.postMessage({ id, tooLarge: true });
    parentPort?.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
});
// 준비를 알린다. 띄운 쪽은 이후에 작업을 보내고 제한 시간을 잰다
parentPort?.postMessage({ ready: true });
