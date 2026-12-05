// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 토큰 세기를 도는 스레드. 긴 글을 세는 동안 봇의 이벤트 루프가 멈추지 않게 따로 돈다.
 * 받는 것 { id, texts, tokenizer } → 주는 것 { id, counted, problem? } 또는 { id, error }. problem은 젬마 파일을 읽지 못한 원인(처음 한 번)
 */
import { parentPort } from "worker_threads";
import { count, takeGemmaProblem } from "./tokenizers.ts";

type Job = { id: number; texts: string[]; tokenizer: string };

// 실패는 예외를 던지지 않고 오류 메시지로 응답한다
async function answer({ id, texts, tokenizer }: Job) {
  try {
    const counted = [];
    for (const one of texts) counted.push(await count(one, tokenizer));
    parentPort?.postMessage({ id, counted, problem: takeGemmaProblem() });
  } catch (error) {
    parentPort?.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
}

parentPort?.on("message", (job: Job) => {
  answer(job).catch(() => {
    // answer는 예외를 던지지 않는다(postMessage 자체가 실패하면 스레드가 끝나고 부모가 안다)
  });
});
